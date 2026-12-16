import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {InputService} from './ipc.js';
import {Keyboard} from './keyboard.js';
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
        this._armed = this._settings.get_boolean('autostart');
        this._state = 'disabled';
        this._keyboard = new Keyboard(this._settings, () => this._canAct());
        this._menu = new PasteMenu((terminal, enter) => this._paste(terminal, enter), () => {
            this._keyboard.cancel();
            this.openPreferences();
        });
        this._indicator = new PanelMenu.Button(0.5, 'PasteGo');
        this._indicator.add_child(new St.Icon({
            icon_name: 'edit-paste-symbolic', style_class: 'system-status-icon',
        }));
        this._toggle = new PopupMenu.PopupSwitchMenuItem('Enable PasteGo', false);
        this._toggle.connect('toggled', (_item, enabled) => {
            this._armed = enabled;
            this._settings.set_boolean('enabled', enabled);
            this._syncCapture();
        });
        this._indicator.menu.addMenuItem(this._toggle);
        this._status = new PopupMenu.PopupMenuItem('', {reactive: false, can_focus: false});
        this._indicator.menu.addMenuItem(this._status);
        this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._indicator.menu.addAction('Settings', () => this.openPreferences());
        Main.panel.addToStatusArea(this.uuid, this._indicator);
        this._ipc = new InputService((state, mouse) => this._showStatus(state, mouse), () => this._gesture());
        this._settings.connectObject('changed', (_settings, key) => {
            if (key === 'enabled')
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
        if (state !== 'active')
            this._cancelInteraction();
        this._status.label.text = 'Input Service · ' + (STATUS[state] ?? STATUS.unavailable) +
            (state === 'active' && mouse ? ` (${mouse})` : '');
    }

    _gesture() {
        if (!this._canAct() || this._menu.isOpen || Main.modalCount || Main.actionMode !== Shell.ActionMode.NORMAL)
            return;
        const target = global.display.get_focus_window();
        if (!target)
            return;
        this._keyboard.cancel();
        this._target = target;
        const [x, y] = global.get_pointer();
        this._menu.open(x, y);
    }

    _paste(terminal, enter) {
        const target = this._target;
        this._target = null;
        if (target)
            this._keyboard.start(target, terminal, enter);
    }

    _cancelInteraction() {
        this._target = null;
        this._menu.close();
        this._keyboard.cancel();
    }

    disable() {
        this._ipc.destroy();
        this._cancelInteraction();
        this._indicator.destroy();
        this._menu.destroy();
        this._keyboard.destroy();
        this._ipc = this._indicator = this._menu = this._keyboard = this._settings = null;
    }
}
