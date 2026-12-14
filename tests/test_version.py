"""Garante uma única versão em README, instalador, cache da interface e APIs."""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from check_version import check  # noqa: E402


class VersionTests(unittest.TestCase):
    def test_all_version_references_match(self):
        self.assertEqual(check(), [])

    def test_tag_must_match_version(self):
        version = (ROOT / "VERSION").read_text(encoding="utf-8").strip()
        self.assertEqual(check("v" + version), [])
        self.assertTrue(check("v0.0.1"))


if __name__ == "__main__":
    unittest.main()
