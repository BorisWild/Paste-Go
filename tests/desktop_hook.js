        // Test archive only. Drive the real menu and virtual keyboard on a private display.
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            if (!this._indicator)
                return GLib.SOURCE_REMOVE;
            const path = GLib.build_filenamev([GLib.get_home_dir(), 'action']);
            if (Main.layoutManager._startingUp)
                return GLib.SOURCE_CONTINUE;
            if (Main.overview.visible) {
                Main.overview.hide();
                return GLib.SOURCE_CONTINUE;
            }
            if (!GLib.file_test(path, GLib.FileTest.EXISTS))
                return GLib.SOURCE_CONTINUE;
            const focused = global.display.get_focus_window();
            const title = 'PasteGo isolated input test';
            if (!focused || focused.get_title() !== title) {
                const target = global.get_window_actors().map(actor => actor.meta_window)
                    .find(window => window && window.get_title() === title);
                if (target)
                    target.activate(global.display.get_current_time_roundtrip());
                return GLib.SOURCE_CONTINUE;
            }
            const data = GLib.file_get_contents(path)[1];
            const label = typeof TextDecoder === 'undefined'
                ? imports.byteArray.toString(data) : new TextDecoder().decode(data);
            if (!this._menu._items.has(label))
                return GLib.SOURCE_CONTINUE;
            this._gesture();
            if (this._menu.isOpen && this._target === focused) {
                GLib.unlink(path);
                this._menu._items.get(label).activate(null);
            }
            return GLib.SOURCE_CONTINUE;
        });
