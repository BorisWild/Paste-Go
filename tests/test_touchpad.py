import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'service'))
try:
    from evdev import AbsInfo, InputEvent, ecodes as e
    from gi.repository import GLib, Gio
    from touchpad import Gesture, Touchpad, X, Y, capabilities
    from main import Controller
    from mouse import VirtualMouse
    from touchpad import VirtualPad
    from ipc import InputBus, XML
except ImportError as error:
    raise unittest.SkipTest(str(error)) from error


AXES = {X: AbsInfo(0, 0, 1250, 0, 0, 10), Y: AbsInfo(0, 0, 730, 0, 0, 10)}
ONE = {1: (1000, 690)}
TWO = {1: (300, 400), 2: (700, 400)}
DOWN, UP = [(e.BTN_LEFT, 1)], [(e.BTN_LEFT, 0)]


class EvdevCompatibility(unittest.TestCase):
    def test_virtual_devices_with_and_without_fd_argument(self):
        for args in ((), (42,)):
            relay = SimpleNamespace(fd=42)
            self.assertIsNone(VirtualMouse._find_device(relay, *args))
            with patch('touchpad.fcntl.ioctl') as ioctl:
                ioctl.side_effect = lambda fd, op, buf: buf.__setitem__(slice(0, 6), b'input9')
                self.assertIsNone(VirtualPad._find_device(relay, *args))
                self.assertEqual(ioctl.call_args.args[0], 42)
                self.assertEqual(relay.sysname, 'input9')


class Gestures(unittest.TestCase):
    def setUp(self):
        self.open = Mock(return_value=True)
        self.emit = Mock()
        self.g = Gesture(AXES, True, True, .3, self.open, self.emit)

    def test_short_corner(self):
        self.g.update(0, ONE, DOWN)
        self.g.update(.12, ONE, UP)
        self.assertEqual(self.emit.call_args_list, [call(*DOWN[0]), call(*UP[0])])
        self.open.assert_not_called()

    def test_long_corner(self):
        self.g.update(0, ONE, DOWN)
        self.g.expire(.31)
        self.g.update(.4, {}, UP)
        self.open.assert_called_once()
        self.emit.assert_not_called()

    def test_failed_menu_preserves_click(self):
        self.open.return_value = False
        self.g.update(0, ONE, DOWN)
        self.g.update(.5, ONE, UP)
        self.assertEqual(self.emit.call_args_list, [call(*DOWN[0]), call(*UP[0])])

    def test_drag_and_left(self):
        for point in (ONE, {1: (100, 200)}):
            self.g.update(0, point, DOWN)
            self.g.update(.1, {1: (150, 200)}, [])
            self.emit.assert_called_with(*DOWN[0])
            self.g.update(.6, {}, UP)
        self.open.assert_not_called()

    def test_two_finger_minimum_jitter_and_rearm(self):
        self.g.duration = .15
        self.g.update(0, TWO, [])
        self.g.update(.2, {**TWO, 1: (304, 402)}, [])
        self.open.assert_not_called()
        self.g.expire(.31)
        self.g.update(.5, ONE, [])
        self.g.update(.6, TWO, [])
        self.g.expire(1)
        self.open.assert_called_once()
        self.g.update(2, {}, [])
        self.g.update(3, TWO, [])
        self.g.expire(4)
        self.assertEqual(self.open.call_count, 2)

    def test_tap_scroll_pinch_replacement_third_and_button(self):
        for points, buttons in [({}, []), ({1: (300, 430), 2: (700, 430)}, []),
                                ({1: (250, 400), 2: (750, 400)}, []),
                                ({3: (300, 400), 2: (700, 400)}, []),
                                ({**TWO, 3: (800, 200)}, []), (TWO, DOWN)]:
            with self.subTest(points=points):
                self.g.update(0, TWO, [])
                self.g.update(.1, points, buttons)
                if points:
                    self.g.update(.2, TWO, [])
                self.g.expire(1)
                self.open.assert_not_called()
                self.g.update(2, {}, UP if buttons else [])

    def test_slow_scroll_then_pause(self):
        for n in range(6):
            self.g.update(n * .05, {i: (x, y + n * 5) for i, (x, y) in TWO.items()}, [])
        self.g.expire(1)
        self.open.assert_not_called()

    def test_disable_two(self):
        self.g.two = False
        self.g.update(0, TWO, [])
        self.g.expire(1)
        self.open.assert_not_called()


