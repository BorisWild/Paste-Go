import Secret from 'gi://Secret?version=1';

const SUDO_SCHEMA = new Secret.Schema('io.github.BorisWild.PasteGo.Sudo', Secret.SchemaFlags.NONE,
    {purpose: Secret.SchemaAttributeType.STRING});
const SUDO_ATTRIBUTES = {purpose: 'sudo'};

function secretRequest(start, finish) {
    return new Promise((resolve, reject) => {
        start((source, result) => {
            try {
                resolve(finish(source, result));
            } catch (error) {
                reject(error);
            }
        });
    });
}

// Never prompt to unlock a collection from the Shell or load secrets for menu visibility.
async function findPassword(request, load) {
    const service = await secretRequest(done => Secret.Service.get(Secret.ServiceFlags.NONE, request, done),
        (_, result) => Secret.Service.get_finish(result));
    const flags = Secret.SearchFlags.ALL | (load ? Secret.SearchFlags.LOAD_SECRETS : 0);
    const items = await secretRequest(done => service.search(SUDO_SCHEMA, SUDO_ATTRIBUTES, flags, request, done),
        (_, result) => service.search_finish(result));
    if (items.length > 1 || (items.length && items[0].get_locked()))
        throw new Error('Ambiguous or locked keyring entry');
    return items[0];
}

export async function hasPassword(request) {
    return Boolean(await findPassword(request, false));
}

export async function readPassword(request) {
    const item = await findPassword(request, true);
    const secret = item && item.get_secret();
    return secret && secret.get_text();
}

export async function savePassword(text, request) {
    if (!text || /[\x00-\x1f\x7f]/.test(text))
        throw new Error('Invalid password');
    const saved = await secretRequest(done => Secret.password_store(SUDO_SCHEMA, SUDO_ATTRIBUTES,
        Secret.COLLECTION_DEFAULT, 'PasteGo — sudo', text, request, done),
        (_, result) => Secret.password_store_finish(result));
    if (!saved)
        throw new Error('Could not save password');
}

export async function deletePassword(request) {
    const item = await findPassword(request, false);
    if (item)
        await secretRequest(done => item.delete(request, done), (_, result) => item.delete_finish(result));
}
