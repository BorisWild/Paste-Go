import sys
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

try:
    import evdev
    import gi
    gi.require_version('GUdev', '1.0')
except (ImportError, ValueError) as error:
    raise unittest.SkipTest(f'Install Ubuntu service dependencies: {error}') from error

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'service'))
from devices import pointer_capabilities
from evdev import ecodes as e
from ipc import InputBus, usable_session
from main import Controller
from mouse import MouseCapture

SESSION = {'Active': True, 'LockedHint': False, 'Remote': False, 'Class': 'user',
           'Type': 'wayland', 'Seat': ('seat0', '/seat'), 'State': 'active'}


class ServiceLifecycleTest(unittest.TestCase):
    def setUp(self):
        self.controller = Controller(Mock())
        self.controller.capture = self.capture = Mock()
        self.bus = InputBus.__new__(InputBus)
        self.bus.sleeping = False
        self.bus.controller = self.controller
        self.bus.connection = Mock(is_closed=lambda: False)
        self.bus.reported_status = None
        self.bus.owner, self.bus.token, self.bus.session = ':1.30', 'token', '/session'
        self.bus.session_properties = SESSION.copy()
        self.bus.blocked_session = None
        self.bus.deadline = time.monotonic() + 3

    def test_capability_query_preserves_lease(self):
        self.capture.mouse.name = 'Mouse'
        self.controller.state = 'active'
        invocation = Mock()
        self.bus._method(None, ':1.42', None, None, 'GetCapabilities', None, invocation)
        reply, = invocation.return_value.call_args.args[0].unpack()
        self.assertEqual(reply['mouse-name'], 'Mouse')
        self.assertEqual(reply['touchpad'], 'disabled')
        self.assertEqual(self.bus.owner, ':1.30')
        self.capture.close.assert_not_called()
        self.controller.devices.touchpads.assert_not_called()

    def test_pad_errors_leave_mouse_alone(self):
        self.controller.devices.touchpads.return_value = [Mock()]
        for error, reason in [(ValueError(), 'unsupported'), (PermissionError(), 'access-denied')]:
            self.controller.pad_retry = 0
            with patch('main.Touchpad', side_effect=error):
                self.controller.touchpad(True, True, True, 300)
            self.assertEqual(self.controller.capabilities()['touchpad-reason'], reason)
        self.capture.close.assert_not_called()

    def assert_released(self):
        self.capture.close.assert_called_once()
        self.assertIsNone(self.controller.capture)
        self.assertIsNone(self.bus.owner)
        self.assertEqual(self.bus.connection.emit_signal.call_args.args[3], 'StatusChanged')
        self.assertEqual(self.bus.connection.emit_signal.call_args.args[4].unpack(),
                         ('token', 'disabled', '', 'disabled', ''))

    def test_lease_expiry_releases_grab(self):
        self.bus.deadline = 0
        self.bus.tick()
        self.assert_released()

    def test_client_disconnect_releases_grab(self):
        self.bus._owner_changed(None, None, None, None, None,
                                Mock(unpack=lambda: (':1.30', ':1.30', '')))
        self.assert_released()

    def test_other_client_cannot_replace_capture_lease(self):
        state = self.bus._renew(':1.31', '12345678-0000-0000-0000-000000000000', 400, 10, '', False)
        self.assertEqual(state, ('busy', ''))
        self.capture.close.assert_not_called()

    def test_stale_release_token_cannot_stop_new_capture(self):
        invocation = Mock()
        self.bus._method(None, ':1.30', None, None, 'Release',
                         Mock(unpack=lambda: ('previous-token',)), invocation)
        invocation.return_value.assert_called_once_with(None)
        self.assertEqual(self.bus.owner, ':1.30')
        self.capture.close.assert_not_called()

    def test_lock_hint_releases_grab(self):
        self.bus._session_changed(None, None, '/session', None, None,
                                  Mock(unpack=lambda: ('org.freedesktop.login1.Session',
                                                       {'LockedHint': True}, [])))
        self.assert_released()

    def test_seat_switch_releases_grab(self):
        self.bus._session_changed(None, None, '/session', None, None,
                                  Mock(unpack=lambda: ('org.freedesktop.login1.Session',
                                                       {'Active': False}, [])))
        self.assert_released()

    def test_logind_rejects_non_local_non_graphical_or_locked_session(self):
        self.assertTrue(usable_session(SESSION))
        for change in ({'Remote': True}, {'Type': 'tty'}, {'LockedHint': True},
                       {'Active': False}, {'Seat': ('seat1', '/seat')}):
            with self.subTest(change=change):
                self.assertFalse(usable_session({**SESSION, **change}))

    def test_mouse_removal_closes_grab_and_virtual_device(self):
        path = self.capture.mouse.sysfs_path
        self.controller._hotplug(None, 'remove', Mock(get_sysfs_path=lambda: path))
        self.capture.close.assert_called_once()

    def test_cleanup_closes_original_even_when_virtual_close_raises(self):
        capture = MouseCapture.__new__(MouseCapture)
        capture.watch = capture.timer = 0
        capture.down = set()
        capture.appended = False
        capture.physical = Mock()
        physical = capture.physical
        capture.virtual = Mock()
        capture.virtual.close.side_effect = OSError('broken uinput')
        with self.assertRaises(OSError):
            capture.close()
        physical.close.assert_called_once()


