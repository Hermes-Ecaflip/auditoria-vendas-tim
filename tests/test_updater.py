"""Atualização automática (desktop/updater.py): escolha da versão, download conferido e proteção contra falhas."""
from __future__ import annotations

import hashlib
import io
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "desktop"))

import updater  # noqa: E402

PAYLOAD = b"instalador ficticio " * 5000
SHA = hashlib.sha256(PAYLOAD).hexdigest()


def release(version="v1.3.0", **asset):
    item = {"name": updater.INSTALLER_NAME, "state": "uploaded", "size": len(PAYLOAD), "digest": "sha256:" + SHA,
            "browser_download_url": updater.DOWNLOAD_PREFIX + version + "/" + updater.INSTALLER_NAME, **asset}
    return {"tag_name": version, "draft": False, "prerelease": False, "assets": [item]}


class Response(io.BytesIO):
    status = 200


class FakeGitHub:
    def __init__(self, latest, payload=PAYLOAD, ranges=True):
        self.latest, self.payload, self.ranges, self.calls = latest, payload, ranges, []

    def __call__(self, url, headers=None, timeout=30):
        self.calls.append((url, dict(headers or {})))
        if url == updater.LATEST_URL:
            return Response(json.dumps(self.latest).encode())
        start = re.match(r"bytes=(\d+)-", (headers or {}).get("Range", ""))
        if start and self.ranges:
            response = Response(self.payload[int(start[1]):])
            response.status = 206
            return response
        return Response(self.payload)


class UpdaterTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)
        self.page = ROOT / "desktop" / "atualizando.html"

    def ready(self, **state):
        updater.installer_path(self.data, "1.3.0").parent.mkdir(parents=True, exist_ok=True)
        updater.installer_path(self.data, "1.3.0").write_bytes(PAYLOAD)
        updater.write_state(self.data, {"version": "1.3.0", "sha256": SHA, "attempts": 0, **state})

    def test_only_a_newer_well_formed_version_updates(self):
        self.assertTrue(updater.is_newer("v1.2.10", "1.2.9"))
        for candidate in ("1.2.9", "1.2.8", "", None, "1.3", "v1.3.0-beta", "abc"):
            self.assertFalse(updater.is_newer(candidate, "1.2.9"), candidate)
        self.assertFalse(updater.is_newer("1.3.0", ""))

    def test_release_needs_official_url_digest_and_final_publication(self):
        self.assertEqual(updater.select_release(release(), "1.2.9")["version"], "1.3.0")
        for bad in (release(digest=None), release(digest="md5:1"), release(size=0), release(state="new"), release(name="outro.exe"),
                    release(browser_download_url="https://example.com/TelecelBothSetup.exe"),
                    release(browser_download_url="http://github.com/x"), {**release(), "draft": True}, {**release(), "prerelease": True}, {}, []):
            self.assertIsNone(updater.select_release(bad, "1.2.9"))

    def test_download_is_verified_and_waits_for_the_next_opening(self):
        github = FakeGitHub(release())
        self.assertIn("próxima abertura", updater.check_and_download("1.2.9", self.data, github))
        self.assertEqual(updater.installer_path(self.data, "1.3.0").read_bytes(), PAYLOAD)
        self.assertEqual(updater.read_state(self.data)["attempts"], 0)
        # Já baixada: não baixa de novo.
        self.assertIn("já baixada", updater.check_and_download("1.2.9", self.data, github))
        self.assertEqual(sum(url != updater.LATEST_URL for url, _ in github.calls), 1)
        self.assertEqual(updater.check_and_download("1.3.0", self.data, github), "sem versão nova")

    def test_download_resumes_and_survives_a_server_without_ranges(self):
        for ranges in (True, False):
            partial = updater.installer_path(self.data, "1.3.0").with_name("TelecelBothSetup-1.3.0.exe.part")
            partial.parent.mkdir(parents=True, exist_ok=True)
            partial.write_bytes(PAYLOAD[:1000])
            github = FakeGitHub(release(), ranges=ranges)
            path = updater.download(updater.select_release(release(), "1.2.9"), self.data, github)
            self.assertEqual(github.calls[0][1], {"Range": "bytes=1000-"})
            self.assertEqual(path.read_bytes(), PAYLOAD)
            path.unlink()

    def test_corrupted_or_incomplete_download_is_never_installed(self):
        info = updater.select_release(release(), "1.2.9")
        with self.assertRaises(ValueError):
            updater.download(info, self.data, FakeGitHub(release(), payload=b"x" * len(PAYLOAD)))
        with self.assertRaises(OSError):
            updater.download(info, self.data, FakeGitHub(release(), payload=PAYLOAD[:-5]))
        with self.assertRaises(ValueError):
            updater.download(info, self.data, FakeGitHub(release(), payload=PAYLOAD * 2, ranges=False))
        self.assertFalse(updater.installer_path(self.data, "1.3.0").exists())
        self.assertEqual(updater.read_state(self.data), {})

    def test_plain_http_is_refused(self):
        with self.assertRaises(ValueError):
            updater._open("http://github.com/x")
        with self.assertRaises(ValueError):
            updater._HttpsOnly().redirect_request(None, None, 302, "", {}, "http://example.com/x")

    def test_pending_update_starts_silent_installer_with_splash(self):
        self.ready()
        with mock.patch.object(updater, "show_splash", return_value=77), mock.patch.object(updater, "_spawn", return_value=1) as spawn:
            self.assertTrue(updater.install_pending("1.2.9", self.data, self.page))
        arguments = spawn.call_args.args[0]
        self.assertEqual(arguments[0], str(updater.installer_path(self.data, "1.3.0")))
        self.assertIn("/VERYSILENT", arguments)
        self.assertIn("/AUTOUPDATE=1", arguments)
        self.assertEqual(updater.read_state(self.data), {"version": "1.3.0", "sha256": SHA, "attempts": 1, "splash": 77})

    def test_without_splash_the_installer_shows_its_own_progress(self):
        self.ready()
        with mock.patch.object(updater, "show_splash", side_effect=OSError), mock.patch.object(updater, "_spawn", return_value=1) as spawn:
            self.assertTrue(updater.install_pending("1.2.9", self.data, self.page))
        self.assertIn("/SILENT", spawn.call_args.args[0])

    def test_failed_update_never_blocks_the_app(self):
        with mock.patch.object(updater, "show_splash", return_value=0), mock.patch.object(updater, "_spawn", return_value=1) as spawn:
            self.assertFalse(updater.install_pending("1.2.9", self.data, self.page), "nada baixado")
            self.ready(attempts=updater.MAX_ATTEMPTS)
            self.assertFalse(updater.install_pending("1.2.9", self.data, self.page), "já falhou duas vezes")
            self.assertIn("já falhou", updater.check_and_download("1.2.9", self.data, FakeGitHub(release())))
            self.ready(sha256="0" * 64)
            self.assertFalse(updater.install_pending("1.2.9", self.data, self.page), "arquivo alterado")
            self.ready()
            self.assertFalse(updater.install_pending("1.3.0", self.data, self.page), "já atualizado")
            spawn.assert_not_called()
            spawn.side_effect = OSError
            self.assertFalse(updater.install_pending("1.2.9", self.data, self.page), "instalador não abriu")

    def test_finish_closes_splash_and_removes_the_installer(self):
        self.ready(attempts=1, splash=77)
        with mock.patch.object(updater, "close_splash") as close:
            self.assertTrue(updater.finish_update("1.3.0", self.data), "reaberto pelo instalador")
            self.assertFalse(updater.finish_update("1.3.0", self.data), "abertura comum")
        close.assert_called_once_with(77)
        self.assertEqual(list(updater.updates_dir(self.data).iterdir()), [])

    def test_window_comes_to_front_only_right_after_the_installer(self):
        self.ready(attempts=updater.MAX_ATTEMPTS, splash=0)
        self.assertTrue(updater.finish_update("1.2.9", self.data))
        self.assertFalse(updater.finish_update("1.2.9", self.data))

    def test_second_attempt_closes_the_first_splash_and_uses_another_profile(self):
        self.ready(attempts=1, splash=77)
        with mock.patch.object(updater, "close_splash") as close, mock.patch.object(updater, "_find_edge", return_value="/edge/msedge.exe"), \
                mock.patch.object(updater, "_spawn", return_value=88) as spawn:
            self.assertTrue(updater.install_pending("1.2.9", self.data, self.page))
        close.assert_called_once_with(77)
        self.assertTrue(any(value.startswith("--user-data-dir=") and value.endswith("tela-2") for value in spawn.call_args_list[0].args[0]))
        self.assertEqual(updater.read_state(self.data)["splash"], 88)

    def test_relaunched_app_does_not_inherit_pyinstaller_variables(self):
        with mock.patch.dict("os.environ", {"_PYI_ARCHIVE_FILE": "x", "_MEIPASS2": "y", "MANTIDA": "1"}):
            environment = updater._clean_environment()
        self.assertFalse([key for key in environment if key.startswith(("_PYI", "_MEI"))])
        self.assertEqual(environment["MANTIDA"], "1")

    def test_disabled_outside_the_installed_windows_app(self):
        self.assertFalse(updater.enabled())

    def test_installer_uses_the_webview2_that_matches_windows(self):
        build = (ROOT / "desktop" / "build-windows.ps1").read_text(encoding="utf-8")
        self.assertIn('$webView2Url = "https://go.microsoft.com/fwlink/?linkid=2124703"', build)

    def test_splash_page_is_self_contained_and_bundled(self):
        page = self.page.read_text(encoding="utf-8")
        self.assertNotRegex(page, r"(?:src|href)=|https?://|fetch\(")
        build = (ROOT / "desktop" / "build-windows.ps1").read_text(encoding="utf-8")
        for name in ("'VERSION'", "desktop/atualizando.html", '"updater"'):
            self.assertIn(name, build)
        setup = (ROOT / "desktop" / "TelecelBoth.iss").read_text(encoding="utf-8")
        self.assertIn("{param:AUTOUPDATE|0}", setup)


if __name__ == "__main__":
    unittest.main()
