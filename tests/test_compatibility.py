import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from profiles import select, shell_version


class Profiles(unittest.TestCase):
    def test_allowed_sessions(self):
        for release, version, name in [('20.04', '3.36', 'Legacy'), ('22.04', '42', 'Transitional'),
                                       ('24.04', '46', 'Modern'), ('26.04', '50', 'Modern')]:
            self.assertEqual(shell_version('GNOME Shell ' + version + '.8'), version)
            for session in ('wayland', 'x11'):
                args = ('ubuntu', release, version, session, 'seat0')
                if (release, session) in [('20.04', 'wayland'), ('26.04', 'x11')]:
                    self.assertRaises(ValueError, select, *args)
                else:
                    self.assertEqual(select(*args)['profile'], name)

    def test_refuse_unknown_system(self):
        for args in [('ubuntu', '24.04', '50', 'wayland', 'seat0'),
                     ('ubuntu', '26.10', '51', 'wayland', 'seat0'),
                     ('ubuntu', '22.04', '42', 'x11', 'seat1'),
                     ('debian', '22.04', '42', 'x11', 'seat0')]:
            self.assertRaises(ValueError, select, *args)
        self.assertEqual(shell_version('GNOME Shell 46beta'), '')
