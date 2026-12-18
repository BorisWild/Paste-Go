"""Read-only preflight. Never opens an evdev node or starts a service."""
import argparse
import os
from pathlib import Path
import platform
import sys

from profiles import ROOT, command, select, shell_version


def devices():
    try:
        sys.path.insert(0, str(ROOT / 'service'))
        from devices import Devices
        from evdev import ecodes as e
        inventory = Devices()
        print('Mouse:', ', '.join(m.name for m in inventory.mice()) or 'None detected')
        pads = inventory.touchpads()
        print('Touchpad:', ', '.join(p.name for p in pads) or 'None detected')
        for pad in pads:
            try:
                bits = int(''.join((Path(pad.sysfs_path).parent / 'capabilities/abs')
                                   .read_text().split()), 16)
                axes = [e.ABS_MT_SLOT, e.ABS_MT_TRACKING_ID, e.ABS_MT_POSITION_X, e.ABS_MT_POSITION_Y]
                print('Multitouch:', 'Type B axes' if all(bits & (1 << a) for a in axes)
                      else 'Missing Type B axes')
            except (OSError, ValueError):
                print('Multitouch: Unknown (cannot read sysfs axes)')
    except (ImportError, ValueError, OSError) as exc:
        print('Input devices: Unknown (' + str(exc) + ')')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--target', action='store_true', help='Print only the supported Shell target')
    args = parser.parse_args()
    system = dict(line.split('=', 1) for line in Path('/etc/os-release').read_text().splitlines()
                  if '=' in line)
    release = system.get('VERSION_ID', '').strip('"')
    raw = command('gnome-shell', '--version')
    version = shell_version(raw)
    session_id = command('loginctl', 'show-user', str(os.getuid()), '-p', 'Display', '--value')

    def prop(name):
        return command('loginctl', 'show-session', session_id, '-p', name, '--value') if session_id else ''

    session, seat = prop('Type'), prop('Seat')
    try:
        profile = select(system['ID'].strip('"'), release, version, session, seat)
    except ValueError as exc:
        profile = None
        print(str(exc), file=sys.stderr)
    if args.target:
        if profile:
            print(version)
    else:
        print('OS:', system['PRETTY_NAME'].strip('"'), platform.machine())
        print('Shell:', raw or 'Unknown', 'Session:', session or 'Unknown', seat)
        print('Profile:', profile['profile'] if profile else 'None')
        print('Installation:', 'Available' if profile else 'Unsupported')
        print('Compatibility:', profile['status'] if profile else 'Unsupported')
        print('GJS:', command('gjs', '--version') or 'Unknown', 'Python:', platform.python_version())
        for package in ('python3-evdev', 'gir1.2-gtk-3.0', 'gir1.2-gtk-4.0',
                        'gir1.2-adw-1', 'gir1.2-gudev-1.0'):
            print(package + ':', command('dpkg-query', '-W', '-f=${Version}', package) or 'Not installed')
        print('uinput:', 'Present' if Path('/dev/uinput').is_char_device() else 'Not loaded or unavailable')
        print('System D-Bus:', 'Available' if command('busctl', '--system', 'list') else 'Unavailable')
        print('logind:', command('systemctl', 'is-active', 'systemd-logind') or 'Unavailable')
        devices()
    return 0 if profile else 1


if __name__ == '__main__':
    sys.exit(main())
