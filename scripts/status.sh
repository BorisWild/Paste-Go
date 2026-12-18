#!/usr/bin/env bash
set -euo pipefail

uuid=pastego@boriswild.github.io
"$(dirname -- "$0")/check-compatibility.sh" || true
printf 'Input Service: %s\n' "$(systemctl is-active pastego.service || true)"
printf 'System service startup: %s\n' "$(systemctl is-enabled pastego.service 2>/dev/null || true)"
gnome-extensions info "$uuid" 2>/dev/null || printf 'Extension manager status unavailable. See the session D-Bus result below.\n'
if systemctl is-active --quiet pastego.service; then
    /usr/bin/python3 -B - <<'PYTHON'
from gi.repository import Gio, GLib

name = 'io.github.BorisWild.PasteGo'
try:
    bus = Gio.bus_get_sync(Gio.BusType.SYSTEM)
    def query(method):
        return bus.call_sync(name, '/io/github/BorisWild/PasteGo', name, method, None, None,
                             Gio.DBusCallFlags.NO_AUTO_START, 1800, None).unpack()[0]

    query('ListDevices')
    print('Input Service D-Bus: Connected')
    try:
        info = query('GetCapabilities')
    except GLib.Error:
        print('Basic status only. Run ./scripts/install.sh to update the service and its D-Bus policy.')
    else:
        for key, title in [('mouse', 'Mouse status'), ('touchpad', 'Touchpad status'),
                           ('corner', 'Corner hold'), ('two-fingers', 'Two-finger hold')]:
            detail = info.get(key + '-reason') or info.get(key + '-name')
            print(title + ':', info.get(key, 'unknown'), '(' + detail + ')' if detail else '')
except GLib.Error as error:
    print('Input Service D-Bus unavailable:', error.message)
PYTHON
fi
printf 'Touchpad: '
gdbus call --session --dest org.gnome.Shell --object-path /io/github/BorisWild/PasteGo/InputStatus \
    --method org.freedesktop.DBus.Properties.Get io.github.BorisWild.PasteGo.InputStatus Touchpad \
    2>/dev/null || printf 'Status unavailable. Check the extension and service versions.\n'
