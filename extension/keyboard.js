import {readPassword} from './keyring.js';
import {passwordKeys} from './passwordKeys.js';
import {createVirtualKeyboard, isX11} from './compat.js';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {getInputSourceManager} from 'resource:///org/gnome/shell/ui/status/keyboard.js';

const PRIMARY = Meta.SelectionType.SELECTION_PRIMARY;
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

function readSelectionText(selection, type, formats, cancellable, callback) {
    const format = ['text/plain;charset=utf-8', 'utf8_string', 'text/plain', 'string']
        .map(wanted => formats.find(available => available.toLowerCase() === wanted))
        .find(Boolean);
    if (!format) {
        callback(null);
        return;
    }
    const stream = Gio.MemoryOutputStream.new_resizable();
    selection.transfer_async(type, format, SIZE_LIMIT, stream, cancellable, (source, result) => {
        let text = null;
        try {
            if (source.transfer_finish(result) && stream.get_data_size() < SIZE_LIMIT) {
                stream.close(null);
                const bytes = stream.steal_as_bytes();
                const encoding = format.toLowerCase() === 'string' ? 'iso-8859-1' : 'utf-8';
                const data = bytes.get_data();
                if (data.length && !data.includes(0)) {
                    if (typeof TextDecoder === 'undefined' || encoding !== 'utf-8') {
                        const [converted, consumed] = GLib.convert(data, 'UTF-8', encoding);
                        if (consumed === data.length && converted.length < SIZE_LIMIT)
                            text = imports.byteArray.toString(converted);
                    } else {
                        text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(data);
                    }
                }
            }
        } catch {
            // Clipboard owners may disappear, return malformed text or time out.
        }
        callback(text);
    });
}

export class Keyboard {
    constructor(settings, canAct, translate) {
        this._settings = settings;
        this._canAct = canAct;
        this._translate = translate;
        this._selection = global.display.get_selection();
        this._device = createVirtualKeyboard();
    }

    start(window, {sudo = false, copy = false, terminal = false, afterPaste = null}) {
        this.cancel();
        if (!window || !window.get_compositor_private() || !this._canAct()) {
            this._debug('Action skipped: target window or input service unavailable');
            return;
        }
        const action = {window, sudo, terminal, afterPaste, cancellable: new Gio.Cancellable()};
        this._action = action;
        action.closed = window.connect('unmanaged', () => this.cancel('target window closed'));
        action.focus = global.display.connect('notify::focus-window', () => {
            const focused = global.display.get_focus_window();
            if (focused !== window && (focused || action.pasted || action.reading))
                this.cancel('target window lost focus');
        });
        if (sudo) {
            this._later(action, 0, () => this._restoreFocus(action));
            return;
        }
        action.selection = this._selection.connect('owner-changed', (_selection, type) => {
            if (type === CLIPBOARD || (copy && type === PRIMARY))
                this.cancel('selection owner changed');
        });

        if (copy) {
            this._copyPrimary(action);
            return;
        }

        action.shortcut = terminal ? 'Ctrl+Shift+V' : 'Ctrl+V';
        this._debug(`Paste requested: ${action.shortcut}${afterPaste ? `, then ${afterPaste}` : ''}`);
        const formats = this._selection.get_mimetypes(CLIPBOARD) || [];
        if (formats.some(format => format.toLowerCase().startsWith('image/'))) {
            if (terminal || afterPaste === 'Enter') {
                this.cancel('image clipboard requires Paste or Chat Paste');
                Main.notify('PasteGo', this._translate('To paste an image, choose Paste or Chat Paste.'));
                return;
            }
            this._debug('Clipboard image format available');
            this._restoreFocus(action);
            return;
        }

        this._later(action, 2500, () => this._unavailable('clipboard read timed out'));
        readSelectionText(this._selection, CLIPBOARD, formats, action.cancellable, readable => {
            if (this._action !== action)
                return;
            this._clearTimer(action);
            if (!readable) {
                this._unavailable('clipboard has no readable text under the size limit');
                return;
            }
            this._debug('Clipboard text validated');
            this._restoreFocus(action);
        });
    }

    _copyPrimary(action) {
        const failed = () => {
            this.cancel();
            Main.notify('PasteGo', this._translate('No selected text available.'));
        };
        this._later(action, 2500, failed);
        try {
            const formats = this._selection.get_mimetypes(PRIMARY) || [];
            readSelectionText(this._selection, PRIMARY, formats, action.cancellable, text => {
                if (this._action !== action)
                    return;
                if (!text) {
                    failed();
                    return;
                }
                // Disconnect owner-changed before replacing CLIPBOARD ourselves.
                this.cancel();
                if (!this._canAct() || !action.window.get_compositor_private())
                    return;
                try {
                    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
                } catch {
                    Main.notify('PasteGo', this._translate('Could not update the clipboard.'));
                }
            });
        } catch {
            failed();
        }
    }

