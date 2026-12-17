# Paste & Go

Paste & Go adds a mouse-driven paste menu to Ubuntu 24.04 LTS with GNOME Shell 46. Run commands in a terminal, send chat messages, or search the web in one step.

Copy text or an image, hold the right mouse button, and choose an action from the menu. By default, the menu opens after 300 ms. A quick right-click works as usual in the app.

![Paste & Go menu in a terminal with the ubuntu@honeypot prompt](assets/pastego-terminal.png)

## Features

- Paste and run a terminal command in one step.
- Paste and send a chat message.
- Paste a search query or open a copied address in your browser.
- Use the menu with your mouse. Adjust how long you hold the button and how long Paste & Go waits after pasting.
- Works offline with no user data collection.

## Menu actions

| Menu item | Keys sent to the app |
|---|---|
| Paste | `Ctrl+V` |
| Paste & Enter | `Ctrl+V`, then `Enter` |
| Chat Paste | `Ctrl+V`, then `Ctrl+Enter` |
| Terminal Paste | `Ctrl+Shift+V`, then `Enter` |

Use **Paste** or **Chat Paste** for screenshots and other images in apps that support image pasting. Text, including multiple lines and tabs, must be under 1 MiB. The limit applies only to text.

**Copy. Paste. Go.**

## Install

Open a terminal in your local GNOME session and run this command from the project folder using your regular account. The script asks for `sudo` to install dependencies and the system service.

```bash
./scripts/install.sh
```

Log out and back in to load the extension. A clipboard icon will appear in the top bar. Open its menu to find the **Paste & Go** switch and **Settings**. A red dot on the icon means the mouse gesture is off. To check the input device status, open **Settings → Input Service**.

### Update

Run this command from the project folder to update the extension with your existing settings. It runs under your regular account.

```bash
./scripts/update.sh
```

If the system input service has also changed, run `./scripts/install.sh` from the project folder.

Restart GNOME Shell or log out and back in to load the update. To check your session type, run `echo "$XDG_SESSION_TYPE"`.

- **X11.** Press `Alt+F2` to open the GNOME command dialog, type `r`, and press `Enter`. GNOME Shell reloads the extension while your apps stay open.
- **Wayland.** Choose **Log Out**, then log back in.

### Check status or uninstall

Check whether the extension and the input service are running.

```bash
./scripts/status.sh
```

Uninstall Paste & Go.

```bash
./scripts/uninstall.sh
```

To turn off mouse capture immediately, run the following command in a terminal or a text console (TTY). The service stays stopped until you start it again or reboot.

```bash
sudo systemctl stop pastego.service
```

### Start the service and view logs

```bash
sudo systemctl start pastego.service
journalctl -u pastego.service -b
```

Turn on **Debug logging** in Settings for more detail about mouse gestures and paste actions. To watch new entries, run these commands in separate terminal tabs.

```bash
journalctl -b -u pastego.service -f
journalctl --user -b _COMM=gnome-shell -g '\[PasteGo\]' -f
```

## Devices and permissions

- **Input Service** runs under a dedicated system account called `pastego`. The udev rules give that account access to read supported USB and Bluetooth mice on the main local seat (`seat0`) and to write to `/dev/uinput`. The service checks each device's capabilities before taking exclusive control with `EVIOCGRAB`. Touchpads, input devices that expose keyboard keys alongside mouse buttons, and the virtual pointer created by Paste & Go are excluded. The service runs without membership in the `input` group or additional Linux capabilities.
- **GNOME Shell extension** runs in your desktop session. It shows the menu, checks the clipboard formats and the focused window, and sends shortcuts using GNOME's virtual keyboard. The destination app reads the clipboard directly. Paste & Go leaves the clipboard intact and keeps its contents out of the logs.
- The system D-Bus policy allows requests from the user who installed Paste & Go. The service checks that the user has an active local session through logind. The extension renews permission to capture the mouse every 900 ms. The service releases the mouse when you disable the extension, lock the screen, or log out, or when the client disconnects. If the client stops responding, the permission expires in about three seconds. If the service crashes, the operating system closes its open device connections and releases the mouse.
- With **Automatic** selected, Paste & Go captures one supported mouse. Use **Physical mouse** in Settings to select a specific device. If you unplug it, the service waits for it to reconnect. For a USB mouse without a unique device ID, the selection is tied to the USB port.

## Tests

```bash
/usr/bin/python3 -m unittest discover -s tests -v
glib-compile-schemas --strict --dry-run extension/schemas
systemd-analyze verify systemd/pastego.service
udevadm verify systemd/71-pastego.rules
```

Automated tests use simulated events and mock devices to check gestures and service behavior. The [desktop test checklist (Russian)](tests/manual-checklist.md) covers a physical mouse, application behavior, screen locking, and both X11 and Wayland.

---

License: [GPL-3.0-only](LICENSE).
