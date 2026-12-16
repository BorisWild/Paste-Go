import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import {CheckBox} from 'resource:///org/gnome/shell/ui/checkBox.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';

const CLIPBOARD = Meta.SelectionType.SELECTION_CLIPBOARD;
const SIZE_LIMIT = 1024 * 1024;
const FOLLOW_UP_KEYS = {
    Enter: [Clutter.KEY_Return],
    'Ctrl+Enter': [Clutter.KEY_Control_L, Clutter.KEY_Return],
};
const OTHER_MODIFIERS = Clutter.ModifierType.SHIFT_MASK | Clutter.ModifierType.CONTROL_MASK |
    Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.MOD3_MASK | Clutter.ModifierType.MOD4_MASK |
    Clutter.ModifierType.MOD5_MASK | Clutter.ModifierType.SUPER_MASK | Clutter.ModifierType.META_MASK |
    Clutter.ModifierType.HYPER_MASK;

function readClipboard(selection, cancellable, callback) {
    const formats = selection.get_mimetypes(CLIPBOARD) ?? [];
    const format = ['text/plain;charset=utf-8', 'utf8_string', 'text/plain', 'string']
        .map(wanted => formats.find(available => available.toLowerCase() === wanted))
        .find(Boolean);
    if (!format) {
        callback(null);
        return;
    }
    const stream = Gio.MemoryOutputStream.new_resizable();
    selection.transfer_async(CLIPBOARD, format, SIZE_LIMIT, stream, cancellable, (source, result) => {
        let clipboard = null;
        try {
            if (source.transfer_finish(result) && stream.get_data_size() < SIZE_LIMIT) {
                stream.close(null);
                const bytes = stream.steal_as_bytes();
                const encoding = format.toLowerCase() === 'string' ? 'iso-8859-1' : 'utf-8';
                const data = bytes.get_data();
                const text = new TextDecoder(encoding, {fatal: true}).decode(data);
                if (text.length > 0) {
                    const multiline = /[\r\n\u0085\u2028\u2029]/u.test(text);
                    const hasBom = encoding === 'utf-8' && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf;
                    const controls = hasBom || /[\p{Cc}\p{Cf}]/u.test(text.replace(/[\r\n\u0085]/gu, ''));
                    clipboard = {multiline, controls, hash: GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, bytes)};
                }
            }
        } catch {
            // Clipboard owners may disappear, return malformed text or time out.
        }
        callback(clipboard);
    });
}

export class Keyboard {
    constructor(settings, canAct, translate) {
        this._settings = settings;
        this._canAct = canAct;
        this._translate = translate;
        this._selection = global.display.get_selection();
        this._device = Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    }

    start(window, {terminal = false, afterPaste = null}) {
        this.cancel();
        if (!window?.get_compositor_private() || !this._canAct()) {
            this._debug('Paste skipped: target window or input service unavailable');
            return;
        }
        const shortcut = terminal ? 'Ctrl+Shift+V' : 'Ctrl+V';
        this._debug(`Paste requested: ${shortcut}${afterPaste ? `, then ${afterPaste}` : ''}`);
        const action = {window, terminal, shortcut, afterPaste, cancellable: new Gio.Cancellable()};
        this._action = action;
        action.closed = window.connect('unmanaged', () => this.cancel('target window closed'));
        action.focus = global.display.connect('notify::focus-window', () => {
            const focused = global.display.get_focus_window();
            if (focused !== window && (focused || action.pasted))
                this.cancel('target window lost focus');
        });
        action.selection = this._selection.connect('owner-changed', (_selection, type) => {
            if (type === CLIPBOARD)
                this.cancel('clipboard owner changed');
        });
        this._later(action, 2500, () => this._unavailable('clipboard read timed out'));
        this._read(action, clipboard => {
            action.risky = Boolean(afterPaste) && (clipboard.multiline || clipboard.controls);
            if (action.risky && (clipboard.controls || this._settings.get_boolean('multiline-confirmation')))
                this._confirm(action, clipboard);
            else
                this._restoreFocus(action);
        });
    }

    _read(action, callback) {
        readClipboard(this._selection, action.cancellable, clipboard => {
            if (this._action !== action)
                return;
            this._clearTimer(action);
            if (!clipboard) {
                this._unavailable('clipboard has no readable text under the size limit');
                return;
            }
            this._debug('Clipboard text validated');
            callback(clipboard);
        });
    }

    _unavailable(reason) {
        this.cancel(reason);
        Main.notify('PasteGo', this._translate('The clipboard has no readable text within the 1 MiB limit.'));
    }

    _confirm(action, {hash, controls}) {
        if (!this._canAct() || Main.modalCount > 0) {
            this.cancel('clipboard confirmation unavailable');
            return;
        }
        const dialog = new ModalDialog.ModalDialog({shouldFadeOut: false});
        action.dialog = dialog;
        const reason = controls
            ? 'The clipboard contains control characters.'
            : 'The clipboard contains multiple lines.';
        this._debug('Waiting for clipboard confirmation');
        dialog.contentLayout.add_child(new Dialog.MessageDialogContent({
            title: this._translate('Review clipboard text'),
            description: this._translate(reason) + ' ' + this._translate(
                'After pasting, check the text and any prompts in the original window before sending %s.', action.afterPaste),
        }));
        const dontAskAgain = controls ? null : new CheckBox(this._translate("Don't ask again"));
        if (dontAskAgain) {
            dontAskAgain.x_align = Clutter.ActorAlign.START;
            dialog.contentLayout.add_child(dontAskAgain);
        }
        dialog.setButtons([
            {label: this._translate('Cancel'), key: Clutter.KEY_Escape, action: () => this.cancel(), default: true},
            {label: this._translate('Paste'), action: () => {
                const skipMultilineConfirmation = dontAskAgain?.checked;
                action.dialog = null;
                dialog.close();
                this._later(action, 2500, () => this._unavailable('clipboard read timed out'));
                this._read(action, clipboard => {
                    if (clipboard.hash !== hash) {
                        this.cancel('clipboard text changed during confirmation');
                        return;
                    }
                    if (skipMultilineConfirmation)
                        this._settings.set_boolean('multiline-confirmation', false);
                    this._restoreFocus(action);
                });
            }},
        ]);
        if (!dialog.open()) {
            action.dialog = null;
            dialog.destroy();
            this.cancel('clipboard confirmation could not open');
        }
    }

