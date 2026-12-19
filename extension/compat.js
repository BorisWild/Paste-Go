import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {PopupAnimation} from 'resource:///org/gnome/shell/ui/boxpointer.js';

// PopupMenu.open() and close() take an options object starting in Shell 51.
export const NO_ANIMATION = Number.parseInt(Config.PACKAGE_VERSION, 10) >= 51
    ? {animate: false} : PopupAnimation.NONE;

export function verticalLayout() {
    return typeof Clutter.Orientation !== 'undefined' && 'orientation' in St.BoxLayout.prototype
        ? {orientation: Clutter.Orientation.VERTICAL} : {vertical: true};
}

export function createVirtualKeyboard() {
    const backend = typeof global.stage.get_context === 'function'
        ? global.stage.get_context().get_backend() : Clutter.get_default_backend();
    return backend.get_default_seat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
}

export function isX11() {
    return typeof Meta.is_wayland_compositor === 'function' && !Meta.is_wayland_compositor();
}

export function addMenuAnchor(anchor) {
    // Shell 50 removed affectsInputRegion together with X11 support.
    Main.layoutManager.addTopChrome(anchor, isX11() ? {affectsInputRegion: false} : {});
}

export function hasMenuGrab(manager, menu) {
    const grab = manager._grab;
    if (grab && typeof grab.get_seat_state === 'function')
        return grab.get_seat_state() === Clutter.GrabState.ALL;
    if (grab && typeof grab.is_revoked === 'function')
        return !grab.is_revoked() && manager.activeMenu === menu;
    return Boolean(manager._grabHelper) && manager.activeMenu === menu;
}
