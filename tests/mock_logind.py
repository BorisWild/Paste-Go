"""Private desktop test bus only. Represent an inhibitor with a pipe."""
import os
from pathlib import Path
from gi.repository import Gio, GLib

if os.environ['DBUS_SYSTEM_BUS_ADDRESS'] != os.environ['DBUS_SESSION_BUS_ADDRESS']:
    raise SystemExit('Requires isolated bus')
bus = Gio.bus_get_sync(Gio.BusType.SYSTEM)
info = Gio.DBusNodeInfo.new_for_xml("""<node>
<interface name="org.freedesktop.login1.Manager">
  <property name="PreparingForShutdown" type="b" access="read"/>
  <property name="PreparingForSleep" type="b" access="read"/>
  <method name="Inhibit">
    <arg type="s" direction="in"/><arg type="s" direction="in"/>
    <arg type="s" direction="in"/><arg type="s" direction="in"/>
    <arg type="h" direction="out"/>
  </method>
</interface></node>""")


def released(fd, condition):
    os.close(fd)
    Path('inhibitor-released').touch()
    return False


def inhibit(connection, sender, path, interface, method, params, invocation):
    read, write = os.pipe()
    handles = Gio.UnixFDList.new()
    index = handles.append(write)
    os.close(write)
    if params.unpack()[1] == 'PasteGo':
        Path('inhibitor-released').unlink(missing_ok=True)
        GLib.io_add_watch(read, GLib.IO_HUP, released)
    else:
        os.close(read)
    invocation.return_value_with_unix_fd_list(GLib.Variant('(h)', (index,)), handles)


bus.register_object('/org/freedesktop/login1', info.interfaces[0], inhibit,
                    lambda *_: GLib.Variant('b', False), None)
Gio.bus_own_name_on_connection(bus, 'org.freedesktop.login1', Gio.BusNameOwnerFlags.DO_NOT_QUEUE, None, None)


def signal_requested():
    path = Path('login-signal')
    if path.exists():
        name = path.read_text()
        if name in ('PrepareForSleep', 'PrepareForShutdown'):
            path.unlink()
            bus.emit_signal(None, '/org/freedesktop/login1', 'org.freedesktop.login1.Manager',
                            name, GLib.Variant('(b)', (True,)))
    return True


GLib.timeout_add(50, signal_requested)
GLib.MainLoop().run()
