import unittest

from service.gestures import RightButton, State


class RightButtonTest(unittest.TestCase):
    def setUp(self):
        self.events = []
        self.available = True
        self.button = RightButton(self.events.append, self.menu)

    def menu(self):
        if self.available:
            self.events.append('menu')
        return self.available

    def press(self, now=0):
        self.button.press(now, .4, 10)

    def test_short_click_is_replayed_on_release(self):
        self.press()
        self.button.expire(.2)
        self.assertEqual(self.events, [])
        self.button.release(.399)
        self.assertEqual(self.events, [True, False])
        self.assertEqual(self.button.state, State.IDLE)

    def test_inclusive_deadline_and_one_trigger_per_hold(self):
        self.press()
        self.button.expire(.4)
        self.assertEqual(self.button.state, State.LONG_PRESS_TRIGGERED)
        self.press(.5)
        self.button.expire(5)
        self.button.release(6)
        self.assertEqual(self.events, ['menu'])
        self.press(7)
        self.button.release(7.5)
        self.assertEqual(self.events, ['menu', 'menu'])

    def test_movement_across_radius_restores_press_immediately(self):
        self.press()
        self.button.move(6, 8)
        self.assertEqual(self.events, [])
        self.button.move(1, 0)
        self.assertEqual(self.events, [True])
        self.button.expire(1)
        self.button.release(2)
        self.assertEqual(self.events, [True, False])

    def test_motion_back_towards_origin_stays_in_tolerance(self):
        self.press()
        self.button.move(-8, 0)
        self.button.move(7, 0)
        self.button.expire(.4)
        self.button.release(.5)
        self.assertEqual(self.events, ['menu'])

    def test_unavailable_shell_restores_click(self):
        self.available = False
        self.press()
        self.button.expire(.4)
        self.assertEqual(self.events, [True])
        self.button.release(.5)
        self.assertEqual(self.events, [True, False])

    def test_pending_press_can_be_forwarded_for_other_pointer_events(self):
        self.press()
        self.button.passthrough()
        self.button.passthrough()
        self.button.release(.5)
        self.assertEqual(self.events, [True, False])

    def test_reset_discards_pending_timer_and_ignores_stray_release(self):
        self.press()
        self.button.reset()
        self.button.expire(1)
        self.button.release(2)
        self.assertEqual(self.events, [])
