"""System-bus capture lease bound to the GNOME client's unique bus name."""

import re
import time

from gi.repository import Gio, GLib

from devices import SEAT

BUS_NAME = 'io.github.BorisWild.PasteGo'
OBJECT_PATH = '/io/github/BorisWild/PasteGo'
DBUS = 'org.freedesktop.DBus'
PROPS = DBUS + '.Properties'
LOGIN = 'org.freedesktop.login1'
LOGIN_PATH = '/org/freedesktop/login1'
LEASE_SECONDS = 3

XML = f'''<node><interface name="{BUS_NAME}">
  <method name="Renew">
    <arg type="s" direction="in" name="token"/>
    <arg type="u" direction="in" name="duration_ms"/>
    <arg type="u" direction="in" name="tolerance"/>
    <arg type="s" direction="in" name="device"/>
    <arg type="b" direction="in" name="debug"/>
    <arg type="s" direction="out" name="state"/>
    <arg type="s" direction="out" name="mouse"/>
  </method>
  <method name="RenewV2">
    <arg type="s" direction="in" name="token"/>
    <arg type="u" direction="in" name="duration_ms"/>
    <arg type="u" direction="in" name="tolerance"/>
    <arg type="s" direction="in" name="device"/>
    <arg type="b" direction="in" name="debug"/>
    <arg type="b" direction="in" name="corner"/>
    <arg type="b" direction="in" name="two"/>
    <arg type="b" direction="in" name="areas"/>
    <arg type="s" direction="out" name="state"/>
    <arg type="s" direction="out" name="mouse"/>
    <arg type="s" direction="out" name="pad_state"/>
    <arg type="s" direction="out" name="pad"/>
  </method>
  <method name="Release"><arg type="s" direction="in" name="token"/></method>
  <method name="GetCapabilities"><arg type="a{{ss}}" direction="out" name="capabilities"/></method>
  <method name="ListDevices"><arg type="a(ss)" direction="out" name="devices"/></method>
  <signal name="StatusChanged">
    <arg type="s" name="token"/>
    <arg type="s" name="state"/>
    <arg type="s" name="mouse"/>
    <arg type="s" name="pad_state"/>
    <arg type="s" name="pad"/>
  </signal>
  <signal name="LongPress"><arg type="s" name="token"/><arg type="t" name="timestamp_us"/></signal>
</interface></node>'''


def usable_session(properties):
    return (properties.get('Active') is True and properties.get('LockedHint') is False
            and properties.get('Remote') is False and properties.get('Class') == 'user'
            and properties.get('Type') in ('wayland', 'x11')
            and properties.get('Seat', ('',))[0] == SEAT
            and properties.get('State') == 'active')


