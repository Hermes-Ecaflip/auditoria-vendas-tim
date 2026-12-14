"""Testes do servidor local da interface: lista branca de arquivos e Host local."""
import http.client
import sys
import threading
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "desktop"))

from static_server import ALLOWED_FILES, LocalUiHandler, is_allowed_path  # noqa: E402


class StaticServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), partial(LocalUiHandler, directory=str(ROOT)))
        cls.port = cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def get(self, path, host="127.0.0.1:8000"):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        connection.request("GET", path, headers={"Host": host})
        response = connection.getresponse()
        body = response.read()
        connection.close()
        return response.status, body

    def test_interface_files_are_served(self):
        status, body = self.get("/index.html")
        self.assertEqual(status, 200)
        self.assertIn(b"<html", body.lower())
        self.assertEqual(self.get("/audit-engine.js?v=1")[0], 200)

    def test_sensitive_and_unlisted_paths_are_blocked(self):
        for path in ("/both-local/agent.py", "/.git/config", "/server/app.py", "/../README.md", "/%2e%2e/README.md",
                     "/README.md", "/both-local/", "/tests/", "/desktop/launcher.py"):
            self.assertEqual(self.get(path)[0], 404, path)

    def test_foreign_host_is_rejected(self):
        self.assertEqual(self.get("/index.html", host="attacker.example")[0], 403)

    def test_whitelist_files_exist(self):
        required = {"index.html", "script.js", "styles.css", "audit-engine.js", "audit-report.js", "xlsx-js-style.bundle.js"}
        self.assertTrue(required <= ALLOWED_FILES)
        for name in required:
            self.assertTrue((ROOT / name).is_file(), name)
        self.assertFalse(is_allowed_path("/sub/index.html"))

    def test_every_local_asset_of_the_page_is_whitelisted(self):
        import re
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        assets = {re.sub(r"^\./", "", value.split("?")[0]) for value in re.findall(r'(?:src|href)="([^"#]+)"', html)
                  if not value.startswith(("http://", "https://", "mailto:"))}
        self.assertTrue(assets, "nenhum recurso local encontrado")
        self.assertEqual(assets - ALLOWED_FILES, set())


if __name__ == "__main__":
    unittest.main()
