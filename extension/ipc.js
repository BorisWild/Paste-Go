import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const BUS_NAME = 'io.github.BorisWild.PasteGo';
const OBJECT_PATH = '/io/github/BorisWild/PasteGo';
export const INPUT_STATUS_PATH = '/io/github/BorisWild/PasteGo/InputStatus';
export const INPUT_STATUS_INTERFACE = 'io.github.BorisWild.PasteGo.InputStatus';

function call(connection, owner, method, parameters, cancellable, callback) {
    connection.call(owner, OBJECT_PATH, BUS_NAME, method, parameters, null,
        Gio.DBusCallFlags.NO_AUTO_START, 1800, cancellable, (bus, result) => {
            let reply;
            try {
                reply = bus.call_finish(result).deepUnpack();
            } catch (error) {
                callback(null, error);
                return;
            }
            callback(reply);
        });
}

export function listDevices(cancellable, callback) {
    queryService('ListDevices', cancellable, callback);
}

export function queryService(method, cancellable, callback) {
    Gio.bus_get(Gio.BusType.SYSTEM, cancellable, (_source, result) => {
        let bus;
        try {
            bus = Gio.bus_get_finish(result);
        } catch {
            callback(null);
            return;
        }
        call(bus, BUS_NAME, method, null, cancellable,
            (reply, error) => callback(reply ? reply[0] : null, error));
    });
}

export class InputService {
    constructor(onStatus, onGesture) {
        this._onStatus = onStatus;
        this._onGesture = onGesture;
        this._watch = Gio.bus_watch_name(Gio.BusType.SYSTEM, BUS_NAME, Gio.BusNameWatcherFlags.NONE,
            (bus, _name, owner) => this._appeared(bus, owner), () => this._vanished());
        this._heartbeat = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 900, () => {
            this._renew();
            return GLib.SOURCE_CONTINUE;
        });
    }

    setCapture(parameters) {
        const changed = !parameters || !this._parameters ||
            parameters.some((value, index) => value !== this._parameters[index]);
        if (!changed)
            return;
        if (!parameters)
            this._release();
        this._parameters = parameters;
        if (!parameters)
            this._onStatus('disabled', '');
        else if (!this._owner)
            this._onStatus('unavailable', '');
        else
            this._renew();
    }

    _appeared(bus, owner) {
        this._clearConnection();
        this._bus = bus;
        this._owner = owner;
        this._legacy = false;
        this._statusRevision = 0;
        // Dispatch status and gestures together so activation precedes the first hold.
        this._subscription = bus.signal_subscribe(owner, BUS_NAME, null, OBJECT_PATH,
            null, Gio.DBusSignalFlags.NONE, (_bus, _from, _path, _iface, signal, parameters) => {
                const [token, ...args] = parameters.deepUnpack();
                if (!this._parameters || token !== this._token)
                    return;
                if (signal === 'StatusChanged') {
                    this._statusRevision++;
                    this._onStatus(...args);
                    return;
                }
                if (signal !== 'LongPress')
                    return;
                const [timestamp] = args;
                const age = GLib.get_monotonic_time() - timestamp;
                if (age >= 0 && age < 600000)
                    this._onGesture();
            });
        this._renew();
    }

    _vanished() {
        this._clearConnection();
        if (this._parameters)
            this._onStatus('unavailable', '');
    }

    _clearConnection() {
        if (this._subscription)
            this._bus.signal_unsubscribe(this._subscription);
        this._subscription = 0;
        this._request && this._request.cancel();
        this._request = this._token = this._bus = this._owner = null;
    }

    _renew() {
        if (!this._owner || !this._parameters || this._request)
            return;
        this._token = this._token || GLib.uuid_string_random();
        const request = new Gio.Cancellable();
        this._request = request;
        const parameters = this._parameters;
        const statusRevision = this._statusRevision;
        const args = this._legacy ? parameters.slice(0, 4) : parameters;
        call(this._bus, this._owner, this._legacy ? 'Renew' : 'RenewV2',
            new GLib.Variant(this._legacy ? '(suusb)' : '(suusbbbb)', [this._token, ...args]),
            request, (reply, error) => {
                if (this._request !== request)
                    return;
                this._request = null;
                if (!this._legacy && error && [Gio.DBusError.UNKNOWN_METHOD, Gio.DBusError.ACCESS_DENIED]
                    .some(code => error.matches(Gio.dbus_error_quark(), code))) {
                    this._legacy = true;
                    this._renew();
                    return;
                }
                // A notification can supersede the snapshot in the renewal reply.
                if (this._parameters === parameters && this._statusRevision === statusRevision)
                    this._onStatus(...(reply || ['unavailable', '']));
                if (this._parameters !== parameters)
                    this._renew();
            });
    }

    _release() {
        this._request && this._request.cancel();
        this._request = null;
        if (this._token && this._owner)
            call(this._bus, this._owner, 'Release', new GLib.Variant('(s)', [this._token]), null, () => {});
        this._token = null;
    }

    destroy() {
        this._release();
        Gio.bus_unwatch_name(this._watch);
        GLib.source_remove(this._heartbeat);
        this._clearConnection();
        this._parameters = null;
    }
}
