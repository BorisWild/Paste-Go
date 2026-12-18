#!/usr/bin/python3
"""PasteGo Input Service. The GLib loop owns all grabs, timers and D-Bus calls."""

import errno
import logging
import os
import signal
import socket
import time

from evdev import UInputError
from gi.repository import Gio, GLib

from devices import Devices
from ipc import InputBus
from mouse import MouseCapture
from touchpad import Touchpad

LOG = logging.getLogger('pastego')


class Controller:
    def __init__(self, devices):
        self.devices = devices
        self.capture = self.bus = None
        self.activation = 0
        self.selection = None
        self.state = 'disabled'
        self.retry_after = 0
        self.pad = None
        self.pad_state = 'disabled'
        self.pad_retry = 0
        self.pad_failed = None
        self.pad_reason = self.mouse_reason = ''
        self.pad_requested = (False, False)
        self.debug = False
        self.uevent = devices.client.connect('uevent', self._hotplug)

    def request(self, device_id, duration, tolerance, debug):
        self.debug = debug
        desired = (device_id, duration, tolerance)
        if not self.selection or device_id != self.selection[0]:
            self._close_mouse()
            self.retry_after = 0
        self.selection = desired
        self._reconcile()
        if self.capture:
            self.capture.duration = duration / 1000
            self.capture.tolerance = tolerance
        return self._mouse_status()

    def _mouse_status(self):
        return self.state, self.capture.mouse.name if self.capture else ''

    def _touchpad_status(self):
        return (self.pad.state, self.pad.device.name) if self.pad else (self.pad_state, '')

    def _status_changed(self):
        if self.bus:
            self.bus.status_changed(self._mouse_status() + self._touchpad_status())

    def capabilities(self):
        """Report current operation without opening devices or changing the lease."""
        pad_state, pad_name = self._touchpad_status()
        mouse_state, mouse_name = self._mouse_status()
        corner, two = ('unavailable' if requested else 'disabled'
                       for requested in self.pad_requested)
        if self.pad:
            if self.pad.options[0]:
                corner = 'active' if self.pad.grabbed else (
                    'starting' if pad_state == 'starting' else 'unavailable')
            if self.pad.options[1]:
                two = 'active'
        return {
            'mouse': mouse_state, 'mouse-name': mouse_name,
            'touchpad': pad_state, 'touchpad-name': pad_name,
            'corner': corner, 'two-fingers': two,
            'touchpad-reason': self.pad_reason if pad_state == 'device-error' else '',
            'mouse-reason': self.mouse_reason if mouse_state == 'device-error' else '',
        }

    def touchpad(self, corner, two, areas, duration):
        self.pad_requested = (corner, two)
        options = (corner, two, areas, duration)
        if self.pad and self.pad.options != options:
            self._close_pad()
        if not (corner or two):
            self.pad_failed = None
            self.pad_retry = 0
            self.pad_state = 'disabled'
            return self._touchpad_status()
        if self.pad:
            return self._touchpad_status()
        if time.monotonic() < self.pad_retry:
            return self._touchpad_status()
        self.pad_reason = ''
        candidates = self.devices.touchpads()
        for device in candidates:
            try:
                # After a relay failure keep the original device in charge.
                passive = self.pad_failed == device.id and corner
                if passive and not two:
                    continue
                self.pad = Touchpad(device, self.devices.client,
                                    (False, two, areas, duration) if passive else options,
                                    self._open_menu, self._pad_error, self._status_changed)
                if passive:
                    self.pad.options = options
                    self.pad.state = 'passive'
                return self._touchpad_status()
            except Exception as error:
                if isinstance(error, PermissionError):
                    self.pad_reason = 'access-denied'
                elif isinstance(error, ValueError) and not self.pad_reason:
                    self.pad_reason = 'unsupported'
                if self.debug:
                    LOG.debug('Touchpad unavailable: %s', error)
        if candidates:
            self.pad_retry = time.monotonic() + 2
        self.pad_state = 'device-error' if candidates else 'no-touchpad'
        return self._touchpad_status()

    def _pad_error(self, error):
        if self.debug:
            LOG.debug('Touchpad interrupted: %s', error)
        if self.pad.grabbed and getattr(error, 'errno', None) != errno.EOVERFLOW:
            self.pad_failed = self.pad.device.id
        self._close_pad()
        self.pad_reason = ''
        self.pad_retry = time.monotonic() + .5
        self.pad_state = 'device-error'
        self._status_changed()

    def _close_pad(self):
        if self.pad:
            pad, self.pad = self.pad, None
            try:
                pad.close()
            except OSError as error:
                LOG.warning('Error closing touchpad: %s', error)

    def _hotplug(self, _client, action, device):
        if action == 'remove':
            if self.pad and device.get_sysfs_path() == self.pad.device.sysfs_path:
                self._close_pad()
                self.pad_state = 'no-touchpad'
                self._status_changed()
            if device.get_sysfs_path() == self.pad_failed:
                self.pad_failed = None
        if (action == 'remove' and self.capture and
                device.get_sysfs_path() == self.capture.mouse.sysfs_path):
            self._close_mouse()
            self.state = 'no-mouse'
            self.retry_after = 0
            self._status_changed()
        # The next renewal discovers newly connected mice, after udev has settled.

    def _reconcile(self):
        if self.capture or time.monotonic() < self.retry_after:
            return
        device_id, _, _ = self.selection
        candidates = [m for m in self.devices.mice() if not device_id or m.id == device_id]
        if not candidates:
            self.state = 'no-mouse'
            return
        self.mouse_reason = ''
        for mouse in candidates:
            try:
                self.capture = MouseCapture(mouse, self._open_menu, self._mouse_error)
                self.state = 'starting'
                # Give libinput/Xorg time to enumerate the new virtual pointer
                # while the original still delivers input directly.
                self.activation = GLib.timeout_add(200, self._activate)
                return
            except (OSError, ValueError, UInputError) as error:
                if isinstance(error, PermissionError):
                    self.mouse_reason = 'access-denied'
                if self.debug:
                    LOG.debug('Unable to prepare mouse: %s', error)
        self.state = 'device-error'
        self.retry_after = time.monotonic() + 2

    def _activate(self):
        self.activation = 0
        self.bus.tick()
        if not self.capture:
            return GLib.SOURCE_REMOVE
        try:
            self.capture.start()
            self.state = 'active'
            if self.debug:
                LOG.debug('Mouse captured')
        except Exception as error:
            self._mouse_error(error)
        else:
            self._status_changed()
        return GLib.SOURCE_REMOVE

    def _open_menu(self):
        # Do not close a capture from inside its own event handler.
        if self.bus.owner is None or time.monotonic() >= self.bus.deadline:
            return False
        if self.debug:
            LOG.debug('Long press')
        return self.bus.open_menu()

    def _mouse_error(self, error):
        if self.debug:
            LOG.debug('Mouse unavailable: %s', error)
        self._close_mouse()
        self.state = 'device-error'
        self.retry_after = time.monotonic() + 1
        self._status_changed()

    def _close_mouse(self):
        if self.activation:
            GLib.source_remove(self.activation)
            self.activation = 0
        if self.capture:
            mouse, self.capture = self.capture, None
            try:
                mouse.close()
            except OSError as error:
                LOG.warning('Error closing mouse: %s', error)
            if self.debug:
                LOG.debug('Mouse released')

    def release(self):
        self.selection = None
        self.pad_requested = (False, False)
        self._close_mouse()
        self._close_pad()
        self.pad_retry = 0
        self.pad_failed = None
        self.state = 'disabled'
        self.pad_state = 'disabled'
        self.retry_after = 0


def notify_systemd(message):
    if address := os.environ.get('NOTIFY_SOCKET'):
        if address.startswith('@'):
            address = '\0' + address[1:]
        with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sock:
            sock.sendto(message, address)


def main():
    logging.basicConfig(level=logging.DEBUG, format='%(levelname)s %(message)s')
    loop = GLib.MainLoop()
    controller = Controller(Devices())
    connection = Gio.bus_get_sync(Gio.BusType.SYSTEM)
    connection.set_exit_on_close(False)
    bus = controller.bus = InputBus(connection, controller, loop.quit)

    def tick():
        bus.tick()
        notify_systemd(b'WATCHDOG=1')
        return GLib.SOURCE_CONTINUE

    def stop():
        loop.quit()
        return GLib.SOURCE_CONTINUE

    sources = [GLib.timeout_add(250, tick)]
    for signum in (signal.SIGTERM, signal.SIGINT):
        sources.append(GLib.unix_signal_add(GLib.PRIORITY_HIGH, signum, stop))
    try:
        notify_systemd(b'READY=1')
        LOG.info('Input Service ready')
        loop.run()
    finally:
        bus.close()
        for source in sources:
            GLib.source_remove(source)
        LOG.info('Input Service stopped')


if __name__ == '__main__':
    main()
