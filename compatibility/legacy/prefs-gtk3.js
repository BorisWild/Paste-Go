imports.gi.versions.Gtk = '3.0';
const {Gio, GLib, Secret, Gtk} = imports.gi;
const ExtensionUtils = imports.misc.extensionUtils;

function init() {}

function buildPrefsWidget() {
    const settings = ExtensionUtils.getSettings();
    const translate = createTranslator(settings);
    const grid = new Gtk.Grid({margin: 16, row_spacing: 8, column_spacing: 18});
    const labels = [];
    function row(title, widget) {
        const label = new Gtk.Label({label: translate(title), xalign: 0, hexpand: true});
        grid.attach(label, 0, labels.length, 1, 1);
        grid.attach(widget, 1, labels.length, 1, 1);
        labels.push([label, title]);
    }

    const language = new Gtk.ComboBoxText();
    for (const [id, name] of INTERFACE_LANGUAGES)
        language.append(id, name);
    settings.bind('interface-language', language, 'active-id', Gio.SettingsBindFlags.DEFAULT);
    row('Interface language', language);
    for (const [key, title] of [
        ['enabled', 'Enable extension'], ['autostart', 'Autostart'],
        ['touchpad-corner', 'Hold the bottom-right corner'],
        ['touchpad-two-fingers', 'Hold two fingers still'],
        ['debug-logging', 'Debug logging'],
    ]) {
        const toggle = new Gtk.Switch({halign: Gtk.Align.END});
        settings.bind(key, toggle, 'active', Gio.SettingsBindFlags.DEFAULT);
        row(title, toggle);
    }
    for (const [key, title, min, max] of [
        ['long-press-duration', 'Long press duration', 150, 2000],
        ['paste-to-enter-delay', 'Delay after paste', 0, 3000],
        ['movement-tolerance', 'Mouse movement tolerance', 1, 100],
    ]) {
        const spin = Gtk.SpinButton.new_with_range(min, max, 1);
        spin.value = settings.get_uint(key);
        spin.connect('value-changed', () => settings.set_uint(key, spin.get_value_as_int()));
        row(title, spin);
    }

    const password = passwordControls(settings, translate);
    row('sudo password', password.box);
    const inputStatus = new Gtk.Label({xalign: 0, wrap: true, max_width_chars: 35});
    const padStatus = new Gtk.Label({xalign: 0, wrap: true, max_width_chars: 35});
    row('Input device', inputStatus);
    row('Touchpad status', padStatus);
    const stopStatus = watchStatus(settings, translate, (input, pad) => {
        inputStatus.label = input;
        padStatus.label = pad;
    });
    const mouse = new Gtk.ComboBoxText();
    row('Physical mouse', mouse);
    let devices = [];
    function refresh() {
        for (const [label, title] of labels)
            label.label = translate(title);
        const selected = settings.get_string('mouse-device');
        mouse.remove_all();
        mouse.append('auto', translate('Automatic'));
        for (const [id, name] of devices)
            mouse.append(id, name);
        if (selected && !devices.some(([id]) => id === selected))
            mouse.append(selected, translate('Previously selected mouse'));
        mouse.set_active_id(selected || 'auto');
    }
    refresh();
    mouse.connect('changed', () => {
        if (mouse.active_id)
            settings.set_string('mouse-device', mouse.active_id === 'auto' ? '' : mouse.active_id);
    });
    const request = new Gio.Cancellable();
    let pending = false;
    function poll() {
        if (!pending) {
            pending = true;
            listDevices(request, result => {
                pending = false;
                if (!request.is_cancelled() && JSON.stringify(devices) !== JSON.stringify(result || [])) {
                    devices = result || [];
                    refresh();
                }
            });
        }
        return GLib.SOURCE_CONTINUE;
    }
    const timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, poll);
    poll();
    const signal = settings.connect('changed::interface-language', refresh);
    grid.connect('destroy', () => {
        stopStatus();
        password.stop();
        request.cancel();
        GLib.source_remove(timer);
        settings.disconnect(signal);
    });
    grid.show_all();
    return grid;
}

