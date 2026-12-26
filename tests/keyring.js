import System from 'system';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {deletePassword, hasPassword, readPassword, savePassword} from '../extension/keyring.js';

if (!GLib.getenv('PASTEGO_PRIVATE_TEST') || GLib.getenv('DBUS_SYSTEM_BUS_ADDRESS') !== GLib.getenv('DBUS_SESSION_BUS_ADDRESS'))
    throw new Error('Requires private keyring');

const request = new Gio.Cancellable();
if (ARGV[0] === 'ru') {
    if (await readPassword(request) !== 'Te5t!@#_+')
        throw new Error('Expected test entry');
    await savePassword('Ёж3№,/', request);
    System.exit(0);
}
if (await hasPassword(request))
    throw new Error('Expected empty test keyring');
await savePassword('first', request);
if (!await hasPassword(request) || await readPassword(request) !== 'first')
    throw new Error('Save failed');
await savePassword('replacement', request);
if (await readPassword(request) !== 'replacement')
    throw new Error('Replacement failed');
await deletePassword(request);
if (await hasPassword(request))
    throw new Error('Delete failed');
await savePassword('Te5t!@#_+', request);
