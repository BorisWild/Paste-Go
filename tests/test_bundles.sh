#!/usr/bin/env bash
# Build and validate every archive without touching the installed extension.
set -euo pipefail
project=$(cd "$(dirname "$0")/.." && pwd)
out=$(mktemp -d)
trap 'rm -rf -- "$out"' EXIT
gcc -Wall -Werror -O2 "$project/tests/test_secret.c" -o "$out/test-secret" $(pkg-config --cflags --libs glib-2.0)
XDG_RUNTIME_DIR="$out" "$out/test-secret"
/usr/bin/python3 -B "$project/scripts/build-extension.py" --all --output "$out"
for profile in Legacy Transitional Modern; do
    dir=$out/$profile
    unzip -q "$out/pastego-${profile,,}.zip" -d "$dir"
    python3 - "$project" "$dir" "$profile" <<'PY'
import json
from pathlib import Path
import sys
root, bundle, profile = sys.argv[1:]
profiles = json.loads((Path(root) / 'compatibility/gnome.json').read_text())
info = json.loads((Path(bundle) / 'metadata.json').read_text())
assert info['shell-version'] == profiles[profile]['versions']
assert info['uuid'] == 'pastego@boriswild.github.io'
assert info['settings-schema'] == 'io.github.BorisWild.PasteGo'
assert (Path(bundle) / 'compat.js').is_file() == (profile == 'Modern')
assert 'isolated input test' not in (Path(bundle) / 'extension.js').read_text()
PY
    test -f "$dir/schemas/gschemas.compiled"
    test -x "$dir/pastego-secret"
    gsettings --schemadir "$dir/schemas" list-keys io.github.BorisWild.PasteGo | grep -Fx 'touchpad-corner'
    for file in "$dir"/*.js; do
        node --input-type=module --check < "$file"
    done
    case $profile in
        Legacy|Transitional)
            if grep -E '^(import |export )' "$dir"/*.js; then exit 1; fi
            grep -q 'function init()' "$dir/extension.js"
            grep -q 'function init()' "$dir/prefs.js"
            ;;
        Modern)
            grep -q 'export default class PasteGo' "$dir/extension.js"
            node "$project/tests/test_popup_menu.cjs" "$dir"
            node "$project/tests/test_password_input.cjs" "$dir"
            ;;
    esac
done
grep -q 'function buildPrefsWidget' "$out/Legacy/prefs.js"
grep -q 'function fillPreferencesWindow' "$out/Transitional/prefs.js"
if /usr/bin/python3 "$project/scripts/build-extension.py" --profile Unknown --output "$out" 2>/dev/null; then
    exit 1
fi

# Reopen the same private preferences with each successive profile schema.
export GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$out/config"
mkdir -p "$XDG_CONFIG_HOME"
schema=io.github.BorisWild.PasteGo
gsettings --schemadir "$out/Legacy/schemas" set "$schema" interface-language ru
gsettings --schemadir "$out/Legacy/schemas" set "$schema" paste-to-enter-delay 410
gsettings --schemadir "$out/Legacy/schemas" set "$schema" mouse-device previous-device
for profile in Transitional Modern; do
    settings=(gsettings --schemadir "$out/$profile/schemas" get "$schema")
    [[ $("${settings[@]}" interface-language) == "'ru'" ]]
    [[ $("${settings[@]}" paste-to-enter-delay) == 'uint32 410' ]]
    [[ $("${settings[@]}" mouse-device) == "'previous-device'" ]]
done
