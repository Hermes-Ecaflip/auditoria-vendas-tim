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
                "status": "complete", "total_sales": 2, "duration_seconds": 26, "summary": {"approved": 1},
                "results": [{"id": "sale-1", "status": "released"}]
            })
            self.assertEqual(updated.status_code, 200)
            # Um envio que perde vendas já registradas nunca substitui o resultado salvo.
            shrink = client.put("/api/audits/" + audit_id, headers=admin, json={
                "status": "complete", "total_sales": 2, "summary": {}, "results": []
            })
            self.assertEqual(shrink.status_code, 409)
            self.assertEqual(len(client.get("/api/audits/" + audit_id, headers=admin).json()["results"]), 1)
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

    def _admin_headers(self, client):
        login = client.post("/api/auth/login", json={"email": "admin@example.test", "password": "admin-test-password-123"})
        return {"Authorization": "Bearer " + login.json()["access_token"]}

    def test_incremental_patch_merges_without_duplicates_or_loss(self):
        with TestClient(app) as client:
            headers = self._admin_headers(client)
            shop_id = client.post("/api/admin/shops", headers=headers, json={"name": "Loja Incremental"}).json()["id"]
            audit_id = "00000000-0000-4000-8000-000000000010"
            client.post("/api/audits", headers=headers, json={
                "id": audit_id, "shop_id": shop_id, "status": "running", "total_sales": 3,
                "results": [{"id": "d1", "c": "pending"}, {"id": "d2", "c": "pending"}, {"id": "d3", "c": "pending"}]})
            patch = {"revision": 2, "status": "running", "total_sales": 3, "results": [{"id": "d2", "c": "released"}]}
            first = client.patch(f"/api/audits/{audit_id}/results", headers=headers, json=patch)
            self.assertEqual(first.status_code, 200)
            self.assertEqual(first.json()["results_count"], 3)
            repeated = client.patch(f"/api/audits/{audit_id}/results", headers=headers, json=patch)
            self.assertTrue(repeated.json()["idempotent"])
            out_of_order = client.patch(f"/api/audits/{audit_id}/results", headers=headers, json={**patch, "revision": 9})
            self.assertEqual(out_of_order.status_code, 409)
            results = client.get("/api/audits/" + audit_id, headers=headers).json()["results"]
            self.assertEqual([item["id"] for item in results], ["d1", "d2", "d3"])
            self.assertEqual(results[1]["c"], "released")
            duplicated = client.patch(f"/api/audits/{audit_id}/results", headers=headers,
                                      json={**patch, "revision": 3, "results": [{"id": "d1"}, {"id": "d1"}]})
            self.assertEqual(duplicated.status_code, 422)

    def test_invalid_audit_id_and_status_are_rejected(self):
        with TestClient(app) as client:
            headers = self._admin_headers(client)
            shop_id = client.post("/api/admin/shops", headers=headers, json={"name": "Loja Validação"}).json()["id"]
            bad_id = client.post("/api/audits", headers=headers, json={"id": "../../etc", "shop_id": shop_id, "status": "running", "total_sales": 0})
            self.assertEqual(bad_id.status_code, 422)
            bad_status = client.post("/api/audits", headers=headers, json={"shop_id": shop_id, "status": "aprovado", "total_sales": 0})
            self.assertEqual(bad_status.status_code, 422)
            self.assertEqual(client.get("/api/audits/..%2F..%2Fetc", headers=headers).status_code, 404)

    def test_upload_checks_signature_and_server_media_type(self):
        with TestClient(app) as client:
            headers = self._admin_headers(client)
            shop_id = client.post("/api/admin/shops", headers=headers, json={"name": "Loja Upload"}).json()["id"]
            audit_id = client.post("/api/audits", headers=headers, json={"shop_id": shop_id, "status": "running", "total_sales": 0}).json()["id"]
            fake = client.post(f"/api/audits/{audit_id}/files", headers=headers,
                               files={"file": ("planilha.xlsx", b"<script>alert(1)</script>", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})
            self.assertEqual(fake.status_code, 415)
            executable = client.post(f"/api/audits/{audit_id}/files", headers=headers,
                                     files={"file": ("dados.csv", b"MZ\x90\x00binario", "text/csv")})
            self.assertEqual(executable.status_code, 415)
            ok = client.post(f"/api/audits/{audit_id}/files", headers=headers,
                             files={"file": ("dados.csv", "gsm;status\n61999990000;Green\n".encode("utf-8"), "text/html")})
            self.assertEqual(ok.status_code, 200)
            download = client.get(f"/api/audits/{audit_id}/files/{ok.json()['id']}", headers=headers)
            self.assertTrue(download.headers["content-type"].startswith("text/csv"))
            self.assertEqual(download.headers["x-content-type-options"], "nosniff")
            self.assertIn("attachment", download.headers["content-disposition"])

    def test_inactive_shop_hides_audits_from_store_user(self):
        from app import SessionLocal, Shop
        with TestClient(app) as client:
            headers = self._admin_headers(client)
            shop_id = client.post("/api/admin/shops", headers=headers, json={"name": "Loja Inativa"}).json()["id"]
            client.post("/api/admin/users", headers=headers, json={
                "email": "inativa@example.test", "password": "inativa-test-password-123", "shop_ids": [shop_id]})
            audit_id = client.post("/api/audits", headers=headers, json={"shop_id": shop_id, "status": "running", "total_sales": 0}).json()["id"]
            with SessionLocal() as db:
                db.get(Shop, shop_id).active = False
                db.commit()
            login = client.post("/api/auth/login", json={"email": "inativa@example.test", "password": "inativa-test-password-123"})
            user_headers = {"Authorization": "Bearer " + login.json()["access_token"]}
            self.assertEqual(client.get("/api/audits/" + audit_id, headers=user_headers).status_code, 404)
            self.assertEqual(client.get("/api/audits", headers=user_headers).json(), [])

    def test_login_is_throttled_after_repeated_failures(self):
        with TestClient(app) as client:
            client.post("/api/admin/users", headers=self._admin_headers(client), json={
                "email": "bloqueio@example.test", "password": "bloqueio-test-password-123"})
            statuses = [client.post("/api/auth/login", json={"email": "bloqueio@example.test", "password": "errada"}).status_code
                        for _ in range(6)]
            self.assertEqual(statuses[:5], [401] * 5)
            self.assertEqual(statuses[5], 429)
            blocked = client.post("/api/auth/login", json={"email": "bloqueio@example.test", "password": "bloqueio-test-password-123"})
            self.assertEqual(blocked.status_code, 429)

    def test_concurrent_patches_never_lose_or_duplicate_results(self):
        from concurrent.futures import ThreadPoolExecutor
        with TestClient(app) as client:
            headers = self._admin_headers(client)
            shop_id = client.post("/api/admin/shops", headers=headers, json={"name": "Loja Concorrência"}).json()["id"]
            audit_id = "00000000-0000-4000-8000-000000000020"
            client.post("/api/audits", headers=headers, json={
                "id": audit_id, "shop_id": shop_id, "status": "running", "total_sales": 20,
                "results": [{"id": f"d{index}", "c": "pending"} for index in range(20)]})

            def send(index):
                return client.patch(f"/api/audits/{audit_id}/results", headers=headers, json={
                    "revision": 2, "status": "running", "total_sales": 20, "results": [{"id": f"d{index}", "c": "released"}]
                }).status_code

            with ThreadPoolExecutor(max_workers=8) as pool:
                statuses = list(pool.map(send, range(8)))
            self.assertTrue(all(status in (200, 409) for status in statuses), statuses)
            audit = client.get("/api/audits/" + audit_id, headers=headers).json()
            ids = [item["id"] for item in audit["results"]]
            self.assertEqual(len(ids), 20)
            self.assertEqual(len(set(ids)), 20)
            self.assertEqual(audit["revision"], 2)
            # Exatamente uma alteração da revisão 2 foi aplicada; as demais foram idempotentes ou recusadas.
            self.assertEqual(sum(1 for item in audit["results"] if item["c"] == "released"), 1)

    def test_security_headers_on_api(self):
        with TestClient(app) as client:
            response = client.get("/health")
            self.assertEqual(response.headers["x-content-type-options"], "nosniff")
            self.assertEqual(response.headers["x-frame-options"], "DENY")


if __name__ == "__main__":
    unittest.main()
