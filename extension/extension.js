import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {createHelpDialog} from './help.js';
import {InputService} from './ipc.js';
import {Keyboard} from './keyboard.js';
import {createTranslator} from './localization.js';
import {PasteMenu} from './menu.js';

const STATUS = {
    active: 'capturing',
    disabled: 'disabled',
    starting: 'connecting mouse…',
    'no-mouse': 'waiting for a mouse',
    'device-error': 'cannot capture mouse',
    'inactive-session': 'waiting for an active session',
    busy: 'in use by another client',
    unavailable: 'unavailable',
};

export default class PasteGo extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._translate = createTranslator(this._settings);
        this._armed = this._settings.get_boolean('autostart');
        this._state = 'disabled';
        this._mouse = '';
        this._help = null;
        this._keyboard = new Keyboard(this._settings, () => this._canAct(), this._translate);
        this._menu = new PasteMenu(this._translate, action => this._paste(action));
        this._indicator = new PanelMenu.Button(0.5, 'Paste&Go');
        this._indicator.add_child(new St.Icon({
            icon_name: 'edit-paste-symbolic', style_class: 'system-status-icon',
        }));
        this._toggle = new PopupMenu.PopupSwitchMenuItem(this._translate('Enable Paste&Go'), false);
        this._toggle.connect('toggled', (_item, enabled) => {
            this._armed = enabled;
            this._settings.set_boolean('enabled', enabled);
            this._syncCapture();
        });
        this._indicator.menu.addMenuItem(this._toggle);
        this._status = new PopupMenu.PopupMenuItem('', {reactive: false, can_focus: false});
        this._indicator.menu.addMenuItem(this._status);
        this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._settingsItem = this._indicator.menu.addAction(this._translate('Settings'), () => this.openPreferences());
        this._helpItem = this._indicator.menu.addAction(this._translate('Help'), () => this._openHelp());
        Main.panel.addToStatusArea(this.uuid, this._indicator);
        this._ipc = new InputService((state, mouse) => this._showStatus(state, mouse), () => this._gesture());
        this._settings.connectObject('changed', (_settings, key) => {
            if (key === 'interface-language')
                this._updateLanguage();
            else if (key === 'enabled')
                this._armed = this._settings.get_boolean('enabled');
            else if (key === 'autostart' && this._settings.get_boolean('autostart'))
                this._armed = true;
            if (['enabled', 'autostart', 'mouse-device', 'long-press-duration',
                'movement-tolerance', 'debug-logging'].includes(key))
                this._syncCapture();
        }, this._indicator);
        Main.sessionMode.connectObject('updated', () => this._syncCapture(), this._indicator);
        Main.overview.connectObject('showing', () => this._cancelInteraction(), this._indicator);
        Main.layoutManager.connectObject('monitors-changed', () => this._cancelInteraction(), this._indicator);
        global.display.connectObject('notify::focus-window', () => {
            const focused = global.display.get_focus_window();
            if (this._menu.isOpen && focused && focused !== this._target)
                this._menu.close();
        }, this._indicator);
        this._syncCapture();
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
        if (!this._indicator.visible)
            this._help?.close();
        this._toggle.setToggleState(this._armed && this._settings.get_boolean('enabled'));
        if (!enabled) {
            this._cancelInteraction();
            this._ipc.setCapture(null);
            return;
        }
        this._ipc.setCapture([
            this._settings.get_uint('long-press-duration'),
            this._settings.get_uint('movement-tolerance'),
            this._settings.get_string('mouse-device'),
            this._settings.get_boolean('debug-logging'),
        ]);
    }

    _showStatus(state, mouse) {
        this._state = state;
        this._mouse = mouse;
        if (state !== 'active')
            this._cancelInteraction();
        this._updateStatusLabel();
    }

    _updateStatusLabel() {
        this._status.label.text = this._translate('Input Service') + ' · ' +
            this._translate(STATUS[this._state] ?? STATUS.unavailable) +
            (this._state === 'active' && this._mouse ? ` (${this._mouse})` : '');
    }

    _updateLanguage() {
        this._menu.updateLabels();
        this._toggle.label.text = this._translate('Enable Paste&Go');
        this._settingsItem.label.text = this._translate('Settings');
        this._helpItem.label.text = this._translate('Help');
        this._updateStatusLabel();
    }

    _gesture() {
        if (!this._canAct() || this._menu.isOpen || Main.modalCount || Main.actionMode !== Shell.ActionMode.NORMAL)
            return;

        const [x, y] = global.get_pointer();
        let actor = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
        while (actor && !(actor instanceof Meta.WindowActor))
            actor = actor.get_parent();
        const target = actor?.meta_window;
        if (!target || target.is_override_redirect() || target.get_window_type() === Meta.WindowType.DESKTOP)
            return;

        this._keyboard.cancel();
        // The input service consumes the right press, so it never focuses the clicked window.
        if (global.display.get_focus_window() !== target)
            target.activate(global.display.get_current_time_roundtrip());
        if (global.display.get_focus_window() !== target)
            return;

        this._target = target;
        if (!this._menu.open(x, y)) {
            this._target = null;
            if (this._settings.get_boolean('debug-logging'))
                console.log('[PasteGo] Menu closed: pointer or keyboard grab unavailable');
        }
    }

    _paste(action) {
        const target = this._target;
        this._target = null;
        if (target)
            this._keyboard.start(target, action);
    }

    _openHelp() {
        this._indicator.menu.close();
        this._cancelInteraction();
        if (this._help)
            return;

        const dialog = createHelpDialog(this._translate, this.metadata['version-name'] ?? this.metadata.version);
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
        this._ipc.destroy();
        this._cancelInteraction();
        this._help?.close();
        this._indicator.destroy();
        this._menu.destroy();
        this._keyboard.destroy();
        this._ipc = this._indicator = this._menu = this._keyboard = this._settings = null;
        this._translate = this._settingsItem = this._helpItem = null;
    }
}
