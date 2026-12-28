import {verticalLayout} from './compat.js';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import {ModalDialog} from 'resource:///org/gnome/shell/ui/modalDialog.js';

const COMMANDS = [
    ['Copy', 'PRIMARY → CLIPBOARD'],
    ['Paste', 'Ctrl+V'],
    ['Paste & Enter', 'Ctrl+V, then Enter'],
    ['Chat Paste', 'Ctrl+V, then Ctrl+Enter'],
    ['Sudo Paste', 'Password, then Enter'],
    ['Terminal Paste', 'Ctrl+Shift+V, then Enter'],
];

function wrappedLabel(text) {
    const label = new St.Label({text});
    label.clutter_text.line_wrap = true;
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return label;
}

export function createHelpDialog(translate, version) {
    const vertical = verticalLayout();
    const dialog = new ModalDialog({styleClass: 'pastego-help', shouldFadeOut: false});
    dialog.contentLayout.add_child(new Dialog.MessageDialogContent({
        title: translate('Copy. Paste. Go!'),
        description: translate('Hold the right mouse button, press and hold the bottom-right corner of the touchpad, or rest two fingers on it without pressing.'),
    }));

    const body = new St.BoxLayout({style_class: 'pastego-help-body', ...vertical});
    dialog.contentLayout.add_child(new St.ScrollView({
        style_class: 'pastego-help-scroll',
        child: body,
        hscrollbar_policy: St.PolicyType.NEVER,
        vscrollbar_policy: St.PolicyType.AUTOMATIC,
    }));

    const commands = new St.BoxLayout({style_class: 'pastego-help-commands', ...vertical});
    body.add_child(commands);
    for (const [command, shortcut] of COMMANDS) {
        const row = new St.BoxLayout({style_class: 'pastego-help-command'});
        const label = wrappedLabel(translate(command));
        label.x_expand = true;
        row.add_child(label);
        row.add_child(new St.Label({text: translate(shortcut), style_class: 'pastego-help-shortcut'}));
        commands.add_child(row);
    }

    body.add_child(wrappedLabel(translate('Copy uses the system text selection, which may come from another window.')));
    body.add_child(wrappedLabel(translate('Use the Terminal options in terminal windows. Chat Paste pastes and sends messages in apps that support Ctrl+Enter.')));
    body.add_child(wrappedLabel(translate('Set your sudo password from the top bar menu. Use only at a password prompt.')));
    //body.add_child(wrappedLabel(translate('Delay after paste sets the wait before Enter or Ctrl+Enter.')));
    body.add_child(wrappedLabel(translate('Use Paste or Chat Paste for images. The destination app must support pasting images.')));

    const credits = new St.BoxLayout({style_class: 'pastego-help-credits', ...vertical});
    credits.add_child(new St.Label({text: `${translate('Version %s', version)} · 2026`}));
    credits.add_child(new St.Label({text: translate('Created by BorisWild and Codex')}));
    credits.add_child(new St.Label({text: 'boriswild@gmail.com'}));
    dialog.contentLayout.add_child(credits);

    dialog.setButtons([
        {label: translate('Close'), key: Clutter.KEY_Escape, action: () => dialog.close(), default: true},
    ]);
    return dialog;
}
