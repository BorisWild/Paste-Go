prepare_extension() {
    local target
    target=$("$project/scripts/check-compatibility.sh" --target "$@")
    profile=${target%% *}
    read -r -a packages <<< "${target#* }"
    bundle=$(mktemp -d)
    trap 'rm -rf -- "$bundle"' EXIT
    /usr/bin/python3 -B "$project/scripts/build-extension.py" --profile "$profile" --output "$bundle"
}

install_extension() {
    gnome-extensions install --force "$bundle/pastego-${profile,,}.zip"
}
