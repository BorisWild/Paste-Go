prepare_extension() {
    local target
    target=$("$project/scripts/check-compatibility.sh" --target "$@")
    profile=${target%% *}
    read -r -a packages <<< "${target#* }"
    bundle=$(mktemp -d)
    trap 'rm -rf -- "$bundle"' EXIT
}

install_extension() {
    /usr/bin/python3 -B "$project/scripts/build-extension.py" --profile "$profile" --output "$bundle"
    gnome-extensions install --force "$bundle/pastego-${profile,,}.zip"
    chmod 0755 "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$uuid/pastego-secret"
}
