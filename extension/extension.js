import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GUdev from 'gi://GUdev?version=1.0';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {SessionSecret} from './secret.js';
import {createHelpDialog} from './help.js';
import {INPUT_STATUS_INTERFACE, INPUT_STATUS_PATH, InputService} from './ipc.js';
import {Keyboard} from './keyboard.js';
import {createTranslator} from './localization.js';
import {PasteMenu} from './menu.js';
import {touchpadEnabled} from './touchpad.js';

const INPUT_STATUS_XML = `<node><interface name="${INPUT_STATUS_INTERFACE}">
  <property name="Touchpad" type="(ss)" access="read"/>
  <property name="Status" type="(ss)" access="read"/>
</interface></node>`;

export default class PasteGo extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._translate = createTranslator(this._settings);
        this._armed = this._settings.get_boolean('autostart');
        this._state = 'disabled';
        this._mouse = '';
        this._padState = 'disabled';
        this._padName = '';
        this._touchpad = new Gio.Settings({schema_id: 'org.gnome.desktop.peripherals.touchpad'});
        const extension = this;
        this._inputStatus = Gio.DBusExportedObject.wrapJSObject(INPUT_STATUS_XML, {
            get Touchpad() { return [extension._padState, extension._padName]; },
            get Status() { return [extension._state, extension._mouse]; },
        });
        this._inputStatus.export(Gio.DBus.session, INPUT_STATUS_PATH);
        this._inputStatus.emit_property_changed('Status', new GLib.Variant('(ss)', [this._state, this._mouse]));
        this._help = null;
        this._secret = new SessionSecret(GLib.build_filenamev([this.path, 'pastego-secret']), () => {
            this._syncPasswordMenu();
            if (!this._secret.available && this._keyboard.typingPassword)
                this._keyboard.cancel();
        }, () => Main.notify('PasteGo', this._translate('Password protection unavailable.')));
        this._keyboard = new Keyboard(this._settings, () => this._canAct(), this._translate, this._secret);
        this._menu = new PasteMenu(this._translate, action => this._runMenuAction(action));
        this._indicator = new PanelMenu.Button(0.5, 'Paste&Go');
        const indicatorIcon = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            y_align: Clutter.ActorAlign.CENTER,
        });
        indicatorIcon.add_child(new St.Icon({
            icon_name: 'edit-paste-symbolic', style_class: 'system-status-icon',
        }));
        this._disabledDot = new St.Widget({
            style_class: 'pastego-disabled-dot',
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.START,
        });
        indicatorIcon.add_child(this._disabledDot);
        this._indicator.add_child(indicatorIcon);
        this._toggle = new PopupMenu.PopupSwitchMenuItem('Paste & Go', false);
        this._toggle.connect('toggled', (_item, enabled) => {
            this._armed = enabled;
            this._settings.set_boolean('enabled', enabled);
            this._syncCapture();
        });
        this._indicator.menu.addMenuItem(this._toggle);
        this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._setPassword = this._indicator.menu.addAction('', () => {
            if (this._canCapture() && !this._secret.available)
                this._editPassword();
        });
        this._changePassword = this._indicator.menu.addAction('', () => {
            if (this._canCapture() && this._secret.available)
                this._editPassword();
        });
        this._deletePassword = this._indicator.menu.addAction('', () => this._secret.clear());
        for (const item of [this._setPassword, this._changePassword, this._deletePassword]) {
            const icon = item === this._deletePassword ? 'edit-delete-symbolic' : 'dialog-password-symbolic';
            item.insert_child_below(new St.Icon({icon_name: icon, style_class: 'popup-menu-icon'}), item.label);
        }
        this._secretSeparator = new PopupMenu.PopupSeparatorMenuItem();
        this._indicator.menu.addMenuItem(this._secretSeparator);
        this._indicator.menu.connect('open-state-changed', (_menu, open) => {
            if (!open)
                this._syncPasswordMenu();
        });
        this._settingsItem = this._indicator.menu.addAction(this._translate('Settings'), () => this.openPreferences());
        this._helpItem = this._indicator.menu.addAction(this._translate('Help'), () => this._openHelp());
        Main.panel.addToStatusArea(this.uuid, this._indicator);
        this._ipc = new InputService((...status) => this._showStatus(...status), () => this._gesture());
        this._devices = GUdev.Client.new(['input']);
        this._connect(this._devices, 'uevent', (_client, action, device) => {
            if (['add', 'remove', 'change'].includes(action) &&
                device.get_name().startsWith('event') &&
                this._touchpad.get_string('send-events') === 'disabled-on-external-mouse')
                this._syncCapture();
        });
        this._connect(this._touchpad, 'changed', () => this._syncCapture());
        this._connect(this._settings, 'changed', (_settings, key) => {
            if (key === 'interface-language')
                this._updateLanguage();
            else if (key === 'enabled')
                this._armed = this._settings.get_boolean('enabled');
            else if (key === 'autostart' && this._settings.get_boolean('autostart'))
                this._armed = true;
            if (['enabled', 'autostart', 'mouse-device', 'long-press-duration',
                'movement-tolerance', 'debug-logging', 'touchpad-corner', 'touchpad-two-fingers'].includes(key))
                this._syncCapture();
        });
        this._connect(Main.sessionMode, 'updated', () => this._syncCapture());
        this._connect(Main.overview, 'showing', () => this._cancelInteraction());
        this._connect(Main.layoutManager, 'monitors-changed', () => this._cancelInteraction());
        this._connect(global.display, 'notify::focus-window', () => {
            const focused = global.display.get_focus_window();
            if (this._menu.isOpen && focused && focused !== this._target)
                this._menu.close();
        });
        this._syncCapture();
    }

    _connect(source, signal, callback) {
        const id = source.connect(signal, callback);
        this._indicator.connect('destroy', () => source.disconnect(id));
    }

    _canCapture() {
        return this._armed && this._settings.get_boolean('enabled') &&
            !Main.sessionMode.isLocked && !Main.sessionMode.isGreeter;
    }

    _canAct() {
        return this._state === 'active' && this._canCapture() && !Main.overview.visible;
    }

    _syncCapture() {
        const enabled = this._canCapture();
        this._indicator.visible = !Main.sessionMode.isLocked && !Main.sessionMode.isGreeter;
        this._disabledDot.visible = !enabled;
        if (!this._indicator.visible)
            this._help && this._help.close();
        this._syncPasswordMenu();
        this._toggle.setToggleState(this._armed && this._settings.get_boolean('enabled'));
        if (!enabled) {
            this._secret.clear();
            this._cancelInteraction();
            this._ipc.setCapture(null);
            return;
        }
        const padEnabled = touchpadEnabled(this._touchpad.get_string('send-events'), this._devices);
        this._padDisabledByGnome = !padEnabled;
        if (['disabled', 'disabled-gnome'].includes(this._padState))
            this._setPadStatus('disabled', '');
        this._ipc.setCapture([
            this._settings.get_uint('long-press-duration'),
            this._settings.get_uint('movement-tolerance'),
            this._settings.get_string('mouse-device'),
            this._settings.get_boolean('debug-logging'),
            padEnabled && this._settings.get_boolean('touchpad-corner'),
            padEnabled && this._settings.get_boolean('touchpad-two-fingers'),
            ['default', 'areas'].includes(this._touchpad.get_string('click-method')),
        ]);
    }

    _setPadStatus(padState, padName) {
        if (this._padDisabledByGnome && this._canCapture() && padState === 'disabled')
            padState = 'disabled-gnome';
        if (padState !== this._padState || padName !== this._padName) {
            this._padState = padState;
            this._padName = padName;
            this._inputStatus.emit_property_changed('Touchpad', new GLib.Variant('(ss)', [padState, padName]));
        }
    }

    _showStatus(state, mouse, padState = 'unavailable', padName = '') {
        if (state === 'disabled')
            padState = 'disabled';
        this._setPadStatus(padState, padName);
        if (padState === 'active' || padState === 'passive') {
            if (state !== 'active')
                mouse = padName;
            state = 'active';
        }
        const changed = this._state !== state || this._mouse !== mouse;
        this._state = state;
        this._mouse = mouse;
        if (state !== 'active')
            this._cancelInteraction();
        if (changed)
            this._inputStatus.emit_property_changed('Status', new GLib.Variant('(ss)', [state, mouse]));
    }

    _updateLanguage() {
        this._menu.updateLabels();
        this._syncPasswordMenu();
        this._settingsItem.label.text = this._translate('Settings');
        this._helpItem.label.text = this._translate('Help');
    }

    _gesture() {
        if (!this._canAct() || this._menu.isOpen || Main.modalCount || Main.actionMode !== Shell.ActionMode.NORMAL)
            return;

        const [x, y] = global.get_pointer();
        let actor = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
        while (actor && !(actor instanceof Meta.WindowActor))
            actor = actor.get_parent();
        const target = actor && actor.meta_window;
        if (!target || target.is_override_redirect() || target.get_window_type() === Meta.WindowType.DESKTOP)
            return;

        this._keyboard.cancel();
        // The input service consumes the right press, so it never focuses the clicked window.
        if (global.display.get_focus_window() !== target)
            target.activate(global.display.get_current_time_roundtrip());
        if (global.display.get_focus_window() !== target)
            return;

        this._target = target;
        this._menu.setPasswordAvailable(this._secret.available && !this._secret.busy);
        if (!this._menu.open(x, y)) {
            this._target = null;
            if (this._settings.get_boolean('debug-logging'))
                log('[PasteGo] Menu closed: pointer or keyboard grab unavailable');
        }
    }

    _syncPasswordMenu() {
        if (this._indicator.menu.isOpen)
            return;
        const enabled = this._canCapture();
        const available = this._secret.available;
        this._setPassword.label.text = this._translate('Set sudo password');
        this._changePassword.label.text = this._translate('Change sudo password');
        this._deletePassword.label.text = this._translate('Delete sudo password');
        this._setPassword.visible = enabled && !available && !this._secret.busy;
        this._changePassword.visible = enabled && available;
        this._deletePassword.visible = enabled && available;
        this._secretSeparator.visible = enabled && (available || !this._secret.busy);
    }

    _editPassword() {
        this._cancelInteraction();
        this._secret.edit(this._settings.get_string('interface-language') === 'ru');
    }

    _runMenuAction(action) {
        const target = this._target;
        if (!target || !this._canAct() || (action.sudo && !this._secret.available))
            return;
        this._target = null;
        this._keyboard.start(target, action);
    }

    _openHelp() {
        this._indicator.menu.close();
        this._cancelInteraction();
        if (this._help)
            return;

        const dialog = createHelpDialog(this._translate, this.metadata['version-name'] || this.metadata.version);
        this._help = dialog;
        dialog.connect('destroy', () => {
            this._help = null;
        });
        if (!dialog.open())
            dialog.destroy();
    }

    _cancelInteraction() {
        this._target = null;
        this._menu.close();
        this._keyboard.cancel();
    }

    disable() {
        this._secret.destroy();
        this._ipc.destroy();
        this._inputStatus.emit_property_changed('Status', new GLib.Variant('(ss)', ['unavailable', '']));
        this._inputStatus.flush();
        this._inputStatus.unexport();
        this._inputStatus = null;
        this._cancelInteraction();
        this._help && this._help.close();
        this._indicator.destroy();
        this._secret = this._setPassword = this._changePassword = this._deletePassword = this._secretSeparator = null;
        this._menu.destroy();
        this._keyboard.destroy();
        this._ipc = this._indicator = this._menu = this._keyboard = this._touchpad = this._settings = null;
        this._devices = null;
        this._translate = this._settingsItem = this._helpItem = this._disabledDot = null;
    }
}
