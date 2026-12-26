#!/usr/bin/env python3
"""Build a self-contained GNOME extension without touching the source tree."""
import argparse
import json
from pathlib import Path
import re
import shutil
import shlex
import subprocess
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

from profiles import ROOT, COMPAT, PROFILES

SOURCE = ROOT / 'extension'


def combine(header, modules):
    result = (COMPAT / header).read_text()
    for module in modules:
        code = (SOURCE / (module + '.js')).read_text()
        code = re.sub(r'^import .*;\n', '', code, flags=re.M)
        code = re.sub(r'^export (default )?', '', code, flags=re.M)
        if re.search(r'^(import|export)\b', code, re.M):
            raise ValueError('Unhandled module declaration in ' + module)
        result += '\n' + code
    return result


def build(profile, output):
    info = json.loads((SOURCE / 'metadata.json').read_text())
    info['shell-version'] = PROFILES[profile]['versions']
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output) as temp:
        stage = Path(temp) / 'bundle'
        stage.mkdir()
        shutil.copyfile(SOURCE / 'stylesheet.css', stage / 'stylesheet.css')
        shutil.copytree(SOURCE / 'schemas', stage / 'schemas',
                        ignore=shutil.ignore_patterns('gschemas.compiled'))
        subprocess.run(['glib-compile-schemas', '--strict', stage / 'schemas'], check=True)
        flags = subprocess.check_output(['pkg-config', '--cflags', '--libs', 'gtk+-3.0', 'gio-unix-2.0'], text=True)
        subprocess.run(['gcc', '-O2', '-Wall', '-Werror', '-fstack-protector-strong', '-D_FORTIFY_SOURCE=2',
                        '-fPIE', '-pie', '-Wl,-z,relro,-z,now', '-o', stage / 'pastego-secret',
                        ROOT / 'secret/main.c', *shlex.split(flags)], check=True)
        if profile == 'Modern':
            for path in SOURCE.glob('*.js'):
                shutil.copyfile(path, stage / path.name)
        else:
            shared = ['localization', 'ipc', 'status']
            shell = combine('legacy/shell.js', shared + [
                'compat', 'touchpad', 'secret', 'keyboard', 'menu', 'help', 'extension'])
            if profile == 'Legacy':
                info.pop('session-modes', None)
                prefs = combine('legacy/prefs-gtk3.js', shared)
            else:
                prefs = combine('transitional/prefs-gtk4.js', shared + ['prefs'])
            (stage / 'extension.js').write_text(shell)
            (stage / 'prefs.js').write_text(prefs)
        (stage / 'metadata.json').write_text(json.dumps(info, indent=2) + '\n')
        archive = Path(temp) / ('pastego-' + profile.lower() + '.zip')
        with ZipFile(archive, 'w', ZIP_DEFLATED) as bundle:
            for path in sorted(stage.rglob('*')):
                if path.is_file():
                    bundle.write(path, path.relative_to(stage))
        with ZipFile(archive) as bundle:
            required = {'metadata.json', 'extension.js', 'prefs.js', 'schemas/gschemas.compiled'}
            if not required.issubset(bundle.namelist()) or bundle.testzip():
                raise ValueError('Invalid extension archive')
        print(archive.replace(output / archive.name))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument('--all', action='store_true')
    target.add_argument('--profile', choices=PROFILES)
    parser.add_argument('--output', type=Path, default=ROOT / 'dist')
    args = parser.parse_args()
    for profile in (PROFILES if args.all else [args.profile]):
        build(profile, args.output)
