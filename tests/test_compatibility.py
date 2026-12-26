import io
import sys
import tempfile
import unittest
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import check_environment as check
import profiles


class Profiles(unittest.TestCase):
    def test_release_is_diagnostic_only(self):
        for release in ('20.04', '22.04', '24.04', '24.10', '25.04', '25.10', '26.04', '26.10', ''):
            for version, expected in [('3.36.9', 'Legacy'), ('42.9', 'Transitional')] + [
                    (f'{major}.2.1', 'Modern') for major in range(45, 52)]:
                with self.subTest(release=release, version=version):
                    session = 'x11' if expected == 'Legacy' else 'wayland'
                    with patch.object(check, 'detect_distribution', return_value=('ubuntu', release)), \
                            patch.object(check, 'detect_gnome_version', return_value=version), \
                            patch.object(check, 'detect_session', return_value=(session, 'seat0')), \
                            patch.object(check, 'check_components'), patch.object(check, 'simulate_install') as apt, \
                            patch.object(sys, 'argv', ['check', '--target']), redirect_stdout(io.StringIO()) as out:
                        self.assertEqual(check.main(), 0)
                        name, *packages = out.getvalue().split()
                        self.assertEqual(name, expected)
                        apt.assert_called_once_with(packages)

    def test_versions(self):
        for raw, target in [('3.36.9', '3.36'), ('42', '42'), ('47.2', '47'), ('51.1.3', '51')]:
            with patch.object(profiles, 'command', return_value='GNOME Shell ' + raw):
                self.assertEqual(profiles.detect_gnome_version(), raw)
                self.assertEqual(profiles.shell_version(raw), target)
        for version in ('', '3.360', '3.38', '43', '44', '46beta', '47.', '51.rc', '52', '52.1'):
            self.assertRaises(ValueError, profiles.select_gnome_profile, version)

    def test_distribution(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'os-release'
            path.write_text('ID="ubuntu"\nVERSION_ID="24.10"\n')
            self.assertEqual(profiles.detect_distribution(path), ('ubuntu', '24.10'))
        with patch.object(check, 'detect_distribution', return_value=('debian', '24.04')), \
                patch.object(check, 'detect_gnome_version') as version, \
                patch.object(sys, 'argv', ['check', '--target']), redirect_stderr(io.StringIO()) as err:
            self.assertEqual(check.main(), 1)
            self.assertIn('debian', err.getvalue())
            version.assert_not_called()

    def test_packages(self):
        base = ['acl', 'kmod', 'gjs', 'python3-evdev', 'python3-gi', 'gir1.2-gudev-1.0', 'gcc', 'pkg-config', 'libgtk-3-dev', 'libglib2.0-bin']
        self.assertEqual(profiles.get_distribution_dependencies('ubuntu', 'Legacy'),
                         base + ['gir1.2-gtk-3.0'])
        for name in ('Transitional', 'Modern'):
            self.assertEqual(profiles.get_distribution_dependencies('ubuntu', name),
                             base + ['gir1.2-gtk-4.0', 'gir1.2-adw-1'])
        self.assertRaises(ValueError, profiles.get_distribution_dependencies, 'fedora', 'Legacy')

    def test_session_matrix(self):
        for version in ['3.36', '42'] + list(map(str, range(45, 52))):
            profile = profiles.select_gnome_profile(version)
            for session in ('x11', 'wayland', 'tty'):
                allowed = (session == 'wayland' and version != '3.36' or
                           session == 'x11' and version not in ('50', '51'))
                args = (profile, version, session)
                if allowed:
                    profiles.check_session(*args, 'seat0')
                else:
                    self.assertRaises(ValueError, profiles.check_session, *args, 'seat0')
                self.assertRaises(ValueError, profiles.check_session, *args, 'seat1')

    def test_inactive_or_remote(self):
        for active, remote in [('no', 'no'), ('yes', 'yes'), ('', '')]:
            with patch.object(profiles, 'command', side_effect=['2', active, remote]):
                self.assertRaises(ValueError, profiles.detect_session)

    def test_missing_dependency(self):
        with patch.object(check.subprocess, 'run') as run:
            run.return_value.returncode = 100
            run.return_value.stderr = 'Package python3-evdev unavailable'
            with self.assertRaisesRegex(ValueError, 'python3-evdev'):
                check.simulate_install(['python3-evdev'])
            self.assertIn('-s', run.call_args.args[0])

    def test_update_requires_installed_packages(self):
        with patch.object(check, 'detect_distribution', return_value=('ubuntu', '24.04')), \
                patch.object(check, 'detect_gnome_version', return_value='47.2'), \
                patch.object(check, 'detect_session', return_value=('wayland', 'seat0')), \
                patch.object(check, 'check_components'), patch.object(check, 'command', return_value=''), \
                patch.object(sys, 'argv', ['check', '--target', '--update']), redirect_stderr(io.StringIO()) as err:
            self.assertEqual(check.main(), 1)
            self.assertIn('install.sh', err.getvalue())
            self.assertIn('gir1.2-adw-1', err.getvalue())

    def test_components(self):
        with patch.object(check, 'command') as command, patch.object(check.Path, 'is_char_device', return_value=True):
            for systemd, bus, running, reason in [
                    ('inactive', 'bus', 's "46.0"', 'logind'),
                    ('active', '', 's "46.0"', 'D-Bus'),
                    ('active', 'bus', '', 'GNOME Shell'),
                    ('active', 'bus', 's "47.0"', 'differ')]:
                command.side_effect = [systemd, bus, running]
                with self.assertRaisesRegex(ValueError, reason):
                    check.check_components('46.1', {})
