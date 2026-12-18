prepare_extension() {
    shell_version=$("$project/scripts/check-compatibility.sh" --target)
    bundle=$(mktemp -d)
    trap 'rm -rf -- "$bundle"' EXIT
    /usr/bin/python3 -B "$project/scripts/build-extension.py" --gnome "$shell_version" --output "$bundle"
}

install_extension() {
    gnome-extensions install --force "$bundle/pastego-gnome-$shell_version.zip"
}
