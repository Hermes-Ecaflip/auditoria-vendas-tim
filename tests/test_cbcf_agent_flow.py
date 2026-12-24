"""Fluxo do agente CBCF (both-local/agent.py) com um CBCF SIMULADO em memória — não é homologação real.

Cobre a Fase 4 da missão: Fibra consultada só pelo CPF/CNPJ (sem GSM), venda móvel e Fibra no mesmo GSM,
contrato e fidelização cancelados (regra 18: pendência, nunca erro), sessão expirada no meio da consulta
(novo login e uma nova tentativa) e privacidade da resposta. Todos os dados são fictícios.
"""
from __future__ import annotations

import asyncio
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "both-local"))

try:
    from fastapi import HTTPException
    import agent
except ImportError:  # pragma: no cover - dependências opcionais do agente
    agent = None

GSM = "61900000001"
OTHER_GSM = "61900000002"
CPF = "90000000108"          # fictício (dígito verificador inválido)
CPF_NO_RECORD = "90000000205"
CPF_MOBILE_ONLY = "90000000302"


def fidelity(start: str, reason: str) -> dict:
    return {"Criação": start, "Expiração": "01/01/2028", "Motivo": reason}


def mobile_account(phone_cell="(61) 90000-0001", contract="70000001", status="Ativo", fidelities=None) -> dict:
    return {"cells": [phone_cell, contract, status], "type": "mobile", "fidelities": fidelities or [],
            "text": f"Dados do Cliente Móvel\nContrato {contract}\nTelefone {phone_cell}"}


def fiber_account(contract="80000001", status="Ativo", fidelities=None) -> dict:
    return {"cells": ["(00) 00000-0000", "Fiber", status], "type": "fiber", "fidelities": fidelities or [],
            "text": f"Fiber - Dados do Contrato\nContrato {contract}"}


def sale(sale_id: str, kind: str, gsm: str = GSM, contract: str = "", document: str = CPF, date: str = "2026-11-10") -> dict:
    return {"saleId": sale_id, "gsm": gsm, "contract": contract, "saleKind": kind, "cpfCnpj": document,
            "transactionMatched": True, "greenConfirmed": True, "saleDate": date}


class FakeCBCF:
    """CBCF simulado: listas de contratos por GSM e por CPF/CNPJ, contratos com fidelizações."""

    def __init__(self, by_gsm=None, by_document=None):
        self.by_gsm = by_gsm or {}
        self.by_document = by_document or {}
        self.rows: list[dict] = []
        self.opened: dict | None = None
        self.authenticated = True
        self.login_ok = True
        self.login_calls = 0
        self.fail_next = {"gsm": 0, "document": 0}
        self.searches: list[str] = []

    # --- página e lista de contratos ---
    def page(self):
        cbcf = self

        class Locator:
            async def count(self):
                return len(cbcf.rows)

            async def evaluate_all(self, _script):
                return [list(account["cells"]) for account in cbcf.rows]

        class Page:
            def is_closed(self):
                return False

            def locator(self, _selector):
                return Locator()

        return Page()

    def _expire_if_requested(self, kind: str) -> None:
        if self.fail_next[kind]:
            self.fail_next[kind] -= 1
            self.authenticated = False
            raise HTTPException(status_code=409, detail="Não foi possível retornar à tela de busca do CBCF.")

    async def search_gsm(self, payload):
        self.searches.append("gsm")
        self._expire_if_requested("gsm")
        self.rows = list(self.by_gsm.get(payload["gsm"], []))
        self.opened = None
        return {"ok": True, "result": {"pageText": "" if self.rows else "Nenhum registro encontrado"}}

    async def search_person_document(self, payload):
        self.searches.append("document")
        self._expire_if_requested("document")
        accounts = self.by_document.get(payload["cpfCnpj"])
        self.rows = list(accounts or [])
        self.opened = None
        return {"ok": True, "searchedDocumentMasked": "***" + payload["cpfCnpj"][-4:],
                "result": {"clientCount": len(self.rows), "noResultConfirmed": not self.rows, "relatedGsms": [], "tables": []}}

    async def open_contract(self, payload):
        index = payload["rowIndex"]
        if index > len(self.rows):
            raise HTTPException(status_code=409, detail="A página não apresenta a linha de contrato selecionada.")
        self.opened = self.rows[index - 1]
        headings = ["Fiber - Dados do Contrato"] if self.opened["type"] == "fiber" else ["Dados do Cliente Móvel"]
        return {"ok": True, "structure": {"headings": headings}}

    async def read_tabs(self):
        rows = (self.opened or {}).get("fidelities", [])
        data = {"current": [{"rows": rows, "rowActions": []}] if rows else [], "terminated": []}
        return data, [], {"current": not rows, "terminated": True}

    async def visible_text(self):
        return (self.opened or {}).get("text", "")

    async def ensure_login(self):
        self.login_calls += 1
        if self.login_ok:
            self.authenticated = True
        return self.login_ok

    async def has_session(self):
        return self.authenticated

    async def is_client_list(self):
        return False


