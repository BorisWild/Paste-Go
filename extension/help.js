import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import {ModalDialog} from 'resource:///org/gnome/shell/ui/modalDialog.js';

const COMMANDS = [
    ['Paste', 'Ctrl+V'],
    ['Paste & Enter', 'Ctrl+V, then Enter'],
    ['Chat Paste & Go', 'Ctrl+V, then Ctrl+Enter'],
    ['Terminal Paste', 'Ctrl+Shift+V'],
    ['Terminal Paste & Enter', 'Ctrl+Shift+V, then Enter'],
];

function wrappedLabel(text) {
    const label = new St.Label({text});
    label.clutter_text.line_wrap = true;
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return label;
}

export function createHelpDialog(translate, version) {
    const dialog = new ModalDialog({styleClass: 'pastego-help', shouldFadeOut: false});
    dialog.contentLayout.add_child(new Dialog.MessageDialogContent({
        title: translate('PasteGo Help'),
        description: translate('Hold the right mouse button to open the paste menu.'),
    }));

    const body = new St.BoxLayout({style_class: 'pastego-help-body', vertical: true});
    dialog.contentLayout.add_child(new St.ScrollView({
        style_class: 'pastego-help-scroll',
        child: body,
        hscrollbar_policy: St.PolicyType.NEVER,
        vscrollbar_policy: St.PolicyType.AUTOMATIC,
    }));

    const commands = new St.BoxLayout({style_class: 'pastego-help-commands', vertical: true});
    body.add_child(commands);
    for (const [command, shortcut] of COMMANDS) {
        const row = new St.BoxLayout({style_class: 'pastego-help-command'});
        const label = wrappedLabel(translate(command));
        label.x_expand = true;
        row.add_child(label);
        row.add_child(new St.Label({text: translate(shortcut), style_class: 'pastego-help-shortcut'}));
        commands.add_child(row);
    }

    body.add_child(wrappedLabel(translate('Use Terminal commands in terminals. Chat Paste & Go sends a message ' +
        'in apps that use Ctrl+Enter to send.')));
    body.add_child(wrappedLabel(translate('Delay after paste sets the wait before Enter or Ctrl+Enter. ' +
        'For multiline text and control characters, review the paste before choosing Send Enter or Send Ctrl+Enter. ' +
        '“Don’t ask again” skips the initial prompt for plain multiline text.')));

    const credits = new St.BoxLayout({style_class: 'pastego-help-credits', vertical: true});
    credits.add_child(new St.Label({text: `${translate('Version %s', version)} · 2026`}));
    credits.add_child(new St.Label({text: translate('Created by BorisWild and Codex (OpenAI)')}));
    credits.add_child(new St.Label({text: 'boriswild@gmail.com'}));
    dialog.contentLayout.add_child(credits);

    dialog.setButtons([
        {label: translate('Close'), key: Clutter.KEY_Escape, action: () => dialog.close(), default: true},
    ]);
    return dialog;
}
