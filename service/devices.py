"""Discover dedicated mouse and touchpad endpoints on the local seat."""

from dataclasses import dataclass
from hashlib import sha256

import gi
from evdev import ecodes as e

gi.require_version('GUdev', '1.0')
from gi.repository import GUdev  # noqa: E402

SEAT = 'seat0'
VIRTUAL_PREFIX = 'PasteGo Virtual Mouse'


@dataclass(frozen=True)
class Mouse:
    id: str
    name: str
    path: str
    sysfs_path: str


def pointer_capabilities(device):
    caps = device.capabilities(absinfo=False)
    buttons = caps.get(e.EV_KEY, [])
    axes = caps.get(e.EV_REL, [])
    if (device.info.bustype not in (e.BUS_USB, e.BUS_BLUETOOTH)
            or device.name.startswith(VIRTUAL_PREFIX)
            or e.BTN_LEFT not in buttons or e.BTN_RIGHT not in buttons
            or not all(e.BTN_MOUSE <= button < e.BTN_JOYSTICK for button in buttons)
            or e.REL_X not in axes or e.REL_Y not in axes or e.EV_ABS in caps):
        raise ValueError('not a dedicated relative mouse endpoint')
    return {kind: codes for kind, codes in caps.items() if kind in (e.EV_KEY, e.EV_REL, e.EV_MSC)}


class Devices:
    def __init__(self):
        self.client = GUdev.Client.new(['input'])

    def mice(self):
        mice = []
        for dev in self.client.query_by_subsystem('input'):
            prop = dev.get_property
            path = dev.get_device_file()
            sysfs = dev.get_sysfs_path()
            if (not path or not path.startswith('/dev/input/event')
                    or '/devices/virtual/' in sysfs
                    or prop('ID_INPUT_MOUSE') != '1'
                    or any(prop(key) == '1' for key in (
                        'ID_INPUT_KEYBOARD', 'ID_INPUT_KEY', 'ID_INPUT_TOUCHPAD', 'ID_INPUT_TOUCHSCREEN',
                        'ID_INPUT_TABLET', 'ID_INPUT_POINTINGSTICK', 'ID_INPUT_JOYSTICK'))
                    or (prop('ID_SEAT') or SEAT) != SEAT):
                continue
            parent = dev.get_parent()
            # PRODUCT's first field is the input bus, including Bluetooth devices
            # whose event node has no ID_BUS property.
            product = (parent.get_property('PRODUCT') or '').split('/')[0] if parent else ''
            if product not in ('3', '5'):
                continue
            name = parent.get_sysfs_attr('name') or prop('ID_MODEL') or 'USB/Bluetooth mouse'
            uniq = parent.get_sysfs_attr('uniq')
            phys = parent.get_sysfs_attr('phys')
            stable_path = prop('ID_PATH') or phys or sysfs.rsplit('/input/', 1)[0]
            identity = ('bluetooth', uniq, name) if product == '5' and uniq else (
                'port', stable_path, phys, prop('ID_SERIAL'), name)
            device_id = sha256(repr(identity).encode()).hexdigest()
            mice.append(Mouse(device_id, name, path, sysfs))
        return sorted(mice, key=lambda mouse: (mouse.name.casefold(), mouse.id))

    def touchpads(self):
        pads = []
        for dev in self.client.query_by_subsystem('input'):
            prop = dev.get_property
            path = dev.get_device_file() or ''
            sysfs = dev.get_sysfs_path()
            if (not path.startswith('/dev/input/event') or '/devices/virtual/' in sysfs
                    or prop('ID_INPUT_TOUCHPAD') != '1' or (prop('ID_SEAT') or SEAT) != SEAT
                    or any(prop(key) == '1' for key in (
                        'ID_INPUT_KEYBOARD', 'ID_INPUT_KEY', 'ID_INPUT_TOUCHSCREEN',
                        'ID_INPUT_TABLET', 'ID_INPUT_POINTINGSTICK', 'ID_INPUT_JOYSTICK',
                        'LIBINPUT_IGNORE_DEVICE'))):
                continue
            parent = dev.get_parent()
            if parent and (parent.get_property('PRODUCT') or '').split('/')[0] in ('18', '11', '3', '5'):
                pads.append(Mouse(sysfs, parent.get_sysfs_attr('name') or 'Touchpad', path, sysfs))
        return sorted(pads, key=lambda pad: pad.id)