@unittest.skipIf(agent is None, "Dependências do agente local não instaladas")
class AgentFlowTests(unittest.TestCase):
    def run_batch(self, cbcf: FakeCBCF, payload: dict) -> dict:
        patches = [
            mock.patch.object(agent, "_page", cbcf.page()),
            mock.patch.object(agent, "search_gsm", cbcf.search_gsm),
            mock.patch.object(agent, "search_person_document", cbcf.search_person_document),
            mock.patch.object(agent, "open_contract", cbcf.open_contract),
            mock.patch.object(agent, "_read_fidelity_tabs", cbcf.read_tabs),
            mock.patch.object(agent, "_visible_page_text", cbcf.visible_text),
            mock.patch.object(agent, "_ensure_user_login", cbcf.ensure_login),
            mock.patch.object(agent, "_has_authenticated_session", cbcf.has_session),
            mock.patch.object(agent, "_is_client_list", cbcf.is_client_list),
            mock.patch.object(agent, "_person_search_cache", {}),
        ]
        for patch in patches:
            patch.start()
        try:
            return asyncio.run(agent._batch_fidelities_impl(payload))
        finally:
            for patch in reversed(patches):
                patch.stop()

    @staticmethod
    def checks(response: dict) -> dict:
        return {check["saleId"]: check for check in response["saleChecks"]}

    def test_fiber_without_gsm_is_found_by_document(self):
        cbcf = FakeCBCF(by_document={CPF: [mobile_account(), fiber_account(fidelities=[fidelity("12/11/2026", "Multa Fibra")])]})
        response = self.run_batch(cbcf, {"gsms": [], "sales": [sale("f1", "fibra", gsm="")]})
        check = self.checks(response)["f1"]
        self.assertEqual(check["status"], "fidelity_in_window", check)
        self.assertEqual(check["evidence"]["associationMethod"], "unique_fiber_row_by_document")
        self.assertEqual(response["results"], [], "Fibra sem GSM não cria resultado de GSM")
        self.assertEqual([item["saleIds"] for item in response["documentResults"]], [["f1"]])
        self.assertEqual(response["summary"]["documents"], 1)
        self.assertNotIn("gsm", cbcf.searches, "sem GSM, nenhuma busca por linha")

    def test_fiber_not_found_by_document_is_an_error(self):
        cbcf = FakeCBCF(by_document={})
        response = self.run_batch(cbcf, {"gsms": [], "sales": [sale("f2", "fibra", gsm="", document=CPF_NO_RECORD)]})
        self.assertEqual(self.checks(response)["f2"]["status"], "no_contract_found")

    def test_fiber_without_gsm_never_uses_a_mobile_account(self):
        cbcf = FakeCBCF(by_document={CPF_MOBILE_ONLY: [mobile_account(fidelities=[fidelity("12/11/2026", "Fidelização de plano")])]})
        response = self.run_batch(cbcf, {"gsms": [], "sales": [sale("f3", "fibra", gsm="", document=CPF_MOBILE_ONLY)]})
        check = self.checks(response)["f3"]
        self.assertEqual(check["status"], "no_contract_found", "cliente só com linha móvel: a Fibra não está no CBCF")
        self.assertIn("só com linha móvel", check["label"])

    def test_mobile_and_fiber_sales_on_the_same_gsm_are_linked_separately(self):
        accounts = [
            mobile_account(fidelities=[fidelity("11/11/2026", "Fidelização de plano")]),
            fiber_account(fidelities=[fidelity("13/11/2026", "Multa Fibra")]),
        ]
        cbcf = FakeCBCF(by_gsm={GSM: accounts}, by_document={CPF: accounts})
        response = self.run_batch(cbcf, {"gsms": [GSM], "sales": [sale("p1", "plano"), sale("f4", "fibra")]})
        checks = self.checks(response)
        self.assertEqual(checks["p1"]["status"], "fidelity_in_window", checks["p1"])
        self.assertEqual(checks["p1"]["evidence"]["associationMethod"], "unique_phone_row")
        self.assertEqual(checks["f4"]["status"], "fidelity_in_window", checks["f4"])
        self.assertEqual(checks["f4"]["evidence"]["associationMethod"], "unique_fiber_row_by_document")

    def test_fiber_with_a_phone_is_searched_only_by_document(self):
        cbcf = FakeCBCF(by_document={CPF: [fiber_account(fidelities=[fidelity("12/11/2026", "Multa Fibra")])]})
        response = self.run_batch(cbcf, {"gsms": [], "sales": [sale("f6", "fibra"), sale("f7", "fibra", document=CPF_NO_RECORD)]})
        checks = self.checks(response)
        self.assertEqual(checks["f6"]["status"], "fidelity_in_window", checks["f6"])
        self.assertEqual(checks["f7"]["status"], "no_contract_found", "com telefone e sem nenhum cadastro, continua como erro")
        self.assertNotIn("gsm", cbcf.searches, "a linha da Fibra não é pesquisada")

    def test_package_date_before_the_sale_starts_the_window(self):
        # Pacote do Thalles um dia antes do Datasys: a fidelização criada no dia do pacote comprova a venda.
        def check(**extra):
            cbcf = FakeCBCF(by_gsm={GSM: [mobile_account(fidelities=[fidelity("09/11/2026", "Fidelização de plano")])]})
            return self.checks(self.run_batch(cbcf, {"gsms": [GSM], "sales": [{**sale("w1", "plano"), **extra}]}))["w1"]
        self.assertEqual(check()["status"], "no_fidelity_in_window")
        self.assertEqual(check(packageDate="2026-11-09")["status"], "fidelity_in_window")

    def test_cancelled_contract_is_pending_for_management(self):
        cbcf = FakeCBCF(by_gsm={GSM: [mobile_account(status="Cancelado", fidelities=[fidelity("11/11/2026", "Fidelização de plano")])]})
        response = self.run_batch(cbcf, {"gsms": [GSM], "sales": [sale("c1", "plano", contract="70000001")]})
        self.assertEqual(self.checks(response)["c1"]["status"], "contract_cancelled")

    def test_cancelled_fidelity_is_pending_for_management(self):
        cancelled = {**fidelity("11/11/2026", "Fidelização de plano"), "Status": "Cancelada"}
        cbcf = FakeCBCF(by_gsm={GSM: [mobile_account(fidelities=[cancelled])]})
        response = self.run_batch(cbcf, {"gsms": [GSM], "sales": [sale("c2", "plano", contract="70000001")]})
        self.assertEqual(self.checks(response)["c2"]["status"], "fidelity_cancelled")
        active_too = FakeCBCF(by_gsm={GSM: [mobile_account(fidelities=[cancelled, fidelity("12/11/2026", "Fidelização de plano")])]})
        response = self.run_batch(active_too, {"gsms": [GSM], "sales": [sale("c3", "plano", contract="70000001")]})
        self.assertEqual(self.checks(response)["c3"]["status"], "fidelity_in_window", "fidelização ativa compatível continua valendo")

    def test_session_expiring_mid_gsm_asks_login_and_retries_once(self):
        cbcf = FakeCBCF(by_gsm={GSM: [mobile_account(fidelities=[fidelity("11/11/2026", "Fidelização de plano")])]})
        cbcf.fail_next["gsm"] = 1
        response = self.run_batch(cbcf, {"gsms": [GSM], "sales": [sale("s1", "plano", contract="70000001")]})
        self.assertEqual(len(response["results"]), 1)
        self.assertEqual(response["results"][0]["status"], "completed")
        self.assertEqual(self.checks(response)["s1"]["status"], "fidelity_in_window")
        self.assertEqual(cbcf.login_calls, 2, "o login é conferido de novo antes de repetir o GSM")
        self.assertEqual(response["summary"]["errors"], 0, "a tentativa interrompida não conta como falha")

    def test_session_expiring_twice_is_a_technical_pending_never_an_error(self):
        cbcf = FakeCBCF(by_gsm={GSM: [mobile_account(fidelities=[fidelity("11/11/2026", "Fidelização de plano")])]})
        cbcf.fail_next["gsm"] = 2
        response = self.run_batch(cbcf, {"gsms": [GSM], "sales": [sale("s2", "plano", contract="70000001")]})
        self.assertEqual(self.checks(response)["s2"]["status"], "cbcf_lookup_error")

    def test_session_expiring_during_document_search_retries_once(self):
        cbcf = FakeCBCF(by_document={CPF: [fiber_account(fidelities=[fidelity("12/11/2026", "Multa Fibra")])]})
        cbcf.fail_next["document"] = 1
        response = self.run_batch(cbcf, {"gsms": [], "sales": [sale("f5", "fibra", gsm="")]})
        self.assertEqual(self.checks(response)["f5"]["status"], "fidelity_in_window")
        self.assertEqual(response["summary"]["errors"], 0)

    def test_login_not_confirmed_stops_and_leaves_everything_to_resume(self):
        cbcf = FakeCBCF(by_gsm={GSM: [mobile_account()], OTHER_GSM: [mobile_account("(61) 90000-0002")]})
        cbcf.login_ok = False
        cbcf.authenticated = False
        response = self.run_batch(cbcf, {"gsms": [GSM, OTHER_GSM], "sales": [
            sale("l1", "plano", contract="70000001"), sale("l2", "plano", gsm=OTHER_GSM), sale("l3", "fibra", gsm="")]})
        checks = self.checks(response)
        self.assertTrue(response["stoppedForLogin"])
        self.assertEqual(checks["l1"]["status"], "cbcf_lookup_error")
        self.assertEqual(checks["l2"]["status"], "cbcf_not_queried")
        self.assertEqual(checks["l3"]["status"], "cbcf_not_queried")
        self.assertEqual(cbcf.searches, [], "sem login confirmado, nenhuma pesquisa é feita")

    def test_payload_needs_a_gsm_or_a_fiber_sale_with_document(self):
        with self.assertRaises(HTTPException) as refused:
            self.run_batch(FakeCBCF(), {"gsms": [], "sales": [sale("x1", "plano", gsm="")]})
        self.assertEqual(refused.exception.status_code, 422)
        with self.assertRaises(HTTPException):
            self.run_batch(FakeCBCF(), {"gsms": [], "sales": [{**sale("x2", "fibra", gsm=""), "cpfCnpjAmbiguous": True}]})

    def test_response_never_returns_full_document_or_gsm(self):
        cbcf = FakeCBCF(by_gsm={GSM: [mobile_account(fidelities=[fidelity("11/11/2026", "Fidelização de plano")])]},
                        by_document={CPF: [fiber_account(fidelities=[fidelity("12/11/2026", "Multa Fibra")])]})
        response = self.run_batch(cbcf, {"gsms": [GSM], "sales": [sale("p9", "plano", contract="70000001"), sale("f9", "fibra", gsm="")]})
        text = json.dumps(response, ensure_ascii=False)
        self.assertNotIn(CPF, text)
        self.assertNotIn(GSM, text)


if __name__ == "__main__":
    unittest.main()
