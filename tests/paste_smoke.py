"""Private GTK test window for test_desktop.sh. Never send text outside the test bus."""
import os
from pathlib import Path
import sys
import gi

gi.require_version('Gtk', '3.0')
gi.require_version('Gdk', '3.0')
from gi.repository import Gdk, GLib, Gtk

if os.environ['DBUS_SYSTEM_BUS_ADDRESS'] != os.environ['DBUS_SESSION_BUS_ADDRESS']:
    raise SystemExit('Requires the isolated test bus')

window = Gtk.Window(title='PasteGo isolated input test')
backend = type(window.get_display()).__name__
print(f"GTK display: {backend}", flush=True)
if os.environ['GDK_BACKEND'] not in backend.lower():
    raise SystemExit(f"Unexpected GTK display: {backend}")
view = Gtk.TextView()
window.add(view)
window.fullscreen()
window.show_all()
view.grab_focus()
clipboard = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
cases = [
    ('Paste', ['Ctrl+v']),
    ('Paste & Enter', ['Ctrl+v', 'Return']),
    ('Chat Paste', ['Ctrl+v', 'Ctrl+Return']),
    ('Terminal Paste', ['Ctrl+Shift+v', 'Return']),
]
pressed = []
passed = False


def prepare_clipboard():
    # Wayland needs keyboard focus before the client can own the clipboard.
    if not window.is_active():
        return True
    clipboard.set_text('PasteGo sample', -1)
    return start()


def start():
    view.get_buffer().set_text('')
    Path('action').write_text(cases[0][0])
    return False


def check():
    global passed
    label, expected = cases.pop(0)
    buffer = view.get_buffer()
    text = buffer.get_text(*buffer.get_bounds(), False)
    print(label, pressed, repr(text), flush=True)
    if pressed != expected or text != 'PasteGo sample':
        print(f"Paste check: {label} expected {expected}, got {pressed}, text={text!r}", flush=True)
        Gtk.main_quit()
        return False
    pressed.clear()
    if not cases:
        passed = True
        Gtk.main_quit()
    else:
        GLib.timeout_add(300, start)
    return False


def key_press(_widget, event):
    key = Gdk.keyval_name(event.keyval)
    if key not in ('v', 'V', 'Return'):
        return False
    ctrl = bool(event.state & Gdk.ModifierType.CONTROL_MASK)
    shift = bool(event.state & Gdk.ModifierType.SHIFT_MASK)
    pressed.append(('Ctrl+' if ctrl else '') + ('Shift+' if shift else '') +
                   ('v' if key == 'V' else key))
    if len(pressed) == 1:
        GLib.timeout_add(650, check)
    if key == 'Return':
        return True
    if ctrl and shift:
        view.get_buffer().paste_clipboard(clipboard, None, True)
        return True
    return False


def timeout():
    state = Path('shell-state')
    action = Path('action')
    pending = action.read_text() if action.exists() else 'consumed'
    shell = state.read_text() if state.exists() else 'no Shell response'
    print(f"Paste check: timeout on {cases[0][0]}, keys={pressed}, "
          f"focused={window.is_active()}, pending={pending}, {shell}", flush=True)
    Gtk.main_quit()
    return False


view.connect('key-press-event', key_press)
Path('action').write_text('focus')
GLib.timeout_add(100, prepare_clipboard)
GLib.timeout_add_seconds(30, timeout)
Gtk.main()
sys.exit(0 if passed else 1)