class MouseEventsTest(unittest.TestCase):
    def setUp(self):
        identified = SimpleNamespace(bustype=e.BUS_USB, vendor=1, product=2, version=3)
        self.caps = {e.EV_KEY: [e.BTN_LEFT, e.BTN_RIGHT, e.BTN_SIDE],
                     e.EV_REL: [e.REL_X, e.REL_Y, e.REL_WHEEL]}
        self.physical = Mock(info=identified, capabilities=lambda **_: self.caps)
        self.physical.name = 'Mouse'
        self.virtual = Mock()
        self.output = []
        self.virtual.write.side_effect = lambda *event: self.output.append(event)
        self.virtual.syn.side_effect = lambda: self.output.append('syn')
        with patch('mouse.InputDevice', return_value=self.physical), \
             patch('mouse.VirtualMouse', return_value=self.virtual), \
             patch('mouse.fcntl.ioctl'):
            self.capture = MouseCapture(SimpleNamespace(path='/synthetic'),
                                        lambda: (self.output.append('menu') or True), Mock())

    def send(self, kind, code, value, now=0):
        self.capture._event(SimpleNamespace(type=kind, code=code, value=value), now)

    def test_motion_crossing_threshold_is_delivered_after_right_press(self):
        self.send(e.EV_KEY, e.BTN_RIGHT, 1)
        self.send(e.EV_REL, e.REL_X, 4, .1)
        self.send(e.EV_SYN, e.SYN_REPORT, 0, .1)
        self.send(e.EV_REL, e.REL_X, 7, .2)
        self.send(e.EV_SYN, e.SYN_REPORT, 0, .2)
        self.send(e.EV_KEY, e.BTN_RIGHT, 0, .9)
        self.assertEqual(self.output, [(e.EV_REL, e.REL_X, 4), 'syn',
                                       (e.EV_KEY, e.BTN_RIGHT, 1), 'syn',
                                       (e.EV_REL, e.REL_X, 7), 'syn',
                                       (e.EV_KEY, e.BTN_RIGHT, 0), 'syn'])

    def test_hybrid_endpoint_is_rejected(self):
        self.caps[e.EV_KEY].append(e.KEY_A)
        with self.assertRaises(ValueError):
            pointer_capabilities(self.physical)

    def test_syn_dropped_cancels_pending_press(self):
        self.send(e.EV_KEY, e.BTN_RIGHT, 1)
        self.send(e.EV_SYN, e.SYN_DROPPED, 0, .2)
        self.physical.active_keys.return_value = [e.BTN_RIGHT]
        self.send(e.EV_SYN, e.SYN_REPORT, 0, .5)
        self.send(e.EV_KEY, e.BTN_RIGHT, 0, .6)
        self.assertEqual(self.output, [])