class Relay(unittest.TestCase):
    def setUp(self):
        self.device = Mock()
        self.device.name = 'ASUS'
        self.device.info.bustype = e.BUS_I2C
        self.device.input_props.return_value = [e.INPUT_PROP_BUTTONPAD]
        self.device.active_keys.return_value = []
        self.device.capabilities.return_value = {
            e.EV_KEY: [e.BTN_TOUCH, e.BTN_LEFT, e.BTN_TOOL_FINGER],
            e.EV_ABS: list(AXES.items()) + [(e.ABS_X, AXES[X]), (e.ABS_Y, AXES[Y]),
                                            (e.ABS_MT_SLOT, AbsInfo(0, 0, 4, 0, 0, 0)),
                                            (e.ABS_MT_TRACKING_ID, AXES[X])]}
        self.client = Mock()
        self.open = Mock(return_value=True)
        self.error = Mock()

    def pad(self, corner=True, two=True, areas=True, controller=None):
        open_menu = controller._open_menu if controller else self.open
        status_changed = controller._status_changed if controller else Mock()
        with patch('touchpad.InputDevice', return_value=self.device), patch('touchpad.VirtualPad'), \
                patch('touchpad.fcntl.ioctl'), patch('touchpad.GLib.unix_fd_add_full', return_value=0), \
                patch('touchpad.GLib.timeout_add', return_value=0):
            pad = Touchpad(SimpleNamespace(id='a', name='ASUS', path='/dev/input/event99'),
                           self.client, (corner, two, areas, 300),
                           open_menu, self.error, status_changed)
        self.addCleanup(pad.close)
        return pad

    def test_reject_keyboard(self):
        self.device.capabilities.return_value[e.EV_KEY].append(e.KEY_A)
        with self.assertRaises(ValueError):
            capabilities(self.device)

    def test_unclassified_virtual_and_clickfinger(self):
        self.client.query_by_subsystem.return_value = []
        pad = self.pad()
        virtual = pad.virtual
        virtual.sysname = 'input99'
        with patch('touchpad.GLib.timeout_add', return_value=0) as schedule:
            for delay in (500, 1000, 2000):
                self.assertEqual(pad._activate(), GLib.SOURCE_REMOVE)
                schedule.assert_called_with(delay, pad._activate)
                self.assertEqual(pad.state, 'starting')
                virtual.close.assert_not_called()
            pad._activate()
            self.assertEqual(schedule.call_count, 3)
        virtual.close.assert_called_once()
        pad.on_status_changed.assert_called_once()
        self.assertEqual(pad.state, 'passive')
        self.device.grab.assert_not_called()
        self.assertIsNone(self.pad(areas=False).virtual)

    def test_read_only(self):
        pad = self.pad(False)
        self.assertIsNone(pad.virtual)
        pad.frame = [(e.EV_ABS, k, v) for k, v in [(e.ABS_MT_TRACKING_ID, 1), (X, 1000), (Y, 690)]]
        pad.frame.append((e.EV_KEY, e.BTN_LEFT, 1))
        pad._report(0)
        pad.gesture.expire(1)
        self.open.assert_not_called()

    def classify_virtual(self, pad):
        pad.virtual.sysname = 'input99'
        dev = Mock()
        dev.get_sysfs_path.return_value = '/sys/devices/virtual/input/input99/event99'
        dev.get_property.side_effect = lambda name: '1' if name == 'ID_INPUT_TOUCHPAD' else None
        self.client.query_by_subsystem.return_value = [dev]

    def test_delayed_classification_activates_same_clone(self):
        pad = self.pad()
        virtual = pad.virtual
        virtual.sysname = 'input99'
        self.client.query_by_subsystem.return_value = []
        with patch('touchpad.GLib.timeout_add', return_value=0) as schedule:
            pad._activate()
        self.device.grab.assert_not_called()
        pad.on_status_changed.assert_not_called()
        self.classify_virtual(pad)
        self.assertEqual(schedule.call_args.args[1](), GLib.SOURCE_REMOVE)
        self.assertIs(pad.virtual, virtual)
        self.assertEqual(pad.state, 'active')
        self.device.grab.assert_called_once()
        pad.on_status_changed.assert_called_once()

    def test_close_cancels_classification_retry(self):
        pad = self.pad()
        pad.virtual.sysname = 'input99'
        self.client.query_by_subsystem.return_value = []
        with patch('touchpad.GLib.timeout_add', return_value=42):
            pad._activate()
        with patch('touchpad.GLib.source_remove') as remove:
            pad.close()
            remove.assert_called_once_with(42)
        self.device.grab.assert_not_called()

    def test_full_frames(self):
        pad = self.pad()
        virtual = pad.virtual
        self.classify_virtual(pad)
        pad._activate()
        self.device.grab.assert_called_once()
        events = [(e.EV_ABS, k, v) for k, v in [(e.ABS_MT_TRACKING_ID, 1), (X, 300), (Y, 400),
                  (e.ABS_MT_SLOT, 1), (e.ABS_MT_TRACKING_ID, 2), (X, 700), (Y, 400)]]
        self.device.read.side_effect = [[InputEvent(1, 0, *ev) for ev in events + [(0, 0, 0)]],
                                        BlockingIOError()]
        pad._drain()
        self.assertEqual(virtual.write.call_args_list, [call(e.EV_ABS, e.ABS_MT_SLOT, 0)] +
                         [call(*ev) for ev in events])
        self.open.assert_called_once()
        self.device.read.side_effect = [[InputEvent(2, 0, 0, e.SYN_DROPPED, 0)]]
        self.assertFalse(pad._read(1, GLib.IO_IN))
        self.error.assert_called_once()

    def test_independent_lifetime(self):
        c = Controller(Mock())
        c.capture = mouse = Mock()
        c.devices.touchpads.return_value = [SimpleNamespace(id='a', name='ASUS')]
        with patch('main.Touchpad', return_value=self.pad(False)):
            self.assertEqual(c.touchpad(False, True, True, 300), ('active', 'ASUS'))
            c.touchpad(False, False, True, 300)
            self.device.close.assert_called_once()
            mouse.close.assert_not_called()
            self.assertIsNone(c.pad)

    def test_v2_contract_and_legacy(self):
        iface = Gio.DBusNodeInfo.new_for_xml(XML).interfaces[0]
        bus = InputBus.__new__(InputBus)
        bus.sleeping = False
        bus.connection = Mock(is_closed=lambda: False)
        bus.reported_status = None
        bus.controller = Mock()
        bus.controller.request.return_value = ('no-mouse', '')
        bus.controller.touchpad.return_value = ('active', 'ASUS')
        bus.owner = bus.token = None
        bus._find_session = Mock(return_value=('/session', {}))
        for method, extra in [('RenewV2', (True, True, True)), ('Renew', ())]:
            args = ('12345678-0000-0000-0000-000000000000', 300, 10, '', False) + extra
            sig = ''.join(a.signature for a in iface.lookup_method(method).in_args)
            inv = Mock()
            bus._method(None, ':1.1', None, None, method, GLib.Variant('(' + sig + ')', args), inv)
            reply = inv.return_value.call_args.args[0].unpack()
            self.assertEqual(reply, ('no-mouse', '') + (('active', 'ASUS') if extra else ()))
        bus.controller.touchpad.assert_called_with(False, False, False, 300)

    def test_suspend_releases_both_devices(self):
        bus = InputBus.__new__(InputBus)
        bus.owner = None
        c = bus.controller = Controller(Mock())
        c.pad = pad = Mock()
        c.capture = mouse = Mock()
        bus._sleep(None, None, None, None, None, GLib.Variant('(b)', (True,)))
        pad.close.assert_called_once()
        mouse.close.assert_called_once()
        self.assertTrue(bus.sleeping)
        self.assertIsNone(bus.owner)
        bus._sleep(None, None, None, None, None, GLib.Variant('(b)', (False,)))
        self.assertFalse(bus.sleeping)

    def test_first_corner_hold_follows_activation_notification_without_renewal(self):
        controller = Controller(Mock())
        controller.devices.mice.return_value = []
        controller.devices.touchpads.return_value = [SimpleNamespace(id='a', name='ASUS')]
        bus = controller.bus = InputBus.__new__(InputBus)
        bus.controller = controller
        bus.connection = Mock(is_closed=lambda: False)
        bus.sleeping = False
        bus.owner = bus.token = bus.reported_status = None
        bus._find_session = Mock(return_value=('/session', {}))
        token = '12345678-0000-0000-0000-000000000000'
        args = GLib.Variant('(suusbbbb)', (token, 300, 10, '', False, True, True, True))
        pad = self.pad(controller=controller)
        self.classify_virtual(pad)
        invocation = Mock()
        with patch('main.Touchpad', return_value=pad):
            bus._method(None, ':1.1', None, None, 'RenewV2', args, invocation)
        self.assertEqual(invocation.return_value.call_args.args[0].unpack(),
                         ('no-mouse', '', 'starting', 'ASUS'))

        pad._activate()
        pad.frame = [(e.EV_ABS, e.ABS_MT_TRACKING_ID, 1),
                     (e.EV_ABS, X, 1000), (e.EV_ABS, Y, 690),
                     (e.EV_KEY, e.BTN_LEFT, 1)]
        pad._report(.4)
        pad.gesture.expire(.7)

        initial, active, gesture = [c.args for c in bus.connection.emit_signal.call_args_list]
        self.assertEqual([msg[0] for msg in (initial, active, gesture)], [':1.1'] * 3)
        self.assertEqual([msg[3] for msg in (initial, active, gesture)],
                         ['StatusChanged', 'StatusChanged', 'LongPress'])
        self.assertEqual(active[4].unpack(), (token, 'no-mouse', '', 'active', 'ASUS'))
        self.assertEqual(gesture[4].unpack()[0], token)

    def test_write_failure_falls_back_to_read_only(self):
        c = Controller(Mock())
        c.capture = mouse = Mock()
        c.pad = pad = self.pad()
        pad.grabbed = True
        pad.on_error = c._pad_error
        pad.virtual.write.side_effect = OSError('relay failed')
        self.device.read.side_effect = [[InputEvent(1, 0, e.EV_ABS, X, 10), InputEvent(1, 0, 0, 0, 0)]]
        self.assertFalse(pad._read(1, GLib.IO_IN))
        self.device.close.assert_called_once()
        self.assertIsNone(c.pad)
        c.pad_retry = 0
        c.devices.touchpads.return_value = [pad.device]
        with patch('main.Touchpad', return_value=self.pad(False)) as create:
            state, _ = c.touchpad(True, True, True, 300)
            self.assertEqual(state, 'passive')
            self.assertEqual(create.call_args.args[2], (False, True, True, 300))
        mouse.close.assert_not_called()

    def test_partial_capabilities_do_not_claim_corner(self):
        controller = Controller(Mock())
        pad = controller.pad = self.pad()
        pad.virtual.sysname = 'input99'
        self.client.query_by_subsystem.return_value = []
        self.assertEqual(controller.capabilities()['corner'], 'starting')
        with patch('touchpad.GLib.timeout_add', return_value=0):
            for _ in range(4):
                pad._activate()
        info = controller.capabilities()
        self.assertEqual(info['touchpad'], 'passive')
        self.assertEqual(info['corner'], 'unavailable')
        self.assertEqual(info['two-fingers'], 'active')

    def test_idle_deadline_on_glib_loop(self):
        import time

        pad = self.pad(False)
        loop = GLib.MainLoop()
        fired = []

        def opened():
            fired.append(time.monotonic())
            loop.quit()
            return True

        pad.gesture.open_menu = opened
        start = time.monotonic()
        pad.gesture.update(start, TWO, [])
        self.device.read.side_effect = BlockingIOError()
        pad._drain()
        guard = GLib.timeout_add(1200, loop.quit)
        loop.run()
        if fired:
            GLib.source_remove(guard)
        self.assertEqual(len(fired), 1)
        self.assertGreaterEqual(fired[0] - start, .3)
        self.assertFalse(pad.timer)
        self.error.assert_not_called()

    def test_release_before_same_frame_lift(self):
        pad = self.pad()
        pad.grabbed = True
        pad.frame = [(e.EV_ABS, e.ABS_MT_TRACKING_ID, 1),
                     (e.EV_ABS, X, 1000), (e.EV_ABS, Y, 690),
                     (e.EV_KEY, e.BTN_LEFT, 1)]
        pad._report(0)
        pad.virtual.reset_mock()
        pad.frame = [(e.EV_KEY, e.BTN_LEFT, 0), (e.EV_ABS, e.ABS_MT_TRACKING_ID, -1)]
        pad._report(.1)
        self.assertEqual(pad.virtual.write.call_args_list, [
            call(e.EV_KEY, e.BTN_LEFT, 1), call(e.EV_KEY, e.BTN_LEFT, 0),
            call(e.EV_ABS, e.ABS_MT_TRACKING_ID, -1)])
