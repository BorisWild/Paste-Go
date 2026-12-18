#!/usr/bin/env bash
# Build and validate every archive without touching the installed extension.
set -euo pipefail
project=$(cd "$(dirname "$0")/.." && pwd)
out=$(mktemp -d)
trap 'rm -rf -- "$out"' EXIT
/usr/bin/python3 -B "$project/scripts/build-extension.py" --all-lts --output "$out"
for version in 3.36 42 46 50; do
    dir=$out/$version
    unzip -q "$out/pastego-gnome-$version.zip" -d "$dir"
    grep -Fq "\"$version\"" "$dir/metadata.json"
    test -f "$dir/schemas/gschemas.compiled"
    gsettings --schemadir "$dir/schemas" list-keys io.github.BorisWild.PasteGo | grep -Fx 'touchpad-corner'
    for file in "$dir"/*.js; do
        node --input-type=module --check < "$file"
    done
    case $version in
        3.36|42)
            if grep -E '^(import |export )' "$dir"/*.js; then exit 1; fi
            grep -q 'function init()' "$dir/extension.js"
            grep -q 'function init()' "$dir/prefs.js"
            ;;
        *) grep -q 'export default class PasteGo' "$dir/extension.js" ;;
    esac
done
grep -q 'function buildPrefsWidget' "$out/3.36/prefs.js"
grep -q 'function fillPreferencesWindow' "$out/42/prefs.js"
if /usr/bin/python3 "$project/scripts/build-extension.py" --gnome 51 --output "$out" 2>/dev/null; then
    exit 1
fi

# Reopen the same private preferences with each successive LTS schema.
export GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$out/config"
mkdir -p "$XDG_CONFIG_HOME"
schema=io.github.BorisWild.PasteGo
gsettings --schemadir "$out/3.36/schemas" set "$schema" interface-language ru
gsettings --schemadir "$out/3.36/schemas" set "$schema" paste-to-enter-delay 410
gsettings --schemadir "$out/3.36/schemas" set "$schema" mouse-device previous-device
for version in 42 46 50; do
    settings=(gsettings --schemadir "$out/$version/schemas" get "$schema")
    [[ $("${settings[@]}" interface-language) == "'ru'" ]]
    [[ $("${settings[@]}" paste-to-enter-delay) == 'uint32 410' ]]
    [[ $("${settings[@]}" mouse-device) == "'previous-device'" ]]
done