class InputBus:
    def __init__(self, connection, controller, quit_loop):
        self.connection = connection
        self.controller = controller
        self.quit_loop = quit_loop
        self.owner = self.token = self.session = None
        self.reported_status = None
        self.deadline = 0
        self.blocked_session = None
        self.sleeping = False
        self.session_properties = {}
        self.node = Gio.DBusNodeInfo.new_for_xml(XML)
        self.object_id = connection.register_object(OBJECT_PATH, self.node.interfaces[0],
                                                    self._method, None, None)
        self.subscriptions = [
            self._subscribe(DBUS, DBUS, 'NameOwnerChanged', self._owner_changed),
            self._subscribe(LOGIN, PROPS, 'PropertiesChanged', self._session_changed),
            self._subscribe(LOGIN, LOGIN + '.Session', None, self._session_signal),
            self._subscribe(LOGIN, LOGIN + '.Manager', 'SessionRemoved', self._session_removed),
            self._subscribe(LOGIN, LOGIN + '.Manager', 'PrepareForSleep', self._sleep),
        ]
        self.name_id = Gio.bus_own_name_on_connection(
            connection, BUS_NAME, Gio.BusNameOwnerFlags.DO_NOT_QUEUE, None, self._name_lost)
        self.closed_id = connection.connect('closed', lambda *_args: self._name_lost(None, BUS_NAME))

    def _subscribe(self, sender, interface, signal, callback):
        return self.connection.signal_subscribe(sender, interface, signal, None, None,
                                                Gio.DBusSignalFlags.NONE, callback)

    def _call(self, destination, path, interface, method, params):
        reply = self.connection.call_sync(destination, path, interface, method, params, None,
                                          Gio.DBusCallFlags.NO_AUTO_START, 500, None)
        return reply.unpack()[0]

    def _properties(self, path, interface):
        return self._call(LOGIN, path, PROPS, 'GetAll', GLib.Variant('(s)', (interface,)))

    def _find_session(self, sender):
        uid = self._call(DBUS, '/org/freedesktop/DBus', DBUS, 'GetConnectionUnixUser',
                         GLib.Variant('(s)', (sender,)))
        user = self._call(LOGIN, LOGIN_PATH, LOGIN + '.Manager', 'GetUser',
                          GLib.Variant('(u)', (uid,)))
        session, path = self._properties(user, LOGIN + '.User').get('Display', ('', '/'))
        if not session or path == self.blocked_session:
            return None, {}
        props = self._properties(path, LOGIN + '.Session')
        return (path, props) if usable_session(props) else (None, {})

    def _method(self, _conn, sender, _path, _iface, method, parameters, invocation):
        try:
            self.tick()
            if method in ('Renew', 'RenewV2'):
                args = parameters.unpack()
                state = self._renew(sender, *args[:5])
                pad = (state[0], '')
                if (sender, args[0]) == (self.owner, self.token):
                    options = args[5:] or (False, False, False)
                    pad = self.controller.touchpad(*options, args[1])
                    self.status_changed(state + pad)
                reply = (GLib.Variant('(ssss)', state + pad) if method == 'RenewV2'
                         else GLib.Variant('(ss)', state))
            elif method == 'Release':
                if (sender, parameters.unpack()[0]) == (self.owner, self.token):
                    self.release()
                reply = None
            elif method == 'GetCapabilities':
                reply = GLib.Variant('(a{ss})', (self.controller.capabilities(),))
            elif method == 'ListDevices':
                mice = self.controller.devices.mice()
                reply = GLib.Variant('(a(ss))', ([(mouse.id, mouse.name) for mouse in mice],))
            else:
                raise ValueError('unknown method')
            invocation.return_value(reply)
        except ValueError:
            invocation.return_dbus_error(DBUS + '.Error.InvalidArgs', 'Invalid capture parameters')
        except GLib.Error:
            self.release()
            invocation.return_dbus_error(BUS_NAME + '.Unavailable', 'Session or bus unavailable')
        except Exception:
            self.release()
            invocation.return_dbus_error(BUS_NAME + '.Unavailable', 'Input Service error')
            raise

    def _renew(self, sender, token, duration, tolerance, device, debug):
        valid_token = re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', token)
        if (not valid_token or not 150 <= duration <= 2000 or not 1 <= tolerance <= 100
                or (device and not re.fullmatch(r'[0-9a-f]{64}', device))):
            raise ValueError('invalid capture parameters')
        if self.sleeping:
            return 'inactive-session', ''
        if self.owner is not None and (sender, token) != (self.owner, self.token):
            return 'busy', ''
        if self.owner is None:
            self.session, self.session_properties = self._find_session(sender)
            if self.session is None:
                return 'inactive-session', ''
            self.owner, self.token = sender, token
        self.deadline = time.monotonic() + LEASE_SECONDS
        return self.controller.request(device, duration, tolerance, debug)

    def _owner_changed(self, _conn, _sender, _path, _iface, _signal, parameters):
        name, old, new = parameters.unpack()
        if (name == self.owner and not new) or (name == LOGIN and old != new):
            self.release()
        if name == LOGIN and old != new:
            self.blocked_session = None

    def _session_changed(self, _conn, _sender, path, _iface, _signal, parameters):
        interface, changed, invalidated = parameters.unpack()
        if interface != LOGIN + '.Session':
            return
        if path == self.blocked_session and changed.get('LockedHint') is False:
            self.blocked_session = None
        if path != self.session:
            return
        for key in invalidated:
            self.session_properties.pop(key, None)
        self.session_properties.update(changed)
        if not usable_session(self.session_properties):
            self.release()

    def _session_signal(self, _conn, _sender, path, _iface, signal, _parameters):
        if signal == 'Lock' and path == self.session:
            self.blocked_session = path
            self.release()
        elif signal == 'Unlock' and path == self.blocked_session:
            self.blocked_session = None

    def _sleep(self, _conn, _sender, _path, _iface, _signal, parameters):
        self.sleeping, = parameters.unpack()
        if self.sleeping:
            self.release()

    def _session_removed(self, _conn, _sender, _path, _iface, _signal, parameters):
        _, path = parameters.unpack()
        if path == self.session:
            self.release()
        if path == self.blocked_session:
            self.blocked_session = None

    def status_changed(self, status):
        if self.owner is None or status == self.reported_status or self.connection.is_closed():
            return
        try:
            self.connection.emit_signal(self.owner, OBJECT_PATH, BUS_NAME, 'StatusChanged',
                                        GLib.Variant('(sssss)', (self.token, *status)))
        except GLib.Error:
            return  # The connection can close while queuing a notification.
        self.reported_status = status

    def open_menu(self):
        if (self.owner is None or self.connection.is_closed()
                or time.monotonic() >= self.deadline):
            return False
        self.connection.emit_signal(self.owner, OBJECT_PATH, BUS_NAME, 'LongPress',
                                    GLib.Variant('(st)', (self.token, GLib.get_monotonic_time())))
        return True

    def tick(self):
        if self.owner is not None and time.monotonic() >= self.deadline:
            self.release()

    def release(self):
        self.controller.release()
        self.status_changed(('disabled', '', 'disabled', ''))
        self.owner = self.token = self.session = None
        self.reported_status = None
        self.session_properties = {}

    def _name_lost(self, _conn, _name):
        self.release()
        self.quit_loop()

    def close(self):
        self.release()
        self.connection.disconnect(self.closed_id)
        for subscription in self.subscriptions:
            self.connection.signal_unsubscribe(subscription)
        Gio.bus_unown_name(self.name_id)
        self.connection.unregister_object(self.object_id)
