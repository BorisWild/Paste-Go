#!/usr/bin/env bash
set -euo pipefail
session=$1
case $session in x11|wayland) ;; *) exit 2 ;; esac
logs=${RUNNER_TEMP:?}/pastego-logs
mkdir -p "$logs"
export PASTEGO_SHELL_LOG="$logs/$session-shell.log"
# Give Mutter a virtual host display and input devices on the CI runner.
# GTK still connects exclusively to the nested Wayland compositor.
mode=$session
if [[ $session == wayland ]]; then
    mode=nested
fi
if bash tests/test_desktop.sh 46 "$mode" 2>&1 | tee "$logs/$session.log"; then
    exit 0
else
    status=$?
fi
# Shell also logs unrelated missing optional services during startup.
reason=$(grep -E '^(Paste check:|Timed out waiting|Extension not active|Paste smoke test failed|GNOME Shell exited|Temporary portal)' \
    "$logs/$session.log" | head -1 || true)
if [[ -z $reason ]]; then
    reason=$(grep -E 'JS ERROR|Error:|command not found|cannot open display' "$logs/$session.log" | tail -1 || true)
fi
reason=${reason:-See desktop-logs/$session.log}
reason=${reason//%/%25}
reason=${reason//$'\r'/%0D}
echo "::error title=GNOME 46 $session (exit $status)::${reason:0:500}"
exit "$status"
