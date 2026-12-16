"""Right-button state machine, independent of evdev, GLib and real time."""

from enum import Enum, auto


class State(Enum):
    IDLE = auto()
    RIGHT_BUTTON_PENDING = auto()
    LONG_PRESS_TRIGGERED = auto()


class RightButton:
    def __init__(self, emit_button, open_menu):
        self.emit_button = emit_button
        self.open_menu = open_menu
        self.state = State.IDLE
        self.deadline = None
        self.forwarded = False
        self.dx = self.dy = 0
        self.tolerance = 0

    def press(self, now, duration, tolerance):
        if self.state is not State.IDLE or self.forwarded:
            return
        self.state = State.RIGHT_BUTTON_PENDING
        self.deadline = now + duration
        self.dx = self.dy = 0
        self.tolerance = tolerance

    def move(self, dx, dy):
        if self.state is not State.RIGHT_BUTTON_PENDING:
            return
        self.dx += dx
        self.dy += dy
        if self.dx ** 2 + self.dy ** 2 > self.tolerance ** 2:
            self.passthrough()

    def passthrough(self):
        if self.state is State.RIGHT_BUTTON_PENDING:
            self.state = State.IDLE
            self.deadline = None
            self.forwarded = True
            self.emit_button(True)

    def expire(self, now):
        if self.deadline is None or now < self.deadline:
            return
        self.deadline = None
        self.state = State.LONG_PRESS_TRIGGERED
        if not self.open_menu():
            self.state = State.IDLE
            self.forwarded = True
            self.emit_button(True)

    def release(self, now):
        self.expire(now)
        self.passthrough()
        if self.forwarded:
            self.emit_button(False)
        self.reset()

    def reset(self, forwarded=False):
        self.state = State.IDLE
        self.deadline = None
        self.forwarded = forwarded
