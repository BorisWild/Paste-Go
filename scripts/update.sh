#!/usr/bin/env bash
set -euo pipefail

project=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
uuid=pastego@boriswild.github.io

if (( EUID == 0 )); then
    echo 'Run this script as the GNOME user who installed PasteGo.' >&2
    exit 1
fi

ext_dir=${XDG_DATA_HOME:-"$HOME/.local/share"}/gnome-shell/extensions/$uuid
if [[ ! -f $ext_dir/metadata.json ]]; then
    echo 'PasteGo is not installed for this user. Run ./scripts/install.sh first.' >&2
    exit 1
fi

source "$project/scripts/lib/extension.sh"
prepare_extension --update
install_extension
for file in "$project"/service/*.py; do
    if ! cmp -s "$file" "/usr/local/lib/pastego/${file##*/}"; then
        echo 'Input service differs from this release. Run ./scripts/install.sh to update it.'
        break
    fi
done

printf 'PasteGo extension updated. Sign out and sign back in to load this version.\n'
