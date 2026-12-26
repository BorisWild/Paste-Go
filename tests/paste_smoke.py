"""Private GTK test window for test_desktop.sh. Never send text outside the test bus."""
import os
from pathlib import Path
import sys
import subprocess
import gi

gi.require_version('Gtk', '3.0')
gi.require_version('Gdk', '3.0')
from gi.repository import Gdk, GdkPixbuf, GLib, Gtk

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
primary = Gtk.Clipboard.get(Gdk.SELECTION_PRIMARY)
sample = '  Привет 👋\nPasteGo\t sample  '
copies = [
    ('First selection', 'First selection'),
    (sample, sample),
    ('', sample),
    ('x' * (1024 * 1024), sample),
]
cases = [
    ('Paste', ['Ctrl+v'], 'text'),
    ('Paste & Enter', ['Ctrl+v', 'Return'], 'text'),
    ('Chat Paste', ['Ctrl+v', 'Ctrl+Return'], 'text'),
    ('Terminal Paste', ['Ctrl+Shift+v', 'Return'], 'text'),
    ('Sudo paste', ['Return'], 'password'),
    ('Paste', ['Ctrl+v'], 'image'),
    ('Chat Paste', ['Ctrl+v', 'Ctrl+Return'], 'image'),
    ('Sudo paste', ['Return'], 'russian'),
]
image = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, False, 8, 3, 2)
image.fill(0x235678ff)
pressed = []
passed = False


def prepare_clipboard():
    # Wayland needs keyboard focus before the client can own the clipboard.
    if not window.is_active():
        return True
    return copy_selection()


def copy_selection():
    text, _ = copies[0]
    if text == sample:
        buffer = view.get_buffer()
        buffer.set_text(text)
        buffer.select_range(*buffer.get_bounds())
    else:
        primary.set_text(text, -1)
    Path('action').write_text('Copy')
    GLib.timeout_add(100, check_copy)
    return False


def check_copy():
    if Path('action').exists():
        return True
    text, expected = copies[0]
    if clipboard.wait_for_text() != expected:
        return True
    print(f'Copy OK ({len(text)} characters, preserved={text != expected})', flush=True)
    copies.pop(0)
    GLib.timeout_add(300, copy_selection if copies else start)
    return False


def start():
    view.get_buffer().set_text('')
    if cases[0][2] == 'image' and not clipboard.wait_is_image_available():
        clipboard.set_image(image)
    if cases[0][2] == 'russian':
        subprocess.run(['gjs', '-m', str(Path(__file__).with_name('keyring.js')), 'ru'],
                       env=dict(os.environ, PASTEGO_PRIVATE_TEST='1'), check=True)
        subprocess.run(['gsettings', 'set', 'org.gnome.desktop.input-sources', 'sources',
                        "[('xkb', 'ru')]"], check=True)
        GLib.timeout_add(700, send_action)
        return False
    return send_action()


def send_action():
    Path('action').write_text(cases[0][0])
    return False


def check():
    global passed
    label, expected, kind = cases.pop(0)
    buffer = view.get_buffer()
    text = buffer.get_text(*buffer.get_bounds(), False)
    print(label, pressed, f'{len(text)} characters', flush=True)
    if kind == 'password':
        valid = text == 'Te5t!@#_+' and clipboard.wait_for_text() == sample
    elif kind == 'russian':
        valid = text == 'Ёж3№,/' and clipboard.wait_is_image_available()
    elif kind == 'image':
        pasted = buffer.get_start_iter().get_pixbuf()
        valid = pasted and pasted.get_width() == 3 and pasted.get_height() == 2 and \
            pasted.get_pixels()[:3] == image.get_pixels()[:3]
        print('Image pasted:', bool(valid), flush=True)
    else:
        valid = text == sample
    if pressed != expected or not valid or not window.is_active():
        print(f"Paste check: {label} expected {expected}, got {pressed}, length={len(text)}", flush=True)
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
    if copies:
        print(f"Paste check: Copy sent unexpected key {key}", flush=True)
        Gtk.main_quit()
        return True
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
    # Gtk.TextView only handles text by default. Act as an image-aware editor.
    if ctrl and not shift and cases[0][2] == 'image':
        pixbuf = clipboard.wait_for_image()
        if pixbuf:
            buffer = view.get_buffer()
            buffer.insert_pixbuf(buffer.get_start_iter(), pixbuf)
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
    print(f"Paste check: timeout on {'Copy' if copies else cases[0][0]}, keys={pressed}, "
          f"focused={window.is_active()}, pending={pending}, {shell}", flush=True)
    Gtk.main_quit()
    return False


view.connect('key-press-event', key_press)
Path('action').write_text('focus')
GLib.timeout_add(100, prepare_clipboard)
GLib.timeout_add_seconds(30, timeout)
Gtk.main()
sys.exit(0 if passed else 1)
