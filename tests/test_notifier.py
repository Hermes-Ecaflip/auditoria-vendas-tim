"""Aviso do Windows ao terminar a auditoria (sem mostrar nada: a API do Windows é simulada ou não é chamada)."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "desktop"))

import notifier  # noqa: E402


class NotifierTests(unittest.TestCase):
    def setUp(self):
        self.addCleanup(setattr, notifier, "_current", None)

    def notify(self, front):
        with mock.patch.object(notifier.sys, "platform", "win32"), mock.patch.object(notifier, "is_in_front", return_value=front), \
                mock.patch.object(notifier, "flash") as flash, mock.patch.object(notifier, "_Notification") as balloon:
            return notifier.notify(10, " Auditoria\nconcluída ", "x" * 999, print), flash, balloon

    def test_background_app_flashes_and_notifies_within_windows_limits(self):
        shown, flash, balloon = self.notify(front=False)
        self.assertTrue(shown)
        flash.assert_called_once_with(10)
        title, message, _ = balloon.call_args.args
        self.assertEqual(title, "Auditoria concluída")
        self.assertLess(len(message), 256)

    def test_app_in_front_is_not_interrupted(self):
        shown, flash, balloon = self.notify(front=True)
        self.assertFalse(shown)
        flash.assert_not_called()
        balloon.assert_not_called()

    def test_new_notice_replaces_the_previous_one(self):
        previous = notifier._current = mock.Mock()
        self.notify(front=False)
        previous.close.assert_called_once()

    def test_outside_windows_does_nothing(self):
        self.assertFalse(notifier.notify(10, "a", "b", print))

    def test_window_is_never_raised_through_pywebview(self):
        # window.on_top a partir de outra linha de execução já travou o app com a janela presa no topo.
        self.assertNotIn(".on_top", (ROOT / "desktop" / "launcher.py").read_text(encoding="utf-8"))

    def test_notice_is_silent_and_bundled(self):
        self.assertIn("NIIF_NOSOUND", (ROOT / "desktop" / "notifier.py").read_text(encoding="utf-8"))
        self.assertIn('"--hidden-import", "notifier"', (ROOT / "desktop" / "build-windows.ps1").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
