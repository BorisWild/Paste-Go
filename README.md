# Paste & Go

Paste & Go adds a copy and paste menu for mice and touchpads to Ubuntu Desktop with GNOME Shell. Run commands in a terminal, send chat messages, or search the web in one step.

Copy text or an image, hold the right mouse button, and choose an action from the menu. By default, the menu opens after 300 ms. A quick right-click works as usual in the app.

![Paste & Go menu in a terminal with the ubuntu@honeypot prompt](assets/pastego-terminal.png)

## Features

- Paste and run a terminal command in one step.
- Paste and send a chat message.
- Paste a search query or open a copied address in your browser.
- Works offline with no user data collection.



## Menu actions

| Menu item | Keys sent to the app |
|---|---|
| Copy | No keys (`PRIMARY` → `CLIPBOARD`) |
| Paste | `Ctrl+V` |
| Paste & Enter | `Ctrl+V`, then `Enter` |
| Chat Paste | `Ctrl+V`, then `Ctrl+Enter` |
| Sudo paste ↵ | type password → `Enter` |
| Terminal Paste | `Ctrl+Shift+V`, then `Enter` |

Select text and choose **Copy** to put the system selection (`PRIMARY`) on the clipboard without sending keystrokes, even in a terminal. Some apps do not publish selections, so `PRIMARY` may still contain text from another window. If no readable text is available, the clipboard stays unchanged. Copy supports text only.

Use **Paste** or **Chat Paste** for screenshots and other images in apps that support image pasting. Text, including multiple lines and tabs, must be under 1 MiB. The limit applies only to text.

### sudo password

Enable Paste-Go and choose **Set sudo password** from its top bar menu. Type the password manually and click **Save**. Use the same menu to change or delete it. Cancelling a change keeps the previous password. The masked field accepts up to 1024 characters from a single standard US or Russian layout. Copy and paste are disabled in this field.

**Sudo paste ↵** types the password immediately into the selected window and presses Enter after the configured delay. Check that the application is prompting for a password. A shell command line can record the password in history. Select the matching layout, turn off Caps Lock, release modifiers and keep the intended field focused.

A separate process, `pastego-secret`, keeps the password in RAM locked against swapping and excluded from dumps. The extension requests one keystroke at a time through private pipes. Screen lock, logout, disabling Paste-Go, a broken pipe and normal sleep or hibernation through logind clear the password. Set it again afterwards. Ordinary menu actions remain available if memory protection fails.

Other X11 applications may intercept keystrokes. A compromised GNOME Shell or keystroke recipient can reconstruct the password during input. Privileged access, forced hibernation bypassing logind and expiry of the system sleep delay remain risks.

**Copy. Paste. Go.**

## Supported Distributions

Only Ubuntu Desktop (`ID=ubuntu`) with an active local GNOME session on `seat0` is supported. The Ubuntu release is shown for diagnostics. Shell version and session determine the profile, including on interim Ubuntu releases.

Run `./scripts/check-compatibility.sh` without sudo. It checks logind, the running Shell on D-Bus, uinput and apt dependency resolution without grabbing devices. Device details may be unavailable until dependencies are installed.

## GNOME Shell Compatibility

| Profile | GNOME Shell | Sessions | Preferences |
|---|---|---|---|
| Legacy | 3.36 | X11 | GTK 3 |
| Transitional | 42 | X11, Wayland | GTK 4 |
| Modern | 45–49 | Wayland, X11 where available | GTK 4 |
| Modern | 50–51 | Wayland | GTK 4 |

## Tested Environments

All profiles remain **Experimental**. The current Modern bundle passed isolated X11 and Wayland tests on GNOME 46. Earlier VM runs covered Ubuntu 20.04, 22.04, 24.04 and 26.04. Shell 45, 47–49 and 51 have static API checks only. See [test details](tests/compatibility.md).

**Experimental** means a build is available with incomplete desktop coverage. **Tested** requires the desktop checklist in a VM. **Verified** also requires physical device tests. **Unsupported** prevents installation.

After upgrading Ubuntu, rerun `./scripts/install.sh` and log in again. The UUID and GSettings keys stay the same. Uninstalling first resets preferences. If installation reports missing python3-evdev, check that Ubuntu Universe is enabled and refresh the apt index.

