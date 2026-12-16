install_extension() (
    local project=$1 uuid=$2 bundle
    bundle=$(mktemp -d)
    trap 'rm -rf -- "$bundle"' EXIT
    cp -a -- "$project/extension/." "$bundle/"
    glib-compile-schemas --strict "$bundle/schemas"
    cd -- "$bundle"
    zip -q -r "$uuid.zip" metadata.json ./*.js stylesheet.css schemas
    gnome-extensions install --force "$bundle/$uuid.zip"
)
