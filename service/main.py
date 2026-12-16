#!/usr/bin/python3
"""PasteGo Input Service. The GLib loop owns all grabs, timers and D-Bus calls."""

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

LOG = logging.getLogger('pastego')


class Controller:
    def __init__(self, devices):
        self.devices = devices
        self.capture = self.bus = None
        self.activation = 0
        self.selection = None
        self.state = 'disabled'
        self.retry_after = 0
        self.debug = False
        self.uevent = devices.client.connect('uevent', self._hotplug)

    def request(self, device_id, duration, tolerance, debug):
        self.debug = debug
        desired = (device_id, duration, tolerance)
        if not self.selection or device_id != self.selection[0]:
            self.release()
        self.selection = desired
        self._reconcile()
        if self.capture:
            self.capture.duration = duration / 1000
            self.capture.tolerance = tolerance
        name = self.capture.mouse.name if self.capture else ''
        return self.state, name

    def _hotplug(self, _client, action, device):
        if (action == 'remove' and self.capture and
                device.get_sysfs_path() == self.capture.mouse.sysfs_path):
            self._close_mouse()
            self.state = 'no-mouse'
            self.retry_after = 0
        # The next renewal discovers newly connected mice, after udev has settled.

    def _reconcile(self):
        if self.capture or time.monotonic() < self.retry_after:
            return
        device_id, _, _ = self.selection
        candidates = [m for m in self.devices.mice() if not device_id or m.id == device_id]
        if not candidates:
            self.state = 'no-mouse'
            return
        for mouse in candidates:
            try:
                self.capture = MouseCapture(mouse, self._open_menu, self._mouse_error)
                self.state = 'starting'
                # Give libinput/Xorg time to enumerate the new virtual pointer
                # while the original still delivers input directly.
                self.activation = GLib.timeout_add(200, self._activate)
                return
            except (OSError, ValueError, UInputError) as error:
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
        return GLib.SOURCE_REMOVE

    def _open_menu(self):
        # Do not close a capture from inside its own event handler.
        if self.bus.owner is None or time.monotonic() >= self.bus.deadline:
            return False
        if self.debug:
            LOG.debug('Long right press')
        return self.bus.open_menu()

    def _mouse_error(self, error):
        if self.debug:
            LOG.debug('Mouse unavailable: %s', error)
        self._close_mouse()
        self.state = 'device-error'
        self.retry_after = time.monotonic() + 1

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
        self._close_mouse()
        self.state = 'disabled'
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
