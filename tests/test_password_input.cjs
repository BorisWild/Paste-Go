// Exercise cancellation between key presses and during the delay before Enter.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const source = ['keyboard.js']
    .map(file => readFileSync(join(process.argv[2], file), 'utf8'))
    .join('\n')
    .replace(/^import .*;$/gm, '')
    .replace(/^export /gm, '');

const currentSource = {id: 'us', type: 'xkb'};
const window = {get_compositor_private: () => true};
let focused, modifiers;
const global = {
    display: {get_focus_window: () => focused},
    stage: {get_key_focus: () => null},
    get_pointer: () => [0, 0, modifiers],
};
const Keyboard = new Function('Clutter', 'Meta', 'GLib', 'Main', 'global', 'getInputSourceManager',
    source + '\nreturn Keyboard;')({
    ModifierType: {LOCK_MASK: 2, SHIFT_MASK: 1}, KeyState: {PRESSED: 1, RELEASED: 0},
}, {SelectionType: {}}, {get_monotonic_time: () => 1}, {modalCount: 0}, global, () => ({currentSource}));

function start() {
    focused = window;
    currentSource.id = 'us';
    modifiers = 0;
    const keys = [];
    const action = {layout: 'us', window};
    const sequence = [[42, 16], [44], null];
    const keyboard = Object.assign(Object.create(Keyboard.prototype), {
        _action: action,
        _secret: {available: true, next(done) { done(sequence.shift()); return true; }},
        _canAct: () => true,
        _device: {notify_key: (_, code, state) => keys.push([code, state])},
        _settings: {get_uint: () => 200},
        _later: (_, delay, callback) => { keyboard.next = callback; },
        _sendFollowUp: () => keys.push('Enter'),
        cancel: () => { keyboard._action = null; },
    });
    keyboard._typeNext(action);
    assert.deepEqual(keys, [[42, 1], [16, 1], [16, 0], [42, 0]]);
    return {keyboard, keys};
}
for (const interrupt of [
    () => { focused = null; },
    () => { focused = {}; },
    () => { currentSource.id = 'ru'; },
    () => { modifiers = 1; },
    () => { modifiers = 2; },
]) {
    for (const beforeEnter of [false, true]) {
        const {keyboard, keys} = start();
        if (beforeEnter) {
            keyboard.next();
            keyboard.next();
        }
        const count = keys.length;
        interrupt();
        keyboard.next();
        assert.equal(keys.length, count);
        assert.equal(keyboard._action, null);
    }
}
