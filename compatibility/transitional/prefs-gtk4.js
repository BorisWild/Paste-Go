imports.gi.versions.Gtk = '4.0';
const {Adw, Gio, GLib, Secret, Gtk} = imports.gi;
const ExtensionUtils = imports.misc.extensionUtils;

class ExtensionPreferences {
    getSettings() {
        return ExtensionUtils.getSettings();
    }
}

function init() {}

function fillPreferencesWindow(window) {
    new PasteGoPreferences().fillPreferencesWindow(window);
}

