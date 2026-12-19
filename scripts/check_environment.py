"""Read-only preflight. Never opens an evdev node or starts a service."""
import argparse
import re
import shutil
import subprocess
from pathlib import Path
import platform
import sys

from profiles import (DISTRIBUTIONS, ROOT, check_session, command, detect_distribution,
                      detect_gnome_version, detect_session, get_distribution_dependencies,
                      select_gnome_profile, shell_version)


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


def simulate_install(packages):
    result = subprocess.run(['apt-get', '-s', '--no-remove', 'install',
                             '--no-install-recommends', *packages],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=60)
    if result.returncode:
        raise ValueError('apt cannot install required packages: ' +
                         (result.stderr.strip() or result.stdout.strip()))


def check_components(version, report):
    systemd = command('systemctl', 'is-active', 'systemd-logind') == 'active'
    bus = command('busctl', '--system', 'list')
    running = command('busctl', '--user', 'get-property', 'org.gnome.Shell',
                      '/org/gnome/Shell', 'org.gnome.Shell', 'ShellVersion')
    uinput = Path('/dev/uinput').is_char_device()
    loadable = uinput or (shutil.which('modprobe') and
                          subprocess.run(['modprobe', '-n', 'uinput'],
                                         capture_output=True).returncode == 0)
    report['Systemd'] = 'Available' if systemd else 'Unavailable'
    report['D-Bus'] = 'Available' if bus and running else 'Unavailable'
    report['Uinput'] = 'Available' if uinput else 'Loadable' if loadable else 'Unavailable'
    if not systemd:
        raise ValueError('systemd-logind is inactive')
    if not bus or not running:
        raise ValueError('Requires system D-Bus and a running GNOME Shell on the session bus')
    match = re.fullmatch(r's "([^"]+)"', running)
    if not match or shell_version(match[1]) != shell_version(version):
        raise ValueError('Running and installed GNOME Shell versions differ. Log in again.')
    if not loadable:
        raise ValueError('Cannot find /dev/uinput or loadable uinput module')
    for tool in ('systemd-sysusers', 'udevadm', 'gnome-extensions', 'glib-compile-schemas', 'apt-get'):
        if not shutil.which(tool):
            raise ValueError('Missing required command: ' + tool)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--target', action='store_true', help='Print profile and apt packages')
    parser.add_argument('--update', action='store_true', help='Require already installed dependencies')
    args = parser.parse_args()
    report = {}
    error = None
    try:
        distribution, release = detect_distribution()
        report.update(Distribution=distribution.capitalize(), Release=release,
                      Architecture=platform.machine())
        if distribution not in DISTRIBUTIONS:
            raise ValueError('Unsupported distribution: ' + (distribution or 'unknown'))
        version = detect_gnome_version()
        report['GNOME Shell'] = version
        profile = select_gnome_profile(version)
        report['Profile'] = profile
        session, seat = detect_session()
        report.update(Session={'x11': 'X11', 'wayland': 'Wayland'}.get(session, session), Seat=seat)
        check_session(profile, version, session, seat)
        report['Package manager'] = DISTRIBUTIONS[distribution]['package_manager']
        check_components(version, report)
        packages = get_distribution_dependencies(distribution, profile)
        if not args.target or args.update:
            missing = []
            for package in packages:
                installed = command('dpkg-query', '-W', '-f=${db:Status-Status} ${Version}', package)
                if installed.startswith('installed '):
                    report[package] = installed.split()[1]
                else:
                    missing.append(package)
                    report[package] = 'Not installed'
            if args.update and missing:
                raise ValueError('Run ./scripts/install.sh to install: ' + ', '.join(missing))
        simulate_install(packages)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        error = str(exc)
    if args.target:
        if not error:
            print(profile, *packages)
    else:
        print('PasteGo Compatibility Check\n')
        for label, value in report.items():
            print((label + ':').ljust(18), value or 'Unknown')
        print('GJS:', command('gjs', '--version') or 'Unknown', 'Python:', platform.python_version())
        devices()
        print('Compatibility:', 'Unsupported' if error else 'Experimental')
        print('Installation:', 'Blocked' if error else 'Available')
    if error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
