import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {deletePassword, hasPassword, savePassword} from './keyring.js';

export function passwordControls(settings, translate) {
    const request = new Gio.Cancellable();
    const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6, hexpand: true});
    const buttons = new Gtk.Box({spacing: 6});
    const entry = new Gtk.Entry({visibility: false, input_purpose: Gtk.InputPurpose.PASSWORD,
        secondary_icon_name: 'view-reveal-symbolic', hexpand: true});
    const status = new Gtk.Label({xalign: 0, hexpand: true, wrap: true});
    const save = new Gtk.Button();
    const remove = new Gtk.Button();
    function append(parent, child) {
        if (parent.append)
            parent.append(child);
        else
            parent.add(child);
    }
    append(box, entry);
    append(box, buttons);
    append(buttons, status);
    append(buttons, remove);
    append(buttons, save);

    let busy = false;
    let stored = false;
    let message = '';
    function sync() {
        entry.placeholder_text = translate('sudo password');
        entry.secondary_icon_tooltip_text = translate(entry.visibility ? 'Hide password' : 'Show password');
        status.label = translate(message);
        save.label = translate('Save');
        remove.label = translate('Delete');
        save.sensitive = !busy && entry.text_length > 0;
        remove.sensitive = !busy && stored;
        entry.sensitive = !busy;
    }
    function reveal(visible) {
        entry.visibility = visible;
        entry.secondary_icon_name = visible ? 'view-conceal-symbolic' : 'view-reveal-symbolic';
        sync();
    }
    async function update(operation) {
        if (busy)
            return;
        busy = true;
        reveal(false);
        try {
            if (operation === 'save')
                await savePassword(entry.text, request);
            if (operation === 'delete')
                await deletePassword(request);
            if (request.is_cancelled())
                return;
            if (operation)
                entry.text = '';
            stored = await hasPassword(request);
            message = stored ? 'Password saved' : 'No password saved';
        } catch {
            message = 'Could not access GNOME Keyring';
        } finally {
            busy = false;
            if (!request.is_cancelled())
                sync();
        }
    }
    entry.connect('icon-press', () => reveal(!entry.visibility));
    entry.connect('changed', sync);
    save.connect('clicked', () => update('save'));
    remove.connect('clicked', () => update('delete'));
    const signal = settings.connect('changed::interface-language', sync);
    update();
    return {box, stop() {
        request.cancel();
        settings.disconnect(signal);
        entry.text = '';
    }};
}
