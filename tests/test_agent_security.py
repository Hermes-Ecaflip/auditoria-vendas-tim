"""Testes de segurança do agente local CBCF (sem abrir navegador nem acessar o CBCF)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "both-local"))

try:
    from fastapi.testclient import TestClient
    import agent
except ImportError as exc:  # pragma: no cover - dependências opcionais do agente
    agent = None
    IMPORT_ERROR = exc


@unittest.skipIf(agent is None, "Dependências do agente local não instaladas")
class AgentSecurityTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(agent.app, base_url="http://127.0.0.1:8765")

    def test_local_interface_origin_is_allowed(self):
        response = self.client.get("/health", headers={"Origin": "http://127.0.0.1:8000"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers.get("access-control-allow-origin"), "http://127.0.0.1:8000")

    def test_null_and_external_origins_are_not_allowed(self):
        for origin in ("null", "https://hermes-ecaflip.github.io", "https://evil.example"):
            response = self.client.get("/health", headers={"Origin": origin})
            self.assertNotIn("access-control-allow-origin", response.headers, origin)
            preflight = self.client.options("/api/cbcf/batch-fidelities", headers={
                "Origin": origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"})
            self.assertNotEqual(preflight.headers.get("access-control-allow-origin"), origin)

    def test_dns_rebinding_host_is_rejected(self):
        response = self.client.get("/health", headers={"Host": "attacker.example:8765"})
        self.assertEqual(response.status_code, 400)

    def test_batch_without_browser_does_not_produce_fidelity_errors(self):
        response = self.client.post("/api/cbcf/batch-fidelities", json={"gsms": ["123"]})
        self.assertEqual(response.status_code, 422)

    def test_browser_does_not_hide_automation_from_portal(self):
        source = Path(agent.__file__).read_text(encoding="utf-8")
        self.assertNotIn("AutomationControlled", source)
        self.assertNotIn("navigator.webdriver", source)


if __name__ == "__main__":
    unittest.main()
