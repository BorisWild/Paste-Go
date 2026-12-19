#!/usr/bin/env bash
set -euo pipefail

project=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
uuid=pastego@boriswild.github.io

if (( EUID == 0 )); then
    echo 'Run this script as your GNOME desktop user. The script calls sudo for system files.' >&2
    exit 1
fi
source "$project/scripts/lib/extension.sh"
prepare_extension
printf 'Installing PasteGo for GNOME profile %s.\n' "$profile"

sudo bash -s -- "$project" "$EUID" "${packages[@]}" <<'SYSTEM'
set -euo pipefail
project=$1
uid=$2
shift 2
packages=("$@")
if [[ ! -f /etc/sysusers.d/pastego.conf ]] &&
    { getent passwd pastego >/dev/null || getent group pastego >/dev/null; }; then
    echo 'The user or group pastego already exists outside this installation.' >&2
    exit 1
fi
apt-get --no-remove install -y --no-install-recommends "${packages[@]}"
if systemctl is-active --quiet pastego.service; then
    systemctl stop pastego.service
fi
install -D -m 0644 "$project/systemd/pastego.sysusers.conf" /etc/sysusers.d/pastego.conf
systemd-sysusers /etc/sysusers.d/pastego.conf
if [[ $(id -Gn pastego) != pastego ]]; then
    echo 'The PasteGo service account must belong exclusively to the pastego group.' >&2
    exit 1
fi
install -D -m 0644 "$project/systemd/pastego.modules-load.conf" /etc/modules-load.d/pastego.conf
modprobe uinput
install -D -m 0644 "$project/systemd/71-pastego.rules" /etc/udev/rules.d/71-pastego.rules
udevadm control --reload-rules
udevadm trigger --action=change --subsystem-match=misc --sysname-match=uinput --settle
udevadm trigger --action=change --subsystem-match=input --property-match=ID_INPUT_MOUSE=1 --settle
udevadm trigger --action=change --subsystem-match=input --property-match=ID_INPUT_TOUCHPAD=1 --settle
install -d -m 0755 /usr/local/lib/pastego
install -m 0644 "$project"/service/*.py /usr/local/lib/pastego/
install -D -m 0644 "$project/systemd/pastego.service" /etc/systemd/system/pastego.service
sed "s/@USER_ID@/$uid/g" "$project/systemd/pastego.dbus.conf.in" >/etc/dbus-1/system.d/io.github.BorisWild.PasteGo.conf
busctl --system call org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus ReloadConfig
systemctl daemon-reload
systemctl enable --now pastego.service
SYSTEM

systemctl is-active --quiet pastego.service
install_extension
# Shell discovers a newly copied local extension on the next login.
/usr/bin/python3 - "$uuid" <<'PY'
import sys
from gi.repository import Gio
settings = Gio.Settings.new('org.gnome.shell')
uuid = sys.argv[1]
enabled = settings.get_strv('enabled-extensions')
settings.set_strv('enabled-extensions', enabled if uuid in enabled else [*enabled, uuid])
if 'disabled-extensions' in settings.props.settings_schema.list_keys():
    disabled = settings.get_strv('disabled-extensions')
    settings.set_strv('disabled-extensions', [item for item in disabled if item != uuid])
Gio.Settings.sync()
PY
printf 'PasteGo files installed. Sign out and sign back in to load this version of the extension.\n'
if [[ $(gsettings get org.gnome.shell disable-user-extensions) == true ]]; then
    printf 'GNOME currently has user extensions disabled. Enable them in the Extensions app to use PasteGo.\n'
fi