    _unavailable(reason) {
        this.cancel(reason);
        Main.notify('PasteGo', this._translate('The clipboard has no readable text within the 1 MiB limit.'));
    }

    _restoreFocus(action) {
        const current = global.display.get_focus_window();
        if (!this._canAct() || Main.modalCount > 0 || (current && current !== action.window)) {
            this.cancel('target window cannot receive focus');
            return;
        }
        if (!action.sudo && current !== action.window)
            action.window.activate(global.display.get_current_time_roundtrip());
        const deadline = GLib.get_monotonic_time() + 250000;
        const verify = () => {
            if (this._focused(action)) {
                if (action.sudo)
                    this._typePassword(action);
                else
                    this._paste(action);
            } else if (this._canAct() && Main.modalCount === 0 && GLib.get_monotonic_time() < deadline)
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

    _passwordReady(action) {
        const source = getInputSourceManager().currentSource;
        return this._focused(action) && source && source.type === 'xkb' &&
            source.id === action.layout &&
            !(global.get_pointer()[2] & (OTHER_MODIFIERS | Clutter.ModifierType.LOCK_MASK));
    }

    async _typePassword(action) {
        action.reading = true;
        action.layout = (getInputSourceManager().currentSource || {}).id;
        const fail = message => {
            if (this._action !== action)
                return;
            this.cancel();
            Main.notify('PasteGo', this._translate(message));
        };
        const unavailable = 'Could not access GNOME Keyring';
        this._later(action, 2500, () => fail(unavailable));
        try {
            const text = await readPassword(action.cancellable);
            if (this._action !== action)
                return;
            if (!text) {
                fail(unavailable);
                return;
            }
            const sequence = passwordKeys(text, action.layout);
            if (!sequence || !this._passwordReady(action)) {
                fail('Check the keyboard layout, Caps Lock and modifier keys.');
                return;
            }
            this._typeNext(action, sequence, 0);
        } catch {
            fail(unavailable);
        }
    }

    _typeNext(action, sequence, index) {
        if (!this._passwordReady(action)) {
            this.cancel();
            return;
        }
        // Physical key codes never go through the shortcut logger.
        try {
            this._press(sequence[index], 'notify_key');
        } catch {
            this.cancel();
            return;
        }
        if (index + 1 < sequence.length) {
            this._later(action, 12, () => this._typeNext(action, sequence, index + 1));
        } else {
            this._later(action, this._settings.get_uint('paste-to-enter-delay'), () => {
                if (this._passwordReady(action))
                    this._sendFollowUp(action);
                else
                    this.cancel();
            });
        }
    }

    _paste(action) {
        const keys = [Clutter.KEY_Control_L];
        if (action.terminal)
            keys.push(Clutter.KEY_Shift_L);
        // X11 resolves virtual key symbols in the active layout. On standard Russian,
        // the key at V is Cyrillic М, the same physical key used for paste.
        const russianX11 = isX11() &&
            (getInputSourceManager().currentSource || {}).id === 'ru';
        keys.push(russianX11 ? Clutter.KEY_Cyrillic_em : Clutter.KEY_v);
        action.pasted = true;
        if (!this._send(keys, action.shortcut) || !action.afterPaste) {
            this.cancel();
            return;
        }
        this._later(action, this._settings.get_uint('paste-to-enter-delay'), () => this._sendFollowUp(action));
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
        this._press(keyvals, 'notify_keyval');
        this._debug(`Shortcut ${shortcut} sent to the virtual keyboard`);
        return true;
    }

    _press(keyvals, method) {
        const pressed = [];
        try {
            for (const key of keyvals) {
                this._device[method](GLib.get_monotonic_time(), key, Clutter.KeyState.PRESSED);
                pressed.push(key);
            }
        } finally {
            for (const key of pressed.reverse())
                this._device[method](GLib.get_monotonic_time(), key, Clutter.KeyState.RELEASED);
        }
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
            log(`[PasteGo] ${message}`);
    }

    cancel(reason) {
        const action = this._action;
        if (!action)
            return;
        if (reason)
            this._debug(`Action cancelled: ${reason}`);
        this._action = null;
        this._clearTimer(action);
        action.cancellable.cancel();
        action.window.disconnect(action.closed);
        global.display.disconnect(action.focus);
        if (action.selection)
            this._selection.disconnect(action.selection);
    }

    destroy() {
        this.cancel();
        this._device = this._selection = this._settings = null;
    }
}
