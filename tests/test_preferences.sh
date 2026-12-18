#!/usr/bin/env bash
# Supply the Shell preferences host, but use real GTK widgets and a memory settings backend.
set -euo pipefail
version=$1
runtime=${2:-gjs}
project=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
/usr/bin/python3 -B "$project/scripts/build-extension.py" --gnome "$version" --output "$work"
cd "$work"
unzip -q ./*.zip
export GSETTINGS_BACKEND=memory GSETTINGS_SCHEMA_DIR=$work/schemas
export DBUS_SYSTEM_BUS_ADDRESS=unix:path=$work/absent
if [[ $version == 3.36 || $version == 42 ]]; then
    "$runtime" -c 'for (let file of ["extension.js","prefs.js"]) new Function(imports.byteArray.toString(imports.gi.GLib.file_get_contents(file)[1]));'
    sed 's/const ExtensionUtils = imports.misc.extensionUtils;/const ExtensionUtils = {getSettings: () => settings};/' prefs.js > host.js
    if [[ $version == 3.36 ]]; then
        echo 'Gtk.init(null);' >> host.js
    else
        echo 'Adw.init();' >> host.js
    fi
    echo "const settings = new Gio.Settings({schema_id: 'io.github.BorisWild.PasteGo'});" >> host.js
    if [[ $version == 3.36 ]]; then
        echo 'const widget = buildPrefsWidget(); if (widget.get_children().length !== 24) throw Error("Incomplete GTK3 grid");' >> host.js
    else
        echo 'const widget = new Adw.PreferencesWindow(); fillPreferencesWindow(widget);' >> host.js
    fi
    echo "settings.set_string('interface-language', 'ru'); widget.destroy();" >> host.js
    "$runtime" host.js
else
    sed -i '/^import {ExtensionPreferences}/c class ExtensionPreferences { getSettings() { return new Gio.Settings({schema_id: "io.github.BorisWild.PasteGo"}); } }' prefs.js
    cat >>prefs.js <<'JS'
Adw.init();
const widget = new Adw.PreferencesWindow();
const prefs = new PasteGoPreferences();
prefs.fillPreferencesWindow(widget);
prefs.getSettings().set_string('interface-language', 'ru');
widget.destroy();
JS
    "$runtime" -m prefs.js
fi