    _restoreFocus(action) {
        const current = global.display.get_focus_window();
        if (!this._canAct() || Main.modalCount > 0 || (current && current !== action.window)) {
            this.cancel('target window cannot receive focus');
            return;
        }
        if (current !== action.window)
            action.window.activate(global.display.get_current_time_roundtrip());
        const deadline = GLib.get_monotonic_time() + 250_000;
        const verify = () => {
            if (this._focused(action))
                this._paste(action);
            else if (this._canAct() && Main.modalCount === 0 && GLib.get_monotonic_time() < deadline)
                this._later(action, 15, verify);
            else
                this.cancel('target window did not regain keyboard focus');
        };
        this._later(action, 0, verify);
    }

    _focused(action) {
        const keyFocus = global.stage.get_key_focus();
        return this._action === action && this._canAct() && Main.modalCount === 0 &&
            (!keyFocus || keyFocus === global.stage) &&
            global.display.get_focus_window() === action.window &&
            Boolean(action.window.get_compositor_private());
    }

    _paste(action) {
        const keys = [Clutter.KEY_Control_L];
        if (action.terminal)
            keys.push(Clutter.KEY_Shift_L);
        keys.push(Clutter.KEY_v);
        action.pasted = true;
        if (!this._send(keys, action.shortcut) || !action.afterPaste) {
            this.cancel();
            return;
        }
        this._later(action, this._settings.get_uint('paste-to-enter-delay'), () => {
            if (!this._focused(action))
                this.cancel('target window lost focus before the follow-up key');
            else if (action.risky)
                this._reviewAfterPaste(action);
            else
                this._sendFollowUp(action);
        });
    }

    _reviewAfterPaste(action) {
        // Give the user a chance to check paste prompts in the same window,
        // such as VS Code's terminal paste warning, before sending the shortcut.
        const review = new St.BoxLayout({
            style_class: 'notification-banner pastego-review',
        });
        review.add_child(new St.Label({
            text: this._translate('Review the paste in the original window.'),
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const send = new St.Button({label: this._translate('Send %s', action.afterPaste), style_class: 'button'});
        const cancel = new St.Button({label: this._translate('Cancel'), style_class: 'button'});
        review.add_child(send);
        review.add_child(cancel);
        send.connect('clicked', () => {
            action.review.destroy();
            action.review = null;
            this._later(action, 0, () => this._sendFollowUp(action));
        });
        cancel.connect('clicked', () => this.cancel());
        const area = Main.layoutManager.getWorkAreaForMonitor(action.window.get_monitor());
        Main.layoutManager.addTopChrome(review);
        const [, width] = review.get_preferred_width(-1);
        review.set_position(Math.max(area.x, area.x + area.width - width - 12), area.y + 12);
        action.review = review;
        this._later(action, 15_000, () => this.cancel());
    }

    _sendFollowUp(action) {
        if (!this._focused(action)) {
            this.cancel('target window lost focus before the follow-up key');
            return;
        }
        this._send(FOLLOW_UP_KEYS[action.afterPaste], action.afterPaste);
        this.cancel();
    }

    _send(keyvals, shortcut) {
        const modifiers = global.get_pointer()[2] & OTHER_MODIFIERS;
        if (modifiers) {
            this._debug(`Shortcut ${shortcut} skipped: modifiers held (0x${modifiers.toString(16)})`);
            return false;
        }
        const pressed = [];
        try {
            for (const key of keyvals) {
                this._device.notify_keyval(GLib.get_monotonic_time(), key, Clutter.KeyState.PRESSED);
                pressed.push(key);
            }
        } finally {
            for (const key of pressed.reverse())
                this._device.notify_keyval(GLib.get_monotonic_time(), key, Clutter.KeyState.RELEASED);
        }
        this._debug(`Shortcut ${shortcut} sent to the virtual keyboard`);
        return true;
    }

    _later(action, milliseconds, callback) {
        this._clearTimer(action);
        action.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
            action.timer = 0;
            if (this._action === action)
                callback();
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearTimer(action) {
        if (action.timer) {
            GLib.source_remove(action.timer);
            action.timer = 0;
        }
    }

    _debug(message) {
        if (this._settings.get_boolean('debug-logging'))
            console.log(`[PasteGo] ${message}`);
    }

    cancel(reason) {
        const action = this._action;
        if (!action)
            return;
        if (reason)
            this._debug(`Paste cancelled: ${reason}`);
        this._action = null;
        this._clearTimer(action);
        action.cancellable.cancel();
        action.window.disconnect(action.closed);
        global.display.disconnect(action.focus);
        this._selection.disconnect(action.selection);
        action.dialog?.close();
        action.review?.destroy();
    }

    destroy() {
        this.cancel();
        this._device = this._selection = this._settings = null;
    }
}
