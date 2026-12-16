import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {listDevices} from './ipc.js';

export default class PasteGoPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage({title: 'PasteGo', icon_name: 'edit-paste-symbolic'});
        const mouse = new Adw.PreferencesGroup({title: 'Mouse'});
        const paste = new Adw.PreferencesGroup({title: 'Paste & Enter'});
        const service = new Adw.PreferencesGroup({title: 'Input Service'});
        window.add(page);
        page.add(mouse);
        page.add(paste);
        page.add(service);

        this._switch(mouse, settings, 'enabled', 'Enable PasteGo',
            'Use the panel switch to enable capture for the current session.');
        this._number(mouse, settings, 'long-press-duration', 'Long press duration', 'Milliseconds', 150, 2000, 10);
        this._number(mouse, settings, 'movement-tolerance', 'Mouse movement tolerance',
            'Relative movement before pointer acceleration and display scaling', 1, 100, 1);
        this._mouseChooser(window, mouse, settings);
        this._number(paste, settings, 'paste-to-enter-delay', 'Paste-to-Enter delay', 'Milliseconds', 0, 3000, 10);
        this._switch(paste, settings, 'multiline-confirmation', 'Multiline confirmation',
            'Ask before pasting multiple lines with Enter. Control characters always require confirmation.');
        this._switch(service, settings, 'autostart', 'Autostart', 'Enable capture automatically at GNOME login.');
        this._switch(service, settings, 'debug-logging', 'Debug logging', 'Log capture and gesture diagnostics to the system journal.');
    }

    _switch(group, settings, key, title, subtitle) {
        const row = new Adw.SwitchRow({title, subtitle});
        group.add(row);
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    }

    _number(group, settings, key, title, subtitle, min, max, step) {
        const adjustment = new Gtk.Adjustment({lower: min, upper: max, step_increment: step, page_increment: step * 10});
        const row = new Adw.SpinRow({title, subtitle, adjustment, numeric: true});
        group.add(row);
        let updating = false;
        const sync = () => {
            updating = true;
            row.value = settings.get_uint(key);
            updating = false;
        };
        const signal = settings.connect(`changed::${key}`, sync);
        row.connect('notify::value', () => {
            if (!updating)
                settings.set_uint(key, Math.round(row.value));
        });
        group.get_root().connect('close-request', () => {
            settings.disconnect(signal);
            return false;
        });
        sync();
    }

    _mouseChooser(window, group, settings) {
        const row = new Adw.ComboRow({title: 'Physical mouse'});
        group.add(row);
        let choices = [];
        let updating = false;
        let lastDevices = null;
        let request = null;
        let closed = false;
        const sync = () => {
            const selected = settings.get_string('mouse-device');
            choices = [['', 'Automatic'], ...(lastDevices ?? [])];
            if (selected && !choices.some(([id]) => id === selected))
                choices.push([selected, 'Previously selected mouse']);
            updating = true;
            row.model = Gtk.StringList.new(choices.map(([, label]) => label));
            row.selected = choices.findIndex(([id]) => id === selected);
            row.subtitle = lastDevices === null ? 'Input Service is unavailable.' :
                lastDevices.length ? 'Select the USB or Bluetooth mouse to capture.' : 'Waiting for a USB or Bluetooth mouse.';
            updating = false;
        };
        const refresh = () => {
            if (!request) {
                request = new Gio.Cancellable();
                listDevices(request, devices => {
                    request = null;
                    if (!closed && JSON.stringify(devices) !== JSON.stringify(lastDevices)) {
                        lastDevices = devices;
                        sync();
                    }
                });
            }
            return GLib.SOURCE_CONTINUE;
        };
        row.connect('notify::selected', () => {
            if (!updating && choices[row.selected])
                settings.set_string('mouse-device', choices[row.selected][0]);
        });
        const signal = settings.connect('changed::mouse-device', sync);
        const timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, refresh);
        window.connect('close-request', () => {
            closed = true;
            request?.cancel();
            GLib.source_remove(timer);
            settings.disconnect(signal);
            return false;
        });
        sync();
        refresh();
    }
}
