"""Type B multitouch recognition. Only a potential corner button is withheld."""
import errno
import fcntl
import math
import struct
import time
from contextlib import suppress

from evdev import InputDevice, UInput, UInputError, ecodes as e
from gi.repository import GLib

from mouse import EVIOCSCLOCKID

X, Y = e.ABS_MT_POSITION_X, e.ABS_MT_POSITION_Y
BUTTONS = (e.BTN_LEFT, e.BTN_RIGHT, e.BTN_MIDDLE)
BUSES = (e.BUS_I2C, e.BUS_USB, e.BUS_BLUETOOTH, e.BUS_I8042)


def capabilities(device):
    caps = device.capabilities()
    axes = dict(caps.get(e.EV_ABS, []))
    keys = caps.get(e.EV_KEY, [])
    if (device.info.bustype not in BUSES or device.name.startswith('PasteGo Virtual')
            or e.BTN_TOUCH not in keys or any(k < e.BTN_MISC for k in keys)
            or not {X, Y, e.ABS_MT_TRACKING_ID, e.ABS_MT_SLOT} <= axes.keys()
            or axes[e.ABS_MT_SLOT].max < 1
            or any(axes[a].max <= axes[a].min for a in (X, Y))
            or e.INPUT_PROP_DIRECT in device.input_props()):
        raise ValueError('unsupported touchpad')
    return {k: v for k, v in caps.items() if k in (e.EV_KEY, e.EV_ABS, e.EV_MSC)}


class Gesture:
    def __init__(self, axes, clickpad, two, duration, open_menu, emit):
        self.clickpad, self.two = clickpad, two
        self.duration, self.open_menu, self.emit = duration, open_menu, emit
        x, y = axes[X], axes[Y]
        # Leave the centre strip to libinput's middle button.
        self.right = x.min + .60 * (x.max - x.min)
        height = y.max - y.min
        self.bottom = y.max - min(height * .15, 10 * y.resolution or height * .15)
        self.scale = [2 * a.resolution or .02 * (a.max - a.min) for a in (x, y)]
        self.origin = {}
        self.blocked = False
        self.held = set()
        self.button = self.deadline = None
        self.fired = False

    def expire(self, now):
        if self.deadline is not None and now >= self.deadline:
            self.deadline = None
            self.blocked = True
            self.fired = self.open_menu()
            if self.button and not self.fired:
                self.emit(self.button, 1)
                self.button = None

    def update(self, now, points, changes, extra=False):
        # points is keyed by tracking ID, not slot. A replaced finger cancels the hold.
        self.expire(now)
        if self.origin and (points.keys() != self.origin.keys() or any(
                math.hypot((x - self.origin[i][0]) / self.scale[0],
                           (y - self.origin[i][1]) / self.scale[1]) > 1
                for i, (x, y) in points.items())):
            self.blocked = True
        if extra or len(points) > 2:
            self.blocked = True
        if self.blocked and not self.fired:
            self.deadline = None
            if self.button:
                self.emit(self.button, 1)
                self.button = None
        for code, value in changes:
            (self.held.add if value else self.held.discard)(code)
            if self.button == code and not value:
                if not self.fired:
                    self.emit(code, 1)
                    self.emit(code, 0)
                self.button = self.deadline = None
                self.blocked = True
                continue
            if self.button and not self.fired:
                self.emit(self.button, 1)
                self.button = None
            self.deadline = None
            corner = code == e.BTN_RIGHT
            if self.clickpad and code == e.BTN_LEFT and len(points) == 1:
                x, y = next(iter(points.values()))
                corner = x >= self.right and y >= self.bottom
            if value == 1 and corner and len(points) <= 1 and not self.blocked and not self.origin:
                self.button = code
                self.origin = points.copy()
                self.deadline = now + self.duration
            else:
                self.blocked = True
                self.emit(code, value)
        if not points and not self.held and not extra:
            self.origin = {}
            self.blocked = self.fired = False
            self.deadline = None
        elif (len(points) == 2 and self.two and not self.blocked and not self.button
              and self.deadline is None):
            self.origin = points.copy()
            self.deadline = now + max(.3, self.duration)


