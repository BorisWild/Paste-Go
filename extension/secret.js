import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// A single outstanding byte request bounds both buffering and cancellation.
// S/M open Set/Modify (lowercase selects Russian); U/R begin US/RU input;
// N requests one key, C cancels the stream, X destroys the vault.
export class SessionSecret {
    constructor(path, changed, failed) {
        this._path = path;
        this._changed = changed;
        this._failed = failed;
        this.available = false;
    }

    get busy() {
        return Boolean(this._pending || this._stopping || this._typing);
    }

    _start() {
        const flags = Gio.SubprocessFlags;
        const launcher = new Gio.SubprocessLauncher({
            flags: flags.STDIN_PIPE | flags.STDOUT_PIPE | flags.STDERR_SILENCE,
        });
        for (const name of ['G_DBUS_DEBUG', 'G_MESSAGES_DEBUG', 'GTK_DEBUG', 'GDK_DEBUG', 'GTK_MODULES'])
            launcher.unsetenv(name);
        launcher.setenv('NO_AT_BRIDGE', '1', true);
        const child = launcher.spawnv([this._path]);
        this._child = child;
        this._out = child.get_stdin_pipe();
        this._in = child.get_stdout_pipe();
        this._watch(child);
    }

    _watch(child) {
        child.wait_async(null, (process, result) => {
            try {
                process.wait_finish(result);
            } catch {
                this.clear();
                process.force_exit();
                this._watch(process);
                return;
            }
            const failed = !this._stopping && !process.get_successful();
            this._disarm();
            this._child = this._out = this._in = null;
            this._pending = null;
            this._typing = this.available = this._stopping = false;
            this._changed();
            if (failed)
                this._failed();
        });
    }

    _disarm() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
    }

    _write(op) {
        const bytes = new Uint8Array([op.charCodeAt(0)]);
        if (this._out.write(bytes, null) !== 1)
            throw new Error('Secret channel closed');
    }

    _request(op, done) {
        if (!this._child || this._pending || this._stopping)
            return false;
        this._pending = done;
        try {
            if (op) {
                this._write(op);
                this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 3000, () => {
                    this._timer = 0;
                    this.clear();
                    this._failed();
                    return GLib.SOURCE_REMOVE;
                });
            }
            this._in.read_bytes_async(1, GLib.PRIORITY_DEFAULT, null, (stream, result) => {
                if (stream !== this._in || this._stopping)
                    return;
                this._disarm();
                const callback = this._pending;
                this._pending = null;
                try {
                    const bytes = stream.read_bytes_finish(result);
                    if (bytes.get_size() !== 1) {
                        this.clear();
                        this._failed();
                        return;
                    }
                    callback(bytes.get_data()[0]);
                } catch {
                    this.clear();
                    this._failed();
                }
            });
            return true;
        } catch {
            this.clear();
            this._failed();
            return false;
        }
    }

    edit(ru) {
        if (this.busy)
            return;
        try {
            if (!this._child)
                this._start();
        } catch {
            this._failed();
            return;
        }
        const op = this.available ? 'M' : 'S';
        this.available = false;
        this._request(ru ? op.toLowerCase() : op, reply => {
            if (reply !== 253)
                throw new Error('Editor unavailable');
            // No deadline while the user is editing.
            this._request(null, status => {
                if (status === 252)
                    this.clear();
                else if (status === 250) {
                    this.available = true;
                    this._changed();
                } else {
                    throw new Error('Invalid editor status');
                }
            });
        });
        this._changed();
    }

    begin(layout, done) {
        if (!this.available || this.busy || !['us', 'ru'].includes(layout))
            return false;
        this._typing = true;
        return this._request(layout === 'ru' ? 'R' : 'U', reply => {
            if (reply !== 250 && reply !== 251)
                throw new Error('Invalid layout response');
            done(reply === 250);
        });
    }

    next(done) {
        return this._typing && this._request('N', byte => {
            if (!byte) {
                this._typing = false;
                done(null);
                return;
            }
            const code = byte & 127;
            if (!(code >= 2 && code <= 13 || code >= 16 && code <= 27 ||
                code >= 30 && code <= 41 || code >= 43 && code <= 53 || code === 57))
                throw new Error('Invalid input code');
            done(byte & 128 ? [42, code] : [code]);
        });
    }

    cancel() {
        if (!this._typing)
            return;
        this._typing = false;
        if (this._pending)
            this._pending = () => {};
        try {
            this._write('C');
        } catch {
            this.clear();
        }
    }

    clear() {
        if (!this._child || this._stopping)
            return;
        this._stopping = true;
        this.available = this._typing = false;
        this._pending = null;
        this._disarm();
        this._changed();
        try {
            this._write('X');
            this._out.close(null);
        } catch {
            this._child.force_exit();
        }
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._timer = 0;
            this._child.force_exit();
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        this._changed = this._failed = () => {};
        this.clear();
    }
}
