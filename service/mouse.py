"""Own one evdev grab and forward reports through one uinput mouse."""

import errno
import fcntl
import math
import struct
import time

from evdev import InputDevice, UInput, ecodes as e
from gi.repository import GLib

from devices import VIRTUAL_PREFIX, pointer_capabilities
from gestures import RightButton

# EVIOCSCLOCKID on Linux (int clock id).
EVIOCSCLOCKID = 0x400445A0


class VirtualMouse(UInput):
    def _find_device(self, _fd=None):
        # python-evdev otherwise opens the synthetic event node, or scans
        # other input nodes as a fallback. Only uinput write access is needed.
        return None


class MouseCapture:
    def __init__(self, mouse, open_menu, on_error):
        self.mouse = mouse
        self.on_error = on_error
        self.physical = self.virtual = None
        self.watch = self.timer = 0
        self.timer_deadline = None
        self.down = set()
        self.desynced = False
        self.appended = False
        self.duration = .3
        self.tolerance = 10
        self.right = RightButton(self._emit_right, open_menu)
        try:
            self.physical = InputDevice(mouse.path)
            caps = pointer_capabilities(self.physical)
            info = self.physical.info
            self.event_clock = False
            try:
                fcntl.ioctl(self.physical.fd, EVIOCSCLOCKID, struct.pack('i', time.CLOCK_MONOTONIC))
                self.event_clock = True
            except OSError:
                pass
            self.virtual = VirtualMouse(caps, name=VIRTUAL_PREFIX, bustype=info.bustype,
                                        vendor=info.vendor, product=info.product,
                                        version=info.version, phys='pastego/uinput')
        except Exception:
            self.close()
            raise

    def start(self):
        if self.physical.active_keys():
            raise OSError(errno.EBUSY, 'mouse button held')
        # Discard activity from before the grab. The desktop got those reports.
        try:
            while tuple(self.physical.read()):
                pass
        except BlockingIOError:
            pass
        self.physical.grab()
        self.watch = GLib.unix_fd_add_full(
            GLib.PRIORITY_DEFAULT, self.physical.fd,
            GLib.IO_IN | GLib.IO_ERR | GLib.IO_HUP | GLib.IO_NVAL, self._read)
        if not self.watch:
            raise OSError(errno.EIO, 'could not watch the mouse')

    def _emit(self, kind, code, value):
        self.virtual.write(kind, code, value)
        self.appended = True
        if kind == e.EV_KEY:
            if value == 1:
                self.down.add(code)
            elif value == 0:
                self.down.discard(code)

    def _sync(self):
        if self.appended:
            self.virtual.syn()
            self.appended = False

    def _emit_right(self, pressed):
        self._emit(e.EV_KEY, e.BTN_RIGHT, int(pressed))
        self._sync()

    def _read(self, _fd, condition):
        try:
            if condition & (GLib.IO_ERR | GLib.IO_HUP | GLib.IO_NVAL):
                raise OSError(errno.ENODEV, 'mouse disconnected')
            try:
                events = self.physical.read()
                for event in events:
                    now = event.timestamp() if self.event_clock else time.monotonic()
                    self._event(event, now)
            except BlockingIOError:
                pass
            self._schedule()
        except Exception as error:
            self.watch = 0
            self.on_error(error)
            return GLib.SOURCE_REMOVE
        return GLib.SOURCE_CONTINUE

    def _event(self, event, now):
        kind, code, value = event.type, event.code, event.value
        if kind == e.EV_SYN and code == e.SYN_DROPPED:
            self.desynced = True
            # Preserve the suppressed right hold until physical release.
            self.right.deadline = None
            return
        if self.desynced:
            if kind == e.EV_SYN and code == e.SYN_REPORT:
                self._resync()
            return
        if kind == e.EV_SYN:
            if code == e.SYN_REPORT:
                self._sync()
            return
        self.right.expire(now)
        if kind == e.EV_KEY and code == e.BTN_RIGHT:
            if value == 1:
                self.right.press(now, self.duration, self.tolerance)
                if self.down:
                    self.right.passthrough()
            elif value == 0:
                self.right.release(now)
            return
        if kind == e.EV_REL:
            if code == e.REL_X:
                self.right.move(value, 0)
            elif code == e.REL_Y:
                self.right.move(0, value)
            else:
                self.right.passthrough()
        elif kind == e.EV_KEY:
            self.right.passthrough()
        if kind in (e.EV_KEY, e.EV_REL, e.EV_MSC):
            self._emit(kind, code, value)

    def _resync(self):
        held = set(self.physical.active_keys())
        if e.BTN_RIGHT in held and e.BTN_RIGHT not in self.down:
            # A missed transition has no trustworthy press time.
            held.remove(e.BTN_RIGHT)
        for code in sorted(self.down ^ held):
            self._emit(e.EV_KEY, code, int(code in held))
        self._sync()
        self.right.reset(forwarded=e.BTN_RIGHT in held)
        self.desynced = False

    def _schedule(self):
        if self.right.deadline == self.timer_deadline:
            return
        if self.timer:
            GLib.source_remove(self.timer)
            self.timer = 0
        self.timer_deadline = self.right.deadline
        if self.timer_deadline is not None:
            delay = max(1, math.ceil((self.timer_deadline - time.monotonic()) * 1000))
            self.timer = GLib.timeout_add(delay, self._expire)

    def _expire(self):
        self.timer = 0
        self.timer_deadline = None
        try:
            self.right.expire(time.monotonic())
            self._schedule()
        except Exception as error:
            self.on_error(error)
        return GLib.SOURCE_REMOVE

    def close(self):
        for source in (self.watch, self.timer):
            if source:
                GLib.source_remove(source)
        self.watch = self.timer = 0
        try:
            if self.virtual:
                try:
                    for button in sorted(self.down):
                        self._emit(e.EV_KEY, button, 0)
                    self._sync()
                except OSError:
                    pass
                self.virtual.close()
        finally:
            self.virtual = None
            if self.physical:
                # Closing an evdev fd automatically undoes EVIOCGRAB.
                self.physical.close()
                self.physical = None
