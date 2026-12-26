// Run only against the private desktop's native helper and simulated logind.
import GLib from 'gi://GLib';
import {SessionSecret} from '../extension/secret.js';

if (!GLib.getenv('DBUS_SESSION_BUS_ADDRESS') ||
    GLib.getenv('DBUS_SESSION_BUS_ADDRESS') !== GLib.getenv('DBUS_SYSTEM_BUS_ADDRESS'))
    throw new Error('Requires private desktop');

function waitFor(condition) {
    const limit = GLib.get_monotonic_time() + 5000000;
    return new Promise((resolve, reject) => {
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
            if (condition())
                resolve();
            else if (GLib.get_monotonic_time() > limit)
                reject(new Error('Secret lifecycle timed out'));
            else
                return GLib.SOURCE_CONTINUE;
            return GLib.SOURCE_REMOVE;
        });
    });
}

const helper = new SessionSecret(ARGV[0], () => {}, () => {});
for (const signal of ['STOP', 'KILL']) {
    helper.edit(false);
    // The editor has acknowledged the command and is awaiting input.
    await waitFor(() => helper._pending && !helper._timer);
    const child = helper._child;
    const pid = child.get_identifier();
    const [, , , status] = GLib.spawn_sync(null, ['/bin/kill', '-' + signal, pid],
        null, GLib.SpawnFlags.DEFAULT, null);
    if (status !== 0)
        throw new Error('Could not simulate helper failure');
    if (signal === 'STOP') {
        helper.clear();
        helper.edit(false);
        if (helper._child !== child)
            throw new Error('Started another helper before exit');
    }
    await waitFor(() => !helper._child);
    if (helper.available || helper.busy || GLib.file_test('/proc/' + pid, GLib.FileTest.EXISTS))
        throw new Error('Helper was not reaped');
}
print('Secret forced shutdown and crash OK');
