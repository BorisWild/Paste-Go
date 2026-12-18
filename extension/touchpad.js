function isExternalMouse(device) {
    if (!(device.get_device_file() || '').startsWith('/dev/input/event') ||
        device.get_property('ID_INPUT_MOUSE') !== '1' ||
        (device.get_property('ID_SEAT') || 'seat0') !== 'seat0' ||
        device.get_property('ID_INPUT_POINTINGSTICK') === '1' ||
        device.get_property('ID_INPUT_TOUCHPAD') === '1' ||
        device.get_property('LIBINPUT_IGNORE_DEVICE') === '1' ||
        device.get_sysfs_path().startsWith('/sys/devices/virtual/input/'))
        return false;

    // Bluetooth event nodes may lack ID_BUS. PRODUCT starts with the input bus.
    const parent = device.get_parent();
    const bus = (parent && parent.get_property('PRODUCT') || '').split('/')[0];
    return ['3', '5'].includes(bus) ||
        ['usb', 'bluetooth'].includes(device.get_property('ID_BUS'));
}

export function touchpadEnabled(mode, client) {
    return mode === 'enabled' || (mode === 'disabled-on-external-mouse' &&
        !client.query_by_subsystem('input').some(isExternalMouse));
}
