const {Clutter, Gio, GLib, GUdev, Meta, Pango, Shell, St} = imports.gi;
const {main: Main, panelMenu: PanelMenu, popupMenu: PopupMenu, dialog: Dialog} = imports.ui;
const {PopupAnimation} = imports.ui.boxpointer;
const Config = imports.misc.config;
const {ModalDialog} = imports.ui.modalDialog;
const {getInputSourceManager} = imports.ui.status.keyboard;
const ExtensionUtils = imports.misc.extensionUtils;

class Extension {
    constructor() {
        this.path = ExtensionUtils.getCurrentExtension().path;
        this.metadata = ExtensionUtils.getCurrentExtension().metadata;
        this.uuid = this.metadata.uuid;
    }

    getSettings() {
        return ExtensionUtils.getSettings();
    }

    openPreferences() {
        ExtensionUtils.openPrefs();
    }
}

function init() {
    return new PasteGo();
}

