"""One allowlist for the builder, diagnostics, installer and updater."""
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
COMPAT = ROOT / 'compatibility'
PROFILES = json.loads((COMPAT / 'profiles.json').read_text())


def command(*args):
    try:
        return subprocess.check_output(args, stderr=subprocess.DEVNULL, text=True,
                                       timeout=5).strip()
    except (OSError, subprocess.SubprocessError):
        return ''


def shell_version(output):
    match = re.fullmatch(r'GNOME Shell (3\.\d+|[4-9]\d)(?:\.\d+)*', output)
    return match[1] if match else ''


def select(os_id, release, version, session, seat):
    profile = PROFILES.get(release)
    if os_id != 'ubuntu' or not profile or profile['gnome'] != version:
        raise ValueError('Unsupported Ubuntu / GNOME combination')
    if seat != 'seat0' or session not in profile['sessions']:
        raise ValueError('Requires a local seat0 session: ' + ', '.join(profile['sessions']))
    return profile
