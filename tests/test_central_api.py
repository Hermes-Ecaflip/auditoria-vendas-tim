"""Testes da API central: autenticação, permissões, auditorias e anexos."""
import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SERVER = ROOT / "server"
sys.path.insert(0, str(SERVER))
TEMP = tempfile.TemporaryDirectory(prefix="telecel-central-test-")
os.environ["DATABASE_URL"] = "sqlite:///" + (Path(TEMP.name) / "api.db").as_posix()
os.environ["BOTH_JWT_SECRET"] = "test-secret-not-for-production"
os.environ["BOTH_FILE_ROOT"] = str(Path(TEMP.name) / "files")
os.environ["BOTH_BOOTSTRAP_ADMIN_EMAIL"] = "admin@example.test"
os.environ["BOTH_BOOTSTRAP_ADMIN_PASSWORD"] = "admin-test-password-123"

from fastapi.testclient import TestClient
from app import app, engine


class CentralApiTests(unittest.TestCase):
    @classmethod
    def tearDownClass(cls):
        engine.dispose()
        TEMP.cleanup()

    def test_auth_audit_persistence_and_shop_isolation(self):
        with TestClient(app) as client:
            admin_login = client.post("/api/auth/login", json={
                "email": "admin@example.test", "password": "admin-test-password-123"
            })
            self.assertEqual(admin_login.status_code, 200)
            admin = {"Authorization": "Bearer " + admin_login.json()["access_token"]}

            shop_a = client.post("/api/admin/shops", headers=admin, json={"name": "Loja A"}).json()["id"]
            shop_b = client.post("/api/admin/shops", headers=admin, json={"name": "Loja B"}).json()["id"]
            auditor = client.post("/api/admin/users", headers=admin, json={
                "email": "auditor@example.test", "password": "auditor-test-password-123", "shop_ids": [shop_a]
            }).json()
            audit_id = "00000000-0000-4000-8000-000000000001"
            created = client.post("/api/audits", headers=admin, json={
                "id": audit_id, "shop_id": shop_a, "status": "running", "total_sales": 2,
                "duration_seconds": 12, "summary": {"pending": 2}, "results": [{"id": "sale-1", "status": "pending"}]
            })
            self.assertEqual(created.status_code, 200)

            auditor_login = client.post("/api/auth/login", json={
                "email": "auditor@example.test", "password": "auditor-test-password-123"
            })
            auditor_headers = {"Authorization": "Bearer " + auditor_login.json()["access_token"]}
            self.assertEqual(len(client.get("/api/audits", headers=auditor_headers).json()), 1)
            self.assertEqual(client.get("/api/audits/" + audit_id, headers=auditor_headers).status_code, 200)
            self.assertEqual(client.get("/api/audits/" + audit_id, headers=auditor_headers).json()["duration_seconds"], 12)

            denied = client.post("/api/audits", headers=auditor_headers, json={
                "shop_id": shop_b, "status": "running", "total_sales": 0
            })
            self.assertEqual(denied.status_code, 403)
            updated = client.put("/api/audits/" + audit_id, headers=admin, json={
                "status": "complete", "total_sales": 2, "duration_seconds": 26, "summary": {"approved": 1}, "results": []
            })
            self.assertEqual(updated.status_code, 200)
            self.assertEqual(client.get("/api/audits", headers=auditor_headers).json()[0]["duration_seconds"], 26)

            uploaded = client.post("/api/audits/" + audit_id + "/files", headers=admin,
                                   files={"file": ("origem.csv", b"gsm,status\n5511999999999,Green\n", "text/csv")})
            self.assertEqual(uploaded.status_code, 200)
            self.assertEqual(len(uploaded.json()["sha256"]), 64)
            file_id = uploaded.json()["id"]
            self.assertEqual(len(client.get("/api/audits/" + audit_id + "/files", headers=auditor_headers).json()), 1)
            downloaded = client.get("/api/audits/" + audit_id + "/files/" + file_id, headers=auditor_headers)
            self.assertEqual(downloaded.content, b"gsm,status\n5511999999999,Green\n")
            duplicate = client.post("/api/audits/" + audit_id + "/files", headers=admin,
                                    files={"file": ("copia.csv", b"gsm,status\n5511999999999,Green\n", "text/csv")})
            self.assertTrue(duplicate.json()["duplicate"])
            self.assertGreaterEqual(len(client.get("/api/audits/" + audit_id + "/events", headers=auditor_headers).json()), 3)

            other_audit = client.post("/api/audits", headers=admin, json={
                "shop_id": shop_b, "status": "running", "total_sales": 0
            }).json()["id"]
            self.assertEqual(client.get("/api/audits/" + other_audit + "/events", headers=auditor_headers).status_code, 404)

    def test_login_rejects_invalid_password(self):
        with TestClient(app) as client:
            response = client.post("/api/auth/login", json={"email": "admin@example.test", "password": "wrong"})
            self.assertEqual(response.status_code, 401)

    def test_idempotent_audit_create_and_shop_validation(self):
        with TestClient(app) as client:
            login = client.post("/api/auth/login", json={
                "email": "admin@example.test", "password": "admin-test-password-123"
            })
            headers = {"Authorization": "Bearer " + login.json()["access_token"]}
            shop = client.post("/api/admin/shops", headers=headers, json={"name": "Loja Idempotente"})
            self.assertEqual(shop.status_code, 200)
            shop_id = shop.json()["id"]
            audit_id = "00000000-0000-4000-8000-000000000002"
            payload = {
                "id": audit_id, "shop_id": shop_id, "status": "running",
                "total_sales": 1, "summary": {"pending": 1}, "results": [{"id": "sale-1"}]
            }
            first = client.post("/api/audits", headers=headers, json=payload)
            second = client.post("/api/audits", headers=headers, json=payload)
            self.assertEqual(first.status_code, 200)
            self.assertEqual(second.status_code, 200)
            self.assertTrue(second.json()["idempotent"])
            self.assertEqual(len(client.get("/api/audits/" + audit_id + "/events", headers=headers).json()), 2)

            retried = client.post("/api/audits", headers=headers, json={**payload, "revision": 1})
            self.assertEqual(retried.status_code, 200)
            self.assertTrue(retried.json()["idempotent"])

            invalid = client.post("/api/audits", headers=headers, json={
                "shop_id": "loja-inexistente", "status": "running", "total_sales": 0
            })
            self.assertEqual(invalid.status_code, 422)


if __name__ == "__main__":
    unittest.main()
