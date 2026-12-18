#!/usr/bin/env bash
set -euo pipefail
session=$1
case $session in x11|wayland) ;; *) exit 2 ;; esac
logs=${RUNNER_TEMP:?}/pastego-logs
mkdir -p "$logs"
export PASTEGO_SHELL_LOG="$logs/$session-shell.log"
if bash tests/test_desktop.sh 46 "$session" 2>&1 | tee "$logs/$session.log"; then
    exit 0
else
    status=$?
fi
reason=$(grep -E 'Timed out waiting|Extension not active|Paste smoke test failed|JS ERROR|Error:|command not found|No such file' \
    "$logs/$session.log" | tail -1 || true)
reason=${reason:-See desktop-logs/$session.log}
reason=${reason//%/%25}
reason=${reason//$'\r'/%0D}
echo "::error title=GNOME 46 $session (exit $status)::${reason:0:500}"
exit "$status"
