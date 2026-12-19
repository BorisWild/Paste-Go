"""Independent distribution, Shell and local session checks."""
import json
import os
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
COMPAT = ROOT / 'compatibility'
PROFILES = json.loads((COMPAT / 'gnome.json').read_text())
DISTRIBUTIONS = json.loads((COMPAT / 'distributions.json').read_text())


def command(*args):
    try:
        return subprocess.check_output(args, stderr=subprocess.DEVNULL, text=True,
                                       timeout=5).strip()
    except (OSError, subprocess.SubprocessError):
        return ''


def detect_distribution(path=Path('/etc/os-release')):
    fields = dict(line.split('=', 1) for line in path.read_text().splitlines()
                  if '=' in line and not line.startswith('#'))
    return tuple(fields.get(key, '').strip('"\'') for key in ('ID', 'VERSION_ID'))


def detect_gnome_version():
    output = command('gnome-shell', '--version')
    match = re.fullmatch(r'GNOME Shell (\d+(?:\.\d+)*)', output)
    return match[1] if match else ''


def shell_version(version):
    match = re.fullmatch(r'(3\.\d+|[1-9]\d+)(?:\.\d+)*', version)
    return match[1] if match else ''


def select_gnome_profile(version):
    target = shell_version(version)
    for name, profile in PROFILES.items():
        if target in profile['versions']:
            return name
    raise ValueError('Unsupported GNOME Shell: ' + (version or 'missing or invalid version'))


def detect_session():
    display = command('loginctl', 'show-user', str(os.getuid()), '-p', 'Display', '--value')
    if not display:
        raise ValueError('No graphical login found by logind')

    def prop(name):
        return command('loginctl', 'show-session', display, '-p', name, '--value')

    if prop('Active') != 'yes' or prop('Remote') != 'no':
        raise ValueError('Requires an active local GNOME session')
    return prop('Type'), prop('Seat')


def check_session(profile, version, session, seat):
    if seat != 'seat0':
        raise ValueError('Requires seat0, got ' + (seat or 'unknown seat'))
    config = PROFILES[profile]
    if session == 'x11' and shell_version(version) in config.get('x11_versions', []):
        return
    if session not in config['sessions']:
        raise ValueError(f'Unsupported session {session or "unknown"} for GNOME Shell {version}')


def get_distribution_dependencies(distribution, profile):
    if distribution not in DISTRIBUTIONS:
        raise ValueError('Unsupported distribution: ' + (distribution or 'unknown'))
    if profile not in PROFILES:
        raise ValueError('Unknown profile: ' + profile)
    config = DISTRIBUTIONS[distribution]
    return config['dependencies'] + config['gtk3' if profile == 'Legacy' else 'gtk4']
