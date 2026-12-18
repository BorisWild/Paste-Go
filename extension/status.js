import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {INPUT_STATUS_INTERFACE, INPUT_STATUS_PATH, queryService} from './ipc.js';

const PAD_STATUS = {
    active: 'active',
    passive: 'two-finger hold only',
    'disabled-gnome': 'Disabled by GNOME',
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

const REASONS = {
    'access-denied': 'Device access denied',
    unsupported: 'Unsupported touchpad or missing multitouch',
};

// The session properties keep preferences usable with older system services.
export function watchStatus(settings, translate, update) {
    const cancel = new Gio.Cancellable();
    let proxy = null;
    let details = null;
    let pending = false;
    let supported = true;
    function property(key) {
        const value = proxy && proxy.get_cached_property(key);
        return value ? value.deepUnpack() : ['unavailable', ''];
    }
    function sync() {
        const [state, mouse] = property('Status');
        const [padState, pad] = property('Touchpad');
        const info = details && state !== 'unavailable' ? details :
            {mouse: '', 'mouse-reason': '', 'touchpad-reason': ''};
        const mouseReason = info['mouse-reason'];
        const padReason = info['touchpad-reason'];
        const label = translate((mouseReason && REASONS[mouseReason]) ||
            STATUS[info.mouse || state] || STATUS.unavailable);
        const name = info.mouse ? info['mouse-name'] : mouse;
        const padLabel = translate((padState === 'device-error' && padReason && REASONS[padReason]) ||
            PAD_STATUS[padState] || STATUS[padState] || STATUS.unavailable);
        update(name ? `${label} (${name})` : label, pad ? `${padLabel} (${pad})` : padLabel);
    }
    function refresh() {
        if (supported && !pending) {
            pending = true;
            queryService('GetCapabilities', cancel, (result, error) => {
                if (cancel.is_cancelled())
                    return;
                pending = false;
                // Older policies deny this optional method. Avoid repeated denials.
                if (error && [Gio.DBusError.UNKNOWN_METHOD, Gio.DBusError.ACCESS_DENIED]
                    .some(code => error.matches(Gio.dbus_error_quark(), code)))
                    supported = false;
                details = result;
                sync();
            });
        }
        return GLib.SOURCE_CONTINUE;
    }
    const signals = [];
    Gio.DBusProxy.new_for_bus(Gio.BusType.SESSION, Gio.DBusProxyFlags.DO_NOT_AUTO_START,
        null, 'org.gnome.Shell', INPUT_STATUS_PATH, INPUT_STATUS_INTERFACE, cancel, (_source, result) => {
            try {
                proxy = Gio.DBusProxy.new_for_bus_finish(result);
            } catch {
                return;
            }
            if (!cancel.is_cancelled()) {
                signals.push(proxy.connect('g-properties-changed', sync));
                signals.push(proxy.connect('notify::g-name-owner', sync));
                sync();
            }
        });
    const language = settings.connect('changed::interface-language', sync);
    const timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, refresh);
    sync();
    refresh();
    return () => {
        cancel.cancel();
        GLib.source_remove(timer);
        for (const id of signals)
            proxy.disconnect(id);
        settings.disconnect(language);
    };
}
