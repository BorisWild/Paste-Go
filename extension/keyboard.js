import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';

const CLIPBOARD = Meta.SelectionType.SELECTION_CLIPBOARD;
const SIZE_LIMIT = 1024 * 1024;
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
    constructor(settings, canAct) {
        this._settings = settings;
        this._canAct = canAct;
        this._selection = global.display.get_selection();
        this._device = Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    }

    start(window, terminal, enter) {
        this.cancel();
        if (!window?.get_compositor_private() || !this._canAct())
            return;
        const action = {window, terminal, enter, cancellable: new Gio.Cancellable()};
        this._action = action;
        action.closed = window.connect('unmanaged', () => this.cancel());
        action.focus = global.display.connect('notify::focus-window', () => {
            const focused = global.display.get_focus_window();
            if (focused !== window && (focused || action.pasted))
                this.cancel();
        });
        action.selection = this._selection.connect('owner-changed', (_selection, type) => {
            if (type === CLIPBOARD)
                this.cancel();
        });
        this._later(action, 2500, () => this._unavailable());
        this._read(action, clipboard => {
            action.risky = enter && (clipboard.multiline || clipboard.controls);
            if (action.risky && (clipboard.controls || this._settings.get_boolean('multiline-confirmation')))
                this._confirm(action, clipboard.hash);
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
                this._unavailable();
                return;
            }
            callback(clipboard);
        });
    }

    _unavailable() {
        this.cancel();
        Main.notify('PasteGo', 'The clipboard has no readable text within the 1 MiB limit.');
    }

    _confirm(action, hash) {
        if (!this._canAct() || Main.modalCount > 0) {
            this.cancel();
            return;
        }
        const dialog = new ModalDialog.ModalDialog({shouldFadeOut: false});
        action.dialog = dialog;
        dialog.contentLayout.add_child(new Dialog.MessageDialogContent({
            title: 'Review clipboard text',
            description: 'The clipboard contains multiple lines or control characters. ' +
                'After pasting, check the text and any prompts in the original window before sending Enter.',
        }));
        dialog.setButtons([
            {label: 'Cancel', key: Clutter.KEY_Escape, action: () => this.cancel(), default: true},
            {label: 'Paste', action: () => {
                action.dialog = null;
                dialog.close();
                this._later(action, 2500, () => this._unavailable());
                this._read(action, clipboard => {
                    if (clipboard.hash === hash)
                        this._restoreFocus(action);
                    else
                        this.cancel();
                });
            }},
        ]);
        if (!dialog.open()) {
            action.dialog = null;
            dialog.destroy();
            this.cancel();
        }
    }

    _restoreFocus(action) {
        const current = global.display.get_focus_window();
        if (!this._canAct() || Main.modalCount > 0 || (current && current !== action.window)) {
            this.cancel();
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
                this.cancel();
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
        if (!this._send(keys) || !action.enter) {
            this.cancel();
            return;
        }
        this._later(action, this._settings.get_uint('paste-to-enter-delay'), () => {
            if (!this._focused(action))
                this.cancel();
            else if (action.risky)
                this._reviewAfterPaste(action);
            else
                this._enter(action);
        });
    }

    _reviewAfterPaste(action) {
        // Application prompts can live inside the same Meta.Window, for example
        // VS Code's terminal paste warning. An automatic Return could accept one.
        const review = new St.BoxLayout({
            style_class: 'notification-banner pastego-review',
        });
        review.add_child(new St.Label({
            text: 'Review the paste in the original window.',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const send = new St.Button({label: 'Send Enter', style_class: 'button'});
        const cancel = new St.Button({label: 'Cancel', style_class: 'button'});
        review.add_child(send);
        review.add_child(cancel);
        send.connect('clicked', () => {
            action.review.destroy();
            action.review = null;
            this._later(action, 0, () => this._enter(action));
        });
        cancel.connect('clicked', () => this.cancel());
        const area = Main.layoutManager.getWorkAreaForMonitor(action.window.get_monitor());
        Main.layoutManager.addTopChrome(review);
        const [, width] = review.get_preferred_width(-1);
        review.set_position(Math.max(area.x, area.x + area.width - width - 12), area.y + 12);
        action.review = review;
        this._later(action, 15_000, () => this.cancel());
    }

    _enter(action) {
        if (this._focused(action))
            this._send([Clutter.KEY_Return]);
        this.cancel();
    }

    _send(keyvals) {
        if (global.get_pointer()[2] & OTHER_MODIFIERS)
            return false;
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

    cancel() {
        const action = this._action;
        if (!action)
            return;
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
