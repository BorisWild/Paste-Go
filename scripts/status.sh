#!/usr/bin/env bash
set -euo pipefail

uuid=pastego@boriswild.github.io
printf 'Session: %s\n' "${XDG_SESSION_TYPE:-unknown}"
printf 'Input Service: %s\n' "$(systemctl is-active pastego.service || true)"
printf 'System service startup: %s\n' "$(systemctl is-enabled pastego.service 2>/dev/null || true)"
gnome-extensions info "$uuid" 2>/dev/null || printf 'GNOME Shell has not loaded the extension.\n'
if systemctl is-active --quiet pastego.service; then
    busctl --system call io.github.BorisWild.PasteGo /io/github/BorisWild/PasteGo \
        io.github.BorisWild.PasteGo ListDevices || printf 'Input Service D-Bus unavailable for this user.\n'
fi