## Install

Open a terminal in your local GNOME session and run this command from the project folder using your regular account. The script asks for `sudo` to install dependencies and the system service.

```bash
./scripts/install.sh
```

Log out and back in to load the extension. A clipboard icon will appear in the top bar. Open its menu to find the **Paste & Go** switch and **Settings**. A red dot on the icon means gestures are off. To check the input device status, open **Settings → Input Service**.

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

Uninstall Paste-Go.

```bash
./scripts/uninstall.sh
```

To turn off input capture immediately, run the following command in a terminal or a text console (TTY). The service stays stopped until you start it again or reboot.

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

- **Input Service** runs under a dedicated system account called `pastego`. The udev rules give that account access to read supported USB and Bluetooth mice and touchpads on the main local seat (`seat0`) and to write to `/dev/uinput`. The service checks each device's capabilities before taking exclusive control with `EVIOCGRAB`. Input devices that expose keyboard keys alongside mouse buttons, and virtual devices created by Paste & Go are excluded. The service runs without membership in the `input` group or additional Linux capabilities.
- **GNOME Shell extension** runs in your desktop session. It shows the menu, checks the clipboard formats and the focused window, and sends shortcuts using GNOME's virtual keyboard. The destination app reads the clipboard directly. Only **Copy** writes to the clipboard. Clipboard contents stay out of the logs.
- The system D-Bus policy allows requests from the user who installed Paste & Go. The service checks that the user has an active local session through logind. The extension renews permission to capture devices every 900 ms. The service releases the devices when you disable the extension, lock the screen, or log out, or when the client disconnects. If the client stops responding, the permission expires in about three seconds. If the service crashes, the operating system closes its open device connections and releases the devices.
- With **Automatic** selected, Paste & Go captures one supported mouse. Use **Physical mouse** in Settings to select a specific device. If you unplug it, the service waits for it to reconnect. For a USB mouse without a unique device ID, the selection is tied to the USB port.

## Touchpad

Both gestures are on by default. Switch them independently in **Settings → Touchpad**.

- **Hold the bottom-right corner** by physically pressing it. A short click goes to the application.
- **Hold two fingers still** without pressing. The two-finger gesture uses a minimum of 300 ms. Move immediately to scroll. Lift both fingers before starting another hold.

The service selects one compatible multitouch protocol B touchpad on I²C, PS/2, USB or Bluetooth. Corner holds require button areas or a dedicated right button and relay events through a virtual touchpad. If the corner or relay is unavailable, the status shows “two-finger hold only” when that gesture is enabled. Disabling the corner makes monitoring read-only. Disabling both closes the device. Run `./scripts/status.sh` to check the status.

A single-touch pad exposed only as a PS/2 mouse keeps its normal system behaviour. PasteGo gestures require Type B. The GNOME setting to disable the pad when an external mouse is connected applies to both gestures. Older services provide basic status until you run the full installer.

## Tests

The installer builds `pastego-secret` locally using `gcc`, `pkg-config` and `libgtk-3-dev`. Extension ZIPs depend on the build machine’s architecture and system libraries.

Run `python3 scripts/build-extension.py --all` for all three extension archives or `python3 scripts/build-extension.py --profile Modern` for one profile. The files in `dist/` are `pastego-legacy.zip`, `pastego-transitional.zip` and `pastego-modern.zip`. Run `python3 scripts/package.py` for `Paste-Go-Ubuntu.zip`, which includes the installer and Input Service sources.

```bash
/usr/bin/python3 -m unittest discover -s tests -v
bash tests/test_bundles.sh
gjs -m tests/test_touchpad_mode.js
glib-compile-schemas --strict --dry-run extension/schemas
systemd-analyze verify systemd/pastego.service
udevadm verify systemd/71-pastego.rules
```

Automated tests use simulated events and mock devices to check gestures and service behavior. The [desktop test checklist (Russian)](tests/manual-checklist.md) covers a physical mouse, a touchpad, application behavior, screen locking, and both X11 and Wayland.

---

License: [GPL-3.0-only](LICENSE).
