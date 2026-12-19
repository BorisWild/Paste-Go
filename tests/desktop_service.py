"""Simulated input service on the private bus of test_desktop.sh."""
import os
from pathlib import Path
import sys

from gi.repository import Gio, GLib

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'service'))
from ipc import BUS_NAME, OBJECT_PATH, XML

if os.environ['DBUS_SYSTEM_BUS_ADDRESS'] != os.environ['DBUS_SESSION_BUS_ADDRESS']:
    raise SystemExit('Requires the isolated test bus')


def method(_connection, _sender, _path, _interface, name, params, invocation):
    if name == 'RenewV2':
        _, _, _, _, _, corner, two, _ = params.unpack()
        pad = ('active', 'Test Pad') if corner or two else ('disabled', '')
        invocation.return_value(GLib.Variant('(ssss)', ('active', 'Test Mouse', *pad)))
    elif name == 'Release':
        Path('released').touch()
        invocation.return_value(None)
    else:
        invocation.return_dbus_error('org.freedesktop.DBus.Error.UnknownMethod', name)


bus = Gio.bus_get_sync(Gio.BusType.SESSION)
info = Gio.DBusNodeInfo.new_for_xml(XML)
bus.register_object(OBJECT_PATH, info.interfaces[0], method, None, None)
Gio.bus_own_name_on_connection(bus, BUS_NAME, Gio.BusNameOwnerFlags.DO_NOT_QUEUE, None, None)
GLib.MainLoop().run()
