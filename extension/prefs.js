import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {listDevices} from './ipc.js';
import {watchStatus} from './status.js';
import {passwordControls} from './passwordPrefs.js';
import {createTranslator, INTERFACE_LANGUAGES} from './localization.js';

export default class PasteGoPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const translate = createTranslator(settings);
        const labels = [];
        const localize = (widget, title, subtitle) => {
            labels.push({widget, title, subtitle});
            return widget;
        };
        const page = new Adw.PreferencesPage({title: 'PasteGo', icon_name: 'edit-paste-symbolic'});
        const language = new Adw.PreferencesGroup();
        const pad = localize(new Adw.PreferencesGroup(), 'Touchpad');
        const mouse = localize(new Adw.PreferencesGroup(), 'Mouse');
        const paste = localize(new Adw.PreferencesGroup(), 'After Paste');
        const service = localize(new Adw.PreferencesGroup(), 'Input Service');
        window.add(page);
        page.add(language);
        page.add(mouse);
        page.add(pad);
        page.add(paste);
        const sudo = new Adw.PreferencesGroup({title: 'sudo'});
        page.add(sudo);
        const password = passwordControls(settings, translate);
        sudo.add(password.box);
        page.add(service);

        const languageRow = localize(new Adw.ComboRow({
            model: Gtk.StringList.new(INTERFACE_LANGUAGES.map(([, label]) => label)),
        }), 'Interface language');
        language.add(languageRow);
        languageRow.connect('notify::selected', () => {
            const choice = INTERFACE_LANGUAGES[languageRow.selected]?.[0];
            if (choice && choice !== settings.get_string('interface-language'))
                settings.set_string('interface-language', choice);
        });

        localize(this._switch(language, settings, 'enabled'), 'Enable extension',
            'Use the panel switch to turn on the extension for this session.');
        localize(this._number(language, settings, 'long-press-duration', 150, 2000, 10), 'Long press duration', 'Milliseconds');
        localize(this._number(mouse, settings, 'movement-tolerance', 1, 100, 1), 'Mouse movement tolerance', 'Determines how far the mouse can move during a right-click hold.');
        localize(this._mouseChooser(window, mouse, settings, translate), 'Physical mouse');
        localize(this._switch(pad, settings, 'touchpad-corner'), 'Hold the bottom-right corner');
        localize(this._switch(pad, settings, 'touchpad-two-fingers'), 'Hold two fingers still',
            'Uses the long press duration with a minimum of 300 ms.');
        // Libadwaita 1.0 lacks PreferencesRow.use-markup.
        const plain = 'use_markup' in Adw.PreferencesRow.prototype;
        const rowOptions = plain ? {use_markup: false} : {};
        const padRow = localize(new Adw.ActionRow(rowOptions), 'Touchpad status');
        pad.add(padRow);
        localize(this._number(paste, settings, 'paste-to-enter-delay', 0, 3000, 10), 'Delay after paste', 'Milliseconds');
        const statusRow = localize(new Adw.ActionRow(rowOptions), 'Input device');
        service.add(statusRow);
        const stopStatus = watchStatus(settings, translate, (mouseText, padText) => {
            statusRow.subtitle = plain ? mouseText : GLib.markup_escape_text(mouseText, -1);
            padRow.subtitle = plain ? padText : GLib.markup_escape_text(padText, -1);
        });
        window.connect('close-request', () => {
            stopStatus();
            password.stop();
            return false;
        });
        localize(this._switch(service, settings, 'autostart'), 'Autostart',
            'Enable extension automatically at GNOME login.');
        localize(this._switch(service, settings, 'debug-logging'), 'Debug logging',
            'Log mouse gestures and paste diagnostics to the journal.');

        const syncLanguage = () => {
            const selected = settings.get_string('interface-language');
            languageRow.selected = INTERFACE_LANGUAGES.findIndex(([code]) => code === selected);
            for (const {widget, title, subtitle} of labels) {
                widget.title = translate(title);
                if (subtitle)
                    widget.subtitle = translate(subtitle);
            }
        };
        const signal = settings.connect('changed::interface-language', syncLanguage);
        window.connect('close-request', () => {
            settings.disconnect(signal);
            return false;
        });
        syncLanguage();
    }

    _switch(group, settings, key) {
        const row = typeof Adw.SwitchRow === 'function' ? new Adw.SwitchRow() : new Adw.ActionRow();
        const control = typeof Adw.SwitchRow === 'function' ? row : new Gtk.Switch({valign: Gtk.Align.CENTER});
        if (row !== control) {
            row.add_suffix(control);
            row.activatable_widget = control;
        }
        group.add(row);
        settings.bind(key, control, 'active', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _number(group, settings, key, min, max, step) {
        const adjustment = new Gtk.Adjustment({lower: min, upper: max, step_increment: step, page_increment: step * 10});
        const modern = typeof Adw.SpinRow === 'function';
        const control = modern ? new Adw.SpinRow({adjustment, numeric: true})
            : new Gtk.SpinButton({adjustment, numeric: true, valign: Gtk.Align.CENTER});
        const row = modern ? control : new Adw.ActionRow();
        if (!modern)
            row.add_suffix(control);
        group.add(row);
        let updating = false;
        const sync = () => {
            updating = true;
            control.value = settings.get_uint(key);
            updating = false;
        };
        const signal = settings.connect(`changed::${key}`, sync);
        control.connect('notify::value', () => {
            if (!updating)
                settings.set_uint(key, Math.round(control.value));
        });
        group.get_root().connect('close-request', () => {
            settings.disconnect(signal);
            return false;
        });
        sync();
        return row;
    }

    _mouseChooser(window, group, settings, translate) {
        const row = new Adw.ComboRow();
        group.add(row);
        let choices = [];
        let updating = false;
        let lastDevices = null;
        let request = null;
        let closed = false;
        const sync = () => {
            const selected = settings.get_string('mouse-device');
            choices = [['', translate('Automatic')], ...(lastDevices ?? [])];
            if (selected && !choices.some(([id]) => id === selected))
                choices.push([selected, translate('Previously selected mouse')]);
            updating = true;
            row.model = Gtk.StringList.new(choices.map(([, label]) => label));
            row.selected = choices.findIndex(([id]) => id === selected);
            row.subtitle = translate(lastDevices === null ? 'Input Service is unavailable.' :
                lastDevices.length ? 'Select the USB or Bluetooth mouse to capture.' : 'Waiting for a USB or Bluetooth mouse.');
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
        const languageSignal = settings.connect('changed::interface-language', sync);
        const timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, refresh);
        window.connect('close-request', () => {
            closed = true;
            request?.cancel();
            GLib.source_remove(timer);
            settings.disconnect(signal);
            settings.disconnect(languageSignal);
            return false;
        });
        sync();
        refresh();
        return row;
    }
}
