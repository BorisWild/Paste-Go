// Exercise the bundled PasteMenu methods with a Shell version and a menu stub.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

const source = ['compat.js', 'menu.js']
    .map(file => readFileSync(join(process.argv[2], file), 'utf8'))
    .join('\n')
    .replace(/^import .*;$/gm, '')
    .replace(/^export /gm, '');
const loadMenu = new Function('Config', 'PopupAnimation', source + '\nreturn PasteMenu;');
const PopupAnimation = {NONE: 0};

for (const version of ['3.36.9', '42.9', '45', '49.2', '50.1', '51', '51.0.1']) {
    const PasteMenu = loadMenu({PACKAGE_VERSION: version}, PopupAnimation);
    const menu = Object.create(PasteMenu.prototype);
    const calls = [];
    menu._anchor = {set_position() {}};
    menu._menu = {
        open: arg => calls.push(['open', arg]),
        close: arg => calls.push(['close', arg]),
    };
    menu._manager = {activeMenu: menu._menu, _grab: {is_revoked: () => false}};
    assert.equal(menu.open(10, 20), true);
    menu.close();
    const expected = version.startsWith('51') ? {animate: false} : PopupAnimation.NONE;
    assert.deepEqual(calls, [['open', expected], ['close', expected]], version);
}