class VirtualPad(UInput):
    def __init__(self, *args, **kwargs):
        self.device = None
        self.fd = -1
        try:
            super().__init__(*args, **kwargs)
        except Exception:
            self.close()
            raise

    def _find_device(self, fd=None):
        # UI_GET_SYSNAME, without opening the virtual event node.
        buf = bytearray(64)
        fcntl.ioctl(self.fd if fd is None else fd, 0x8040552c, buf)
        self.sysname = buf.split(b'\0')[0].decode()
        return None


class Touchpad:
    def __init__(self, device, client, options, open_menu, on_error, on_status_changed):
        corner, two, areas, duration = options
        self.device, self.options, self.client = device, options, client
        self.on_error = on_error
        self.on_status_changed = on_status_changed
        self.watch = self.timer = self.activation = 0
        self.virtual = None
        self.grabbed = False
        self.state = 'passive' if corner else 'active'
        self.frame, self.ids, self.coords = [], {}, {}
        self.slot = 0
        self.initial_slot = False
        self.extra = set()
        self.physical = pad = InputDevice(device.path)
        try:
            caps = capabilities(pad)
            axes = dict(caps[e.EV_ABS])
            self.slot = axes[e.ABS_MT_SLOT].value
            fcntl.ioctl(pad.fd, EVIOCSCLOCKID, struct.pack('i', time.CLOCK_MONOTONIC))
            props = pad.input_props()
            clickpad = e.INPUT_PROP_BUTTONPAD in props
            self.gesture = Gesture(axes, clickpad, two, duration / 1000, open_menu, self._button)
            self.wait_idle = bool(pad.active_keys())
            can_relay = {e.ABS_X, e.ABS_Y} <= axes.keys() and e.BTN_TOOL_FINGER in caps[e.EV_KEY]
            if corner and can_relay and ((clickpad and areas and e.BTN_LEFT in caps[e.EV_KEY])
                           or (not clickpad and e.BTN_RIGHT in caps[e.EV_KEY])):
                info = pad.info
                try:
                    self.virtual = VirtualPad(caps, name='PasteGo Virtual Touchpad',
                                              bustype=info.bustype, vendor=info.vendor,
                                              product=info.product, version=info.version,
                                              input_props=props, phys='pastego/touchpad')
                    self.classification_retries = iter((500, 1000, 2000))
                    self.activation = GLib.timeout_add(350, self._activate)
                    self.state = 'starting'
                except (OSError, ValueError, UInputError):
                    self._fallback()
            elif corner and not two:
                raise ValueError('corner unavailable')
            self.watch = GLib.unix_fd_add_full(GLib.PRIORITY_DEFAULT, pad.fd,
                GLib.IO_IN | GLib.IO_ERR | GLib.IO_HUP | GLib.IO_NVAL, self._read)
        except Exception:
            self.close()
            raise

    def _fallback(self):
        if self.virtual:
            with suppress(OSError):
                self.virtual.close()
            self.virtual = None
        self.state = 'passive' if self.options[1] else 'device-error'

    def _activate(self):
        try:
            if self.frame or self.ids or self.wait_idle or self.physical.active_keys():
                return GLib.SOURCE_CONTINUE
            self.activation = 0
            # Only grab after udev has classified the clone as a touchpad.
            prefix = '/sys/devices/virtual/input/' + self.virtual.sysname + '/'
            if not any(d.get_sysfs_path().startswith(prefix) and
                       d.get_property('ID_INPUT_TOUCHPAD') == '1' and
                       d.get_property('LIBINPUT_IGNORE_DEVICE') != '1'
                       for d in self.client.query_by_subsystem('input')):
                # Keep the same clone alive while udev finishes processing it.
                delay = next(self.classification_retries, None)
                if delay is None:
                    raise OSError('virtual touchpad was not classified')
                self.activation = GLib.timeout_add(delay, self._activate)
                return GLib.SOURCE_REMOVE
            self.physical.grab()
            self.grabbed = True
            self.initial_slot = True
            self.state = 'active'
        except Exception:
            self.activation = 0
            self._fallback()
        self.on_status_changed()
        return GLib.SOURCE_REMOVE

    def _button(self, code, value):
        if self.grabbed:
            self.virtual.write(e.EV_KEY, code, value)
            self.virtual.syn()

    def _report(self, now):
        changes, relay = [], []
        if self.grabbed and self.initial_slot:
            relay.append((e.EV_ABS, e.ABS_MT_SLOT, self.slot))
            self.initial_slot = False
        for kind, code, value in self.frame:
            if kind == e.EV_ABS:
                if code == e.ABS_MT_SLOT:
                    self.slot = value
                elif code == e.ABS_MT_TRACKING_ID:
                    if value < 0:
                        self.ids.pop(self.slot, None)
                    else:
                        self.ids[self.slot] = value
                elif code in (X, Y):
                    self.coords.setdefault(self.slot, {})[code] = value
            elif kind == e.EV_KEY:
                if code in BUTTONS:
                    changes.append((code, value))
                    continue
                if code in (e.BTN_TOOL_TRIPLETAP, e.BTN_TOOL_QUADTAP, e.BTN_TOOL_QUINTTAP):
                    (self.extra.add if value else self.extra.discard)(code)
            if self.grabbed:
                relay.append((kind, code, value))
        self.frame.clear()
        points = {i: (self.coords[s][X], self.coords[s][Y]) for s, i in self.ids.items()
                  if X in self.coords.get(s, {}) and Y in self.coords[s]}
        # Replay a short click before forwarding a simultaneous finger lift.
        # libinput needs the old contact position to classify BTN_LEFT.
        if self.grabbed and self.gesture.button and not points:
            self.gesture.update(now, points, changes, self.extra)
            changes = []
        for event in relay:
            self.virtual.write(*event)
        if self.wait_idle:
            self.wait_idle = bool(self.physical.active_keys())
        else:
            if changes and not self.grabbed:
                self.gesture.blocked = True
            self.gesture.update(now, points, changes, self.extra or len(points) != len(self.ids))
        if self.grabbed:
            self.virtual.syn()

    def _read(self, _fd, condition):
        try:
            if condition & (GLib.IO_ERR | GLib.IO_HUP | GLib.IO_NVAL):
                raise OSError('touchpad disconnected')
            self._drain()
        except Exception as error:
            self.watch = 0
            self.on_error(error)
            return GLib.SOURCE_REMOVE
        return GLib.SOURCE_CONTINUE

    def _drain(self):
        # Drain queued frames before evaluating a timeout, including after suspend.
        while True:
            try:
                events = list(self.physical.read())
            except BlockingIOError:
                break
            if not events:
                raise OSError('touchpad closed')
            for event in events:
                if event.type != e.EV_SYN:
                    self.frame.append((event.type, event.code, event.value))
                elif event.code == e.SYN_DROPPED:
                    raise OSError(errno.EOVERFLOW, 'lost touchpad sync')
                elif event.code == e.SYN_REPORT:
                    self._report(event.timestamp())
        if self.timer:
            GLib.source_remove(self.timer)
            self.timer = 0
        if not self.frame:
            self.gesture.expire(time.monotonic())
        if self.gesture.deadline and not self.frame:
            delay = math.ceil((self.gesture.deadline - time.monotonic()) * 1000)
            self.timer = GLib.timeout_add(max(1, delay), self._expire)

    def _expire(self):
        self.timer = 0
        try:
            self._drain()
        except Exception as error:
            self.on_error(error)
        return GLib.SOURCE_REMOVE

    def close(self):
        for source in (self.watch, self.timer, self.activation):
            if source:
                GLib.source_remove(source)
        self.watch = self.timer = self.activation = 0
        try:
            self.physical.close()
        finally:
            self._fallback()
