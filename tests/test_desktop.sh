#!/usr/bin/env bash
# An isolated GNOME Shell with an empty home, private session bus and a simulated input service.
set -euo pipefail
project=$(cd "$(dirname "$0")/.." && pwd)
target=$1
uuid=pastego@boriswild.github.io
work=$(mktemp -d)
cleanup() {
    if [[ -n ${PASTEGO_SHELL_LOG:-} && -f $work/shell.log ]]; then
        cp -- "$work/shell.log" "$PASTEGO_SHELL_LOG"
    fi
    # Give portal processes time to unmount their private document filesystem.
    for attempt in {1..50}; do
        if ! mountpoint -q "$work/run/doc"; then
            rm -rf --one-file-system -- "$work"
            return
        fi
        sleep .1
    done
    echo "Temporary portal still mounted at $work/run/doc" >&2
    return 1
}
trap cleanup EXIT
export GNOME_SHELL_SESSION_MODE=user LC_ALL=C HOME=$work XDG_RUNTIME_DIR=$work/run XDG_DATA_HOME=$work/data XDG_CONFIG_HOME=$work/config XDG_CACHE_HOME=$work/cache
unset DISPLAY WAYLAND_DISPLAY XAUTHORITY
mkdir -m 700 "$XDG_RUNTIME_DIR" "$HOME/Desktop"
/usr/bin/python3 -B "$project/scripts/build-extension.py" --profile Modern --output "$work"
[[ $(gnome-shell --version) =~ ^GNOME\ Shell\ ([0-9]+)(\.|$) && ${BASH_REMATCH[1]} == "$target" ]] ||
    { echo "Expected GNOME Shell $target, found $(gnome-shell --version)" >&2; exit 1; }
mkdir -p "$XDG_DATA_HOME/gnome-shell/extensions"
unzip -q "$work/pastego-modern.zip" -d "$XDG_DATA_HOME/gnome-shell/extensions/$uuid"
sed -i "/this._menu = new PasteMenu/r $project/tests/desktop_hook.js" "$XDG_DATA_HOME/gnome-shell/extensions/$uuid/extension.js"
cd "$work"
runner=()
test_session=${2:-wayland}
case $test_session in
    x11|nested) runner=(xvfb-run -a -s '-screen 0 1280x800x24') ;;
    wayland) ;;
    *) exit 2 ;;
esac
"${runner[@]}" dbus-run-session -- bash -eu -c '
    uuid=$1
    test_session=$3
    export DBUS_SYSTEM_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS
    /usr/bin/python3 -B "$2/tests/mock_logind.py" &
    login_mock=$!
    gsettings set org.gnome.desktop.input-sources sources "[(\"xkb\", \"us\")]"
    /usr/bin/python3 -B "$2/tests/desktop_service.py" &
    service=$!
    gsettings --schemadir "$XDG_DATA_HOME/gnome-shell/extensions/$uuid/schemas" set io.github.BorisWild.PasteGo debug-logging true
    gsettings set org.gnome.desktop.interface enable-animations false
    gsettings set org.gnome.shell enabled-extensions "[\"$uuid\"]"
    gsettings set org.gnome.shell disable-user-extensions false
    # A first-login dialog can take the keyboard grab from the GTK window.
    if gsettings list-keys org.gnome.shell | grep -qx welcome-dialog-last-shown-version; then
        gsettings set org.gnome.shell welcome-dialog-last-shown-version "$(gnome-shell --version | cut -d " " -f3)"
    fi
    if [[ $test_session == nested ]]; then
        gnome-shell --wayland --nested >shell.log 2>&1 &
    elif [[ $test_session == x11 ]]; then
        gnome-shell --x11 >shell.log 2>&1 &
    else
        gnome-shell --wayland --headless --virtual-monitor 1280x800 >shell.log 2>&1 &
    fi
    pid=$!
    trap "kill $pid $service $login_mock 2>/dev/null || true" EXIT
    wait_status() {
        for attempt in {1..15}; do
            sleep 1
            kill -0 "$pid" 2>/dev/null || { echo "GNOME Shell exited while waiting for $1" >&2; break; }
            if gdbus call --session --dest org.gnome.Shell --object-path /io/github/BorisWild/PasteGo/InputStatus \
                --method org.freedesktop.DBus.Properties.Get io.github.BorisWild.PasteGo.InputStatus Touchpad \
                2>/dev/null | grep -F "$1"; then
                return 0
            fi
        done
        echo "Timed out waiting for touchpad status: $1" >&2
        tail -50 shell.log
        exit 1
    }
    wait_status "Test Pad"
    gnome-extensions info "$uuid" | tee info
    grep -Eq "State: (ACTIVE|ENABLED)" info || { echo "Extension not active" >&2; exit 1; }
    gsettings set org.gnome.desktop.peripherals.touchpad send-events disabled
    wait_status disabled-gnome
    gsettings set org.gnome.desktop.peripherals.touchpad send-events enabled
    wait_status "Test Pad"
    if [[ $test_session != x11 ]]; then
        unset DISPLAY
        export WAYLAND_DISPLAY=wayland-0 GDK_BACKEND=wayland
    else
        export GDK_BACKEND=x11
    fi
    /usr/bin/python3 -B "$2/tests/paste_smoke.py" || { echo "Paste smoke test failed" >&2; tail -30 shell.log; exit 1; }
    if grep -Fq -e "Te5t!@#_+" -e "Ёж3№,/" shell.log; then
        echo "Test password in Shell log" >&2
        exit 1
    fi
    wait_release() {
        for attempt in {1..50}; do
            [[ -f released ]] && break
            sleep .1
        done
        [[ -f released ]] || { echo "Missing Release on $1"; exit 1; }
    }
    rm -f released
    printf lock >action
    wait_status disabled
    wait_release lock
    test -f inhibitor-released
    printf unlock >action
    wait_status "Test Pad"
    rm -f released
    gnome-extensions disable "$uuid"
    wait_release disable
    gnome-extensions enable "$uuid"
    wait_status "Test Pad"
    gjs -m "$2/tests/secret_shutdown.js" "$XDG_DATA_HOME/gnome-shell/extensions/$uuid/pastego-secret"
    /usr/bin/python3 -B "$2/tests/secret_process.py" "$XDG_DATA_HOME/gnome-shell/extensions/$uuid/pastego-secret"
    kill "$service"
    wait_status unavailable
' _ "$uuid" "$project" "$test_session"
