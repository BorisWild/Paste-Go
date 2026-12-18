#!/usr/bin/env python3
"""Package the installer and sources needed to build on any enabled Ubuntu LTS."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
output = root / 'dist' / 'Paste-Go-Ubuntu-LTS.zip'
output.parent.mkdir(exist_ok=True)
with ZipFile(output, 'w', ZIP_DEFLATED) as bundle:
    for name in ('LICENSE', 'README.md', 'README.ru.md', 'assets', 'compatibility',
                 'extension', 'scripts', 'service', 'systemd', 'tests'):
        source = root / name
        for path in sorted(source.rglob('*')) if source.is_dir() else [source]:
            if (path.is_file() and not path.is_symlink() and '__pycache__' not in path.parts
                    and path.name != 'gschemas.compiled' and path.suffix not in ('.pyc', '.pyo')):
                bundle.write(path, Path('Paste-Go') / path.relative_to(root))
print(output)
