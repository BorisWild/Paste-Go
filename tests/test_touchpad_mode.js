// Run with gjs -m tests/test_touchpad_mode.js
import GUdev from 'gi://GUdev?version=1.0';
import {touchpadEnabled} from '../extension/touchpad.js';

function mouse(bus, properties = {}, path = '/sys/devices/pci/input/input1/event1') {
    const props = {ID_INPUT_MOUSE: '1', ...properties};
    return {
        get_device_file: () => '/dev/input/event1',
        get_sysfs_path: () => path,
        get_property: key => props[key],
        get_parent: () => ({get_property: key => key === 'PRODUCT' ? `${bus}/1/2/3` : null}),
    };
}

const devices = [
    mouse('3', {}, '/sys/devices/virtual/input/input2/event2'),
    mouse('3', {ID_INPUT_POINTINGSTICK: '1'}),
    mouse('3', {ID_INPUT_TOUCHPAD: '1'}),
    mouse('3', {ID_SEAT: 'seat1'}),
    mouse('3', {LIBINPUT_IGNORE_DEVICE: '1'}),
    mouse('11'),
];
const client = {query_by_subsystem: () => devices};
function check(expected, mode = 'disabled-on-external-mouse') {
    if (touchpadEnabled(mode, client) !== expected)
        throw new Error(`Unexpected ${mode} result with ${devices.length} devices`);
}

check(true);
check(false, 'disabled');
devices.push(mouse('3'));
check(false);
check(true, 'enabled');
devices.push(mouse('5', {}, '/sys/devices/virtual/misc/uhid/input/input3/event3'));
devices.splice(-2, 1);
check(false);
devices.pop();
check(true);
touchpadEnabled('disabled-on-external-mouse', GUdev.Client.new(['input']));
