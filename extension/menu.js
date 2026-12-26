import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {addMenuAnchor, hasMenuGrab, NO_ANIMATION} from './compat.js';

export class PasteMenu {
    constructor(translate, onAction) {
        this._translate = translate;
        this._items = new Map();
        this._anchor = new St.Widget({width: 1, height: 1, reactive: false});
        addMenuAnchor(this._anchor);
        this._menu = new PopupMenu.PopupMenu(this._anchor, 0.12, St.Side.TOP);
        this._menu.actor.add_style_class_name('pastego-menu');
        this._menu.actor.hide();
        Main.layoutManager.addTopChrome(this._menu.actor);
        this._manager = new PopupMenu.PopupMenuManager(this._anchor);
        this._manager.addMenu(this._menu);

        this._addItem('Copy', 'edit-copy-symbolic', null, () => onAction({copy: true}));
        this._addItem('Paste', 'edit-paste-symbolic', null, () => onAction({}));
        this._addItem('Paste & Enter', 'input-keyboard-symbolic', '↵', () => onAction({afterPaste: 'Enter'}));
        this._menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._addItem('Chat Paste', 'chat-message-new-symbolic', '↵', () => onAction({afterPaste: 'Ctrl+Enter'}));
        this._menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._addItem('Sudo paste', 'dialog-password-symbolic', '↵', () => onAction({sudo: true, afterPaste: 'Enter'}));
        this._addItem('Terminal Paste', 'utilities-terminal-symbolic', '↵',
            () => onAction({terminal: true, afterPaste: 'Enter'}));
        this.setPasswordAvailable(false);
        this._menu.actor.connect('captured-event', (_actor, event) => {
            const type = event.type();
            if ((type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.BUTTON_RELEASE) &&
                event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_STOP;
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _addItem(label, iconName, shortcut, action) {
        const item = new PopupMenu.PopupMenuItem(this._translate(label));
        this._items.set(label, item);
        item.insert_child_below(new St.Icon({icon_name: iconName, style_class: 'popup-menu-icon'}), item.label);
        item.label.x_expand = true;
        if (shortcut)
            item.add_child(new St.Label({text: shortcut, style_class: 'pastego-return'}));
        item.connect('activate', () => {
            this.close();
            action();
        });
        this._menu.addMenuItem(item);
    }

    setPasswordAvailable(available) {
        this._items.get('Sudo paste').visible = available;
    }

    updateLabels() {
        for (const [label, item] of this._items)
            item.label.text = this._translate(label);
    }

    open(x, y) {
        this._anchor.set_position(x, y);
        this._menu.open(NO_ANIMATION);
        if (hasMenuGrab(this._manager, this._menu))
            return true;
        this.close();
        return false;
    }

    get isOpen() {
        return this._menu.isOpen;
    }

    close() {
        this._menu.close(NO_ANIMATION);
    }

    destroy() {
        this.close();
        this._manager.removeMenu(this._menu);
        this._menu.destroy();
        this._anchor.destroy();
    }
}
