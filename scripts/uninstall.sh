#!/usr/bin/env bash
set -euo pipefail

uuid=pastego@boriswild.github.io
schema=io.github.BorisWild.PasteGo
if (( EUID == 0 )); then
    echo 'Run this script as the GNOME user who installed PasteGo.' >&2
    exit 1
fi

sudo bash -s <<'SYSTEM'
set -euo pipefail
if [[ -f /etc/systemd/system/pastego.service ]]; then
    systemctl disable --now pastego.service
fi
managed_account=false
if [[ -f /etc/sysusers.d/pastego.conf ]]; then
    managed_account=true
fi
rm -f -- /etc/systemd/system/pastego.service \
    /etc/modules-load.d/pastego.conf /etc/udev/rules.d/71-pastego.rules \
    /etc/dbus-1/system.d/io.github.BorisWild.PasteGo.conf
rm -f -- /usr/local/lib/pastego/{main,devices,mouse,touchpad,gestures,ipc}.py
if [[ -d /usr/local/lib/pastego ]]; then
    rmdir /usr/local/lib/pastego || true
fi
udevadm control --reload-rules
if $managed_account && getent passwd pastego >/dev/null; then
    for node in /dev/uinput /dev/input/event*; do
        if [[ -c $node ]] && getfacl -cp -- "$node" | grep -q '^user:pastego:'; then
            setfacl -x u:pastego -- "$node"
        fi
    done
    userdel pastego
fi
if $managed_account && getent group pastego >/dev/null; then
    groupdel pastego
fi
rm -f -- /etc/sysusers.d/pastego.conf
busctl --system call org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus ReloadConfig
systemctl daemon-reload
SYSTEM

gnome-extensions disable "$uuid" 2>/dev/null || true
ext_dir=${XDG_DATA_HOME:-"$HOME/.local/share"}/gnome-shell/extensions/$uuid
if [[ -f $ext_dir/schemas/gschemas.compiled ]]; then
    gsettings --schemadir "$ext_dir/schemas" reset-recursively "$schema"
fi
if [[ -d $ext_dir ]]; then
    gnome-extensions uninstall "$uuid" 2>/dev/null || rm -rf -- "$ext_dir"
fi
/usr/bin/python3 - "$uuid" <<'PY'
import sys
from gi.repository import Gio
settings = Gio.Settings.new('org.gnome.shell')
for key in ('enabled-extensions', 'disabled-extensions'):
    if key not in settings.props.settings_schema.list_keys():
        continue
    values = settings.get_strv(key)
    if sys.argv[1] in values:
        settings.set_strv(key, [item for item in values if item != sys.argv[1]])
Gio.Settings.sync()
PY
printf 'PasteGo removed.\n'
