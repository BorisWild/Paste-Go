import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {INPUT_STATUS_INTERFACE, INPUT_STATUS_PATH, listDevices} from './ipc.js';
import {createTranslator, INTERFACE_LANGUAGES} from './localization.js';

const PAD_STATUS = {
    active: 'active',
    passive: 'two-finger hold only',
    starting: 'connecting…',
    'no-touchpad': 'waiting for a touchpad',
    'device-error': 'touchpad unavailable',
};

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
        const padRow = localize(new Adw.ActionRow({use_markup: false}), 'Touchpad status');
        pad.add(padRow);
        localize(this._number(paste, settings, 'paste-to-enter-delay', 0, 3000, 10), 'Delay after paste', 'Milliseconds');
        const statusRow = localize(new Adw.ActionRow({use_markup: false}), 'Input device');
        service.add(statusRow);
        this._bindInputStatus(window, statusRow, padRow, settings, translate);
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

    _bindInputStatus(window, row, padRow, settings, translate) {
        const cancellable = new Gio.Cancellable();
        let proxy = null;
        const proxySignals = [];
        const sync = () => {
            const [state, mouse] = proxy?.get_cached_property('Status')?.deepUnpack() ?? ['unavailable', ''];
            const [padState, name] = proxy?.get_cached_property('Touchpad')?.deepUnpack() ?? ['unavailable', ''];
            const padLabel = translate(PAD_STATUS[padState] ?? STATUS[padState] ?? STATUS.unavailable);
            padRow.subtitle = name ? `${padLabel} (${name})` : padLabel;
            const label = translate(STATUS[state] ?? STATUS.unavailable);
            row.subtitle = state === 'active' && mouse ? `${label} (${mouse})` : label;
        };
        Gio.DBusProxy.new_for_bus(Gio.BusType.SESSION, Gio.DBusProxyFlags.DO_NOT_AUTO_START,
            null, 'org.gnome.Shell', INPUT_STATUS_PATH, INPUT_STATUS_INTERFACE, cancellable, (_source, result) => {
                try {
                    proxy = Gio.DBusProxy.new_for_bus_finish(result);
                } catch {
                    return;
                }
                if (cancellable.is_cancelled())
                    return;
                proxySignals.push(proxy.connect('g-properties-changed', sync));
                proxySignals.push(proxy.connect('notify::g-name-owner', sync));
                sync();
            });
        const languageSignal = settings.connect('changed::interface-language', sync);
        window.connect('close-request', () => {
            cancellable.cancel();
            for (const signal of proxySignals)
                proxy.disconnect(signal);
            settings.disconnect(languageSignal);
            return false;
        });
        sync();
    }

    _switch(group, settings, key) {
        const row = new Adw.SwitchRow();
        group.add(row);
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _number(group, settings, key, min, max, step) {
        const adjustment = new Gtk.Adjustment({lower: min, upper: max, step_increment: step, page_increment: step * 10});
        const row = new Adw.SpinRow({adjustment, numeric: true});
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
