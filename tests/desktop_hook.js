        // Test archive only. Drive the real menu and virtual keyboard on a private display.
        let editorStage = 0;
        let previousPastes = 0;
        let copying = false;
        let lastState = null;
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            if (!this._indicator)
                return GLib.SOURCE_REMOVE;
            const path = GLib.build_filenamev([GLib.get_home_dir(), 'action']);
            if (copying) {
                if (!this._keyboard._action) {
                    copying = false;
                    GLib.unlink(path);
                }
                return GLib.SOURCE_CONTINUE;
            }
            if (!GLib.file_test(path, GLib.FileTest.EXISTS))
                return GLib.SOURCE_CONTINUE;
            const data = GLib.file_get_contents(path)[1];
            const label = typeof TextDecoder === 'undefined'
                ? imports.byteArray.toString(data) : new TextDecoder().decode(data);
            // Simulate the session-mode transition inside the private Shell only.
            if (label === 'lock' || label === 'unlock') {
                GLib.unlink(path);
                if (label === 'lock')
                    Main.sessionMode.pushMode('unlock-dialog');
                else
                    Main.sessionMode.popMode('unlock-dialog');
                return GLib.SOURCE_CONTINUE;
            }
            const focused = global.display.get_focus_window();
            if (label === 'Sudo paste') {
                if (editorStage === 0) {
                    const item = this._secret.available ? this._changePassword : this._setPassword;
                    if (!item.visible || this._secret.available !== (previousPastes > 0))
                        throw new Error('Unexpected password menu state');
                    item.activate(null);
                    editorStage = 1;
                    return GLib.SOURCE_CONTINUE;
                }
                if (editorStage === 1) {
                    const editor = global.get_window_actors().map(actor => actor.meta_window)
                        .find(window => window && window.get_title() === 'sudo password');
                    if (editor && editor !== focused)
                        Main.activateWindow(editor, global.get_current_time());
                    else if (editor) {
                        // Test strings from paste_smoke.py, driven through the native editor.
                        if (previousPastes === 1) {
                            // Discard the replacement, then paste the original again.
                            this._keyboard._press([30], 'notify_key');
                            this._keyboard._press([1], 'notify_key');
                            editorStage = 2;
                            return GLib.SOURCE_CONTINUE;
                        }
                        const ru = previousPastes === 2;
                        const codes = ru ? [[42, 41], [39], [4], [42, 4], [42, 53], [42, 43]] :
                            [[42, 20], [18], [6], [20], [42, 2], [42, 3], [42, 4], [42, 12], [42, 13]];
                        for (const keys of [...codes, [28]])
                            this._keyboard._press(keys, 'notify_key');
                        editorStage = 2;
                    }
                    return GLib.SOURCE_CONTINUE;
                }
                if (!this._secret.available)
                    return GLib.SOURCE_CONTINUE;
            }
            const title = 'PasteGo isolated input test';
            const target = global.get_window_actors().map(actor => actor.meta_window)
                .find(window => window && window.get_title() === title);
            const state = `mapped=${!!target}, shellFocus=${!!target && target === focused}, ` +
                `overview=${Main.overview.visible}, modals=${Main.modalCount}, mode=${Main.actionMode}`;
            if (state !== lastState) {
                GLib.file_set_contents(GLib.build_filenamev([GLib.get_home_dir(), 'shell-state']), state);
                lastState = state;
            }
            if (Main.overview.visible) {
                Main.overview.hide();
                return GLib.SOURCE_CONTINUE;
            }
            if (!target || target !== focused) {
                if (target)
                    Main.activateWindow(target, global.get_current_time());
                return GLib.SOURCE_CONTINUE;
            }
            if (!this._menu._items.has(label))
                return GLib.SOURCE_CONTINUE;
            // Wait for the compositor to see the GTK clipboard before opening the menu.
            const formats = global.display.get_selection()
                .get_mimetypes(label === 'Copy' ? Meta.SelectionType.SELECTION_PRIMARY
                    : Meta.SelectionType.SELECTION_CLIPBOARD) || [];
            if (!formats.length)
                return GLib.SOURCE_CONTINUE;
            this._gesture();
            if (this._menu.isOpen && this._target === focused) {
                if (!this._menu._items.get(label).visible)
                    throw new Error('Missing menu item');
                if (label === 'Sudo paste')
                    previousPastes++;
                editorStage = 0;
                copying = label === 'Copy';
                if (!copying)
                    GLib.unlink(path);
                this._menu._items.get(label).activate(null);
            }
            return GLib.SOURCE_CONTINUE;
        });
