"""Static checks against a GNOME Shell checkout. Never execute upstream code."""
import re
import sys
from pathlib import Path

ui = Path(sys.argv[1]) / 'js/ui'
version = int(sys.argv[2])
exports = {
    'popupMenu': 'PopupMenu PopupMenuManager PopupMenuItem PopupSeparatorMenuItem PopupSwitchMenuItem',
    'boxpointer': 'PopupAnimation',
    'main': 'modalCount actionMode layoutManager overview panel notify sessionMode',
    'status/keyboard': 'getInputSourceManager',
    'dialog': 'MessageDialogContent',
    'modalDialog': 'ModalDialog',
    'panelMenu': 'Button',
}
for module, names in exports.items():
    source = (ui / (module + '.js')).read_text()
    for name in names.split():
        if not re.search(rf'^export (?:class|function|const|let|var) {name}\b', source, re.M):
            raise SystemExit(f'GNOME {version}: check {module}.{name}')
layout = (ui / 'layout.js').read_text()
if 'addTopChrome(' not in layout or ('affectsInputRegion:' in layout) != (version < 50):
    raise SystemExit(f'GNOME {version}: check menu anchor options')
popup = (ui / 'popupMenu.js').read_text()
if 'this._grab = Main.pushModal(' not in popup or 'this.activeMenu = menu' not in popup:
    raise SystemExit(f'GNOME {version}: review PopupMenuManager grab handling')
print(f'GNOME {version} Shell source checks passed')
