import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {PopupAnimation} from 'resource:///org/gnome/shell/ui/boxpointer.js';

export class PasteMenu {
    constructor(onAction, openSettings) {
        this._anchor = new St.Widget({width: 1, height: 1, reactive: false});
        Main.layoutManager.addTopChrome(this._anchor, {affectsInputRegion: false});
        this._menu = new PopupMenu.PopupMenu(this._anchor, 0.12, St.Side.TOP);
        this._menu.actor.add_style_class_name('pastego-menu');
        this._menu.actor.hide();
        Main.layoutManager.addTopChrome(this._menu.actor);
        this._manager = new PopupMenu.PopupMenuManager(this._anchor);
        this._manager.addMenu(this._menu);

        this._addItem('Paste', 'edit-paste-symbolic', false, () => onAction(false, false));
        this._addItem('Paste & Enter', 'edit-paste-symbolic', true, () => onAction(false, true));
        this._menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._addItem('Terminal Paste', 'utilities-terminal-symbolic', false, () => onAction(true, false));
        this._addItem('Terminal Paste & Enter', 'utilities-terminal-symbolic', true, () => onAction(true, true));
        this._menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._addItem('Settings', 'emblem-system-symbolic', false, openSettings);
        this._menu.actor.connect('captured-event', (_actor, event) => {
            const type = event.type();
            if ((type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.BUTTON_RELEASE) &&
                event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_STOP;
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _addItem(label, iconName, enter, action) {
        const item = new PopupMenu.PopupMenuItem(label);
        item.insert_child_below(new St.Icon({icon_name: iconName, style_class: 'popup-menu-icon'}), item.label);
        item.label.x_expand = true;
        if (enter)
            item.add_child(new St.Label({text: '↵', style_class: 'pastego-return'}));
        item.connect('activate', () => {
            this.close();
            action();
        });
        this._menu.addMenuItem(item);
    }

    open(x, y) {
        this._anchor.set_position(x, y);
        this._menu.open(PopupAnimation.NONE);
    }

    get isOpen() {
        return this._menu.isOpen;
    }

    close() {
        this._menu.close(PopupAnimation.NONE);
    }

    destroy() {
        this.close();
        this._manager.removeMenu(this._menu);
        this._menu.destroy();
        this._anchor.destroy();
    }
}
