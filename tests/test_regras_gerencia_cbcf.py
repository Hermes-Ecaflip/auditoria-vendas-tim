"""Regras oficiais da gerência: avaliação CBCF (both-local/audit_helpers.py) e proteção do lote (agent.py).

Cenários T10–T16, T21, T23, T24 e T27 de PRINCIPIOS/REGRAS_AUDITORIA_GERENCIA.md (os demais estão em
tests/test_regras_gerencia.js). Todos os dados são fictícios.
"""
import asyncio
import re
import sys
import unittest
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "both-local"))

from audit_helpers import (  # noqa: E402
    FIDELITY_WINDOW_DAYS, FINAL_CBCF_STATUSES, LEGACY_CBCF_STATUSES, evaluate_sale_checks, fidelity_window_bounds,
    reason_compatible,
)

try:
    from fastapi import HTTPException
    from fastapi.testclient import TestClient
    import agent
except ImportError:  # pragma: no cover - dependências opcionais do agente
    agent = None

GSM = "61900000001"
CONSULTED = date(2026, 12, 16)  # depois do fim das janelas das vendas de novembro


def sale(**overrides):
    item = {"saleId": "d1", "contract": "70000001", "transactionMatched": True, "saleDate": "2026-11-10",
            "saleKind": "plano", "cpfCnpj": "90000000108"}
    item.update(overrides)
    return item


def contract(rows, sale_id="d1", **extra):
    item = {"status": "completed", "matchedSaleIds": [sale_id], "associationMethod": "exact_contract", "contractType": "mobile",
            "fidelityTabsEmptyConfirmed": {"current": False, "terminated": False},
            "fidelities": {"current": [{"rows": rows}], "terminated": []}}
    item.update(extra)
    return item


def fidelity(start, reason="Fidelização de plano"):
    return {"Criação": start, "Expiração": "01/01/2028", "Motivo": reason}


def evaluate(sale_item, result, consulted_on=CONSULTED):
    results = {GSM: result} if result is not None else {}
    return evaluate_sale_checks({GSM: [sale_item]}, results, consulted_on=consulted_on)[0]


def completed(*contracts, **extra):
    return {"status": "completed", "contracts": list(contracts), **extra}


class FidelityWindowTests(unittest.TestCase):
    """Regras 2.6 e 2.7: início em até 15 dias corridos (dia da venda = dia 1) e motivo compatível."""

    def test_window_bounds_follow_the_official_example(self):
        self.assertEqual(FIDELITY_WINDOW_DAYS, 15)
        self.assertEqual(fidelity_window_bounds(date(2026, 11, 10)), (date(2026, 11, 10), date(2026, 11, 24)))

    def test_T11_compatible_fidelity_inside_window_is_approved_with_evidence(self):
        check = evaluate(sale(), completed(contract([fidelity("12/11/2026")])))
        self.assertEqual(check["status"], "fidelity_in_window")
        self.assertIn("dia 3 de 15", check["label"])
        evidence = check["evidence"]
        self.assertEqual(evidence["windowStart"], "2026-11-10")
        self.assertEqual(evidence["windowEnd"], "2026-11-24")
        self.assertEqual(evidence["fidelityStart"], "2026-11-12")
        self.assertEqual(evidence["fidelityDay"], 3)
        self.assertEqual(evidence["consultedOn"], "2026-12-16")
        self.assertEqual(evidence["associationMethod"], "exact_contract")
        self.assertIn("plano", evidence["fidelityReason"].lower())

    def test_T12_first_and_last_accepted_days(self):
        for start, day in (("10/11/2026", 1), ("24/11/2026", 15)):
            check = evaluate(sale(), completed(contract([fidelity(start)])))
            self.assertEqual(check["status"], "fidelity_in_window", start)
            self.assertEqual(check["evidence"]["fidelityDay"], day)

    def test_T13_outside_the_window(self):
        self.assertEqual(evaluate(sale(), completed(contract([fidelity("25/11/2026")])))["status"], "no_fidelity_in_window", "dia 16")
        self.assertEqual(evaluate(sale(), completed(contract([fidelity("09/11/2026")])))["status"], "no_fidelity_in_window",
                         "começou antes da venda")

    def test_T13_window_still_open_is_pending_and_consultation_date_is_not_the_start(self):
        rows = [fidelity("01/03/2025")]
        open_check = evaluate(sale(), completed(contract(rows)), consulted_on=date(2026, 11, 20))
        self.assertEqual(open_check["status"], "fidelity_window_open")
        self.assertNotIn(open_check["status"], FINAL_CBCF_STATUSES)
        closed = evaluate(sale(), completed(contract(rows)), consulted_on=date(2026, 11, 25))
        self.assertEqual(closed["status"], "no_fidelity_in_window", "a data da consulta nunca é usada como início")
        self.assertEqual(evaluate(sale(), completed(contract([], fidelityTabsEmptyConfirmed={"current": True, "terminated": True})),
                                  consulted_on=date(2026, 11, 24))["status"], "fidelity_window_open")
        self.assertEqual(evaluate(sale(), completed(contract([], fidelityTabsEmptyConfirmed={"current": True, "terminated": True})))["status"],
                         "no_fidelity_rows")

    def test_T10_old_fidelity_does_not_prove_the_sale(self):
        check = evaluate(sale(), completed(contract([fidelity("01/03/2025")])))
        self.assertEqual(check["status"], "no_fidelity_in_window")
        self.assertEqual(check["evidence"]["latestFidelityStart"], "2025-03-01")
        self.assertIn("01/03/2025", check["label"])

    def test_T10_incompatible_or_unknown_reason_is_pending(self):
        for reason in ("Fidelização Fibra", "", "Motivo genérico 123"):
            check = evaluate(sale(), completed(contract([fidelity("12/11/2026", reason)])))
            self.assertEqual(check["status"], "fidelity_reason_unverified", reason)
            self.assertNotIn(check["status"], FINAL_CBCF_STATUSES)
        self.assertIs(reason_compatible("plano", {"Motivo": "Fidelização Fibra"}), False)
        self.assertIsNone(reason_compatible("plano", {"Motivo": ""}))
        self.assertIsNone(reason_compatible("", {"Motivo": "Fidelização de plano"}), "sem tipo de venda não há como comprovar")

    def test_device_needs_its_own_fidelity(self):
        # Decisão de 24/12/2026: a fidelização do plano não comprova o produto ("produto sem fidelidade" é erro).
        expected = {"Desconto Aparelho": "fidelity_in_window", "Fidelizacao Aparelho TIM Controle Loja": "fidelity_in_window",
                    "Fidelização de plano": "fidelity_reason_incompatible", "Fidelização Acessório": "fidelity_reason_unverified",
                    "Motivo genérico 123": "fidelity_reason_unverified"}
        for reason, status in expected.items():
            self.assertEqual(evaluate(sale(saleKind="aparelho"), completed(contract([fidelity("12/11/2026", reason)])))["status"], status, reason)
        both = completed(contract([fidelity("10/11/2026"), fidelity("12/11/2026", "Multa Desc Aparelho")]))
        self.assertEqual(evaluate(sale(saleKind="aparelho"), both)["evidence"]["fidelityStart"], "2026-11-12")

    def test_product_sold_through_fiber_uses_the_fiber_contract(self):
        item = sale(saleKind="aparelho", fiberLine=True)
        fiber = completed(contract([fidelity("12/11/2026", "Multa Aparelho Ultra Fibra")], contractType="fiber"))
        self.assertEqual(evaluate(item, fiber)["status"], "fidelity_in_window")
        self.assertEqual(evaluate(sale(saleKind="aparelho"), fiber)["status"], "contract_type_mismatch")
        only_fiber = completed(contract([fidelity("12/11/2026", "Taxa Habilitação TIM Live")], contractType="fiber"))
        self.assertEqual(evaluate(item, only_fiber)["status"], "fidelity_reason_incompatible")

    def test_T21_tim_accessory_needs_accessory_reason(self):
        self.assertEqual(evaluate(sale(saleKind="acessorio_tim"), completed(contract([fidelity("12/11/2026", "Acessório TIM")])))["status"],
                         "fidelity_in_window")
        self.assertEqual(evaluate(sale(saleKind="acessorio_tim"), completed(contract([fidelity("12/11/2026", "Fidelização de plano")])))["status"],
                         "fidelity_reason_incompatible")

    def test_T21b_benefit_reason_is_not_the_sale_fidelity(self):
        # Decisão de 17/12/2026 (relatório conferido): benefício/desconto no prazo não é a fidelização do produto
        # vendido. Só benefício no prazo → erro; com a janela aberta continua erro, mas é consultado de novo.
        only_benefit = completed(contract([fidelity("12/11/2026", "Benefício Desconto Avulso")]))
        check = evaluate(sale(saleKind="plano"), only_benefit)
        self.assertEqual(check["status"], "fidelity_reason_incompatible")
        self.assertIn("Benefício Desconto Avulso", check["label"])
        self.assertIn("fidelity_reason_incompatible", FINAL_CBCF_STATUSES)
        open_window = evaluate(sale(saleKind="plano"), only_benefit, consulted_on=date(2026, 11, 13))
        self.assertEqual(open_window["status"], "fidelity_reason_incompatible")
        self.assertIn("consultada de novo", open_window["label"])
        # Benefício de aparelho em venda de acessório: incompatível (aparelho ≠ acessório).
        device_benefit = completed(contract([fidelity("12/11/2026", "Benefício Fidelização Aparelho Pós Loja")]))
        self.assertEqual(evaluate(sale(saleKind="acessorio_tim"), device_benefit)["status"], "fidelity_reason_incompatible")
        # Benefício junto da fidelização compatível: a compatível aprova.
        both = completed(contract([fidelity("12/11/2026", "Benefício Desconto Avulso"), fidelity("12/11/2026", "Multa TIM Controle")]))
        self.assertEqual(evaluate(sale(saleKind="plano"), both)["status"], "fidelity_in_window")
        # Aparelho × acessório sem ser benefício continua pendente (regra anterior).
        self.assertEqual(evaluate(sale(saleKind="acessorio_tim"), completed(contract([fidelity("12/11/2026", "Multa Desc Aparelho")])))["status"],
                         "fidelity_reason_unverified")

    def test_T21c_super_desc_is_the_plan_fidelity(self):
        # Decisão de 22/12/2026: "Super Desc Fidel" (categoria "Benefício") é a fidelização do plano, em todos os planos.
        row = {"Categoria": "Benefício", "Motivo": "Super Desc Fidel", "Criação": "12/11/2026", "Expiração": "12/11/2027"}
        old = {"Categoria": "Benefício", "Motivo": "Multa TIM Controle", "Criação": "10/05/2026", "Expiração": "10/05/2027"}
        check = evaluate(sale(saleKind="plano"), completed(contract([row, old])))
        self.assertEqual(check["status"], "fidelity_in_window")
        self.assertEqual(check["evidence"]["fidelityStart"], "2026-11-12")
        # Aparelho, acessório e Fibra têm fidelização própria: o motivo do plano não comprova.
        for kind in ("aparelho", "acessorio_tim"):
            self.assertEqual(evaluate(sale(saleKind=kind), completed(contract([row])))["status"], "fidelity_reason_incompatible", kind)
        # Fora da janela de 15 dias continua sem comprovar.
        late = completed(contract([{**row, "Criação": "12/09/2026"}]))
        self.assertEqual(evaluate(sale(saleKind="plano"), late)["status"], "no_fidelity_in_window")

    def test_T21d_window_starts_on_the_package_date_when_it_comes_first(self):
        # Decisão de 22/12/2026: pacote de 1 a 3 dias antes do Datasys é o dia 1 da janela.
        rows = [fidelity("09/11/2026", "Super Desc Fidel")]
        self.assertEqual(evaluate(sale(), completed(contract(rows)))["status"], "no_fidelity_in_window")
        check = evaluate(sale(packageDate="2026-11-09"), completed(contract(rows)))
        self.assertEqual(check["status"], "fidelity_in_window")
        self.assertIn("dia 1 de 15", check["label"])
        self.assertEqual(check["evidence"]["windowStart"], "2026-11-09")
        self.assertEqual(check["evidence"]["windowEnd"], "2026-11-23")
        self.assertEqual(check["evidence"]["windowFrom"], "package")
        # Fidelização anterior ao pacote continua sem comprovar.
        early = evaluate(sale(packageDate="2026-11-09"), completed(contract([fidelity("08/11/2026", "Super Desc Fidel")])))
        self.assertEqual(early["status"], "no_fidelity_in_window")
        self.assertIn("a partir da data do pacote", early["label"])
        # Mesmo dia, depois da venda, mais de 3 dias antes, vazio ou inválido: conta da data da venda.
        for value in ("2026-11-10", "2026-11-12", "2026-11-06", "", "x", None):
            evidence = evaluate(sale(packageDate=value), completed(contract(rows)))["evidence"]
            self.assertEqual(evidence["windowStart"], "2026-11-10", value)
            self.assertNotIn("windowFrom", evidence)

    def test_contract_code_is_reported_in_evidence(self):
        rows = [fidelity("12/11/2026", "Multa TIM Controle")]
        check = evaluate(sale(), completed(contract(rows, heading="Contrato 70000001 - Linha móvel")))
        self.assertEqual(check["evidence"]["contractCode"], "70000001")
        self.assertEqual(check["evidence"]["fidelityStart"], "2026-11-12")

    def test_compatible_row_wins_over_older_rows(self):
        rows = [fidelity("01/03/2025"), fidelity("15/11/2026"), fidelity("12/11/2026", "Fidelização Fibra")]
        check = evaluate(sale(), completed(contract(rows)))
        self.assertEqual(check["status"], "fidelity_in_window")
        self.assertEqual(check["evidence"]["fidelityStart"], "2026-11-15")


class ContractSearchTests(unittest.TestCase):
    """Regra 2.8 (GSM → CPF) e 2.15 (Fibra pelo CPF)."""

    CPF_NONE = [{"status": "completed", "clientCount": 0, "noResultConfirmed": True}]

    def test_T14_nothing_by_gsm_but_fiber_found_by_cpf(self):
        fiber = contract([fidelity("12/11/2026", "Fidelização Fibra")], associationMethod="unique_fiber_row_by_document",
                         contractType="fiber", listOrigin="document")
        result = completed(fiber, personSearches=[{"status": "completed", "clientCount": 1, "purpose": "fibra"}])
        check = evaluate(sale(contract="", saleKind="fibra"), result)
        self.assertEqual(check["status"], "fidelity_in_window")
        self.assertEqual(check["evidence"]["associationMethod"], "unique_fiber_row_by_document")
        self.assertEqual(check["evidence"]["contractType"], "fiber")

    def test_T14_cpf_with_records_but_no_proven_contract_is_pending(self):
        result = {"status": "no_contract_found", "noResultConfirmed": True,
                  "personSearches": [{"status": "completed", "clientCount": 2, "noResultConfirmed": False}]}
        self.assertEqual(evaluate(sale(), result)["status"], "person_records_unlinked")

    def test_T15_no_contract_only_after_complete_cpf_search(self):
        self.assertEqual(evaluate(sale(), {"status": "no_contract_found", "noResultConfirmed": True})["status"], "person_search_missing")
        self.assertEqual(evaluate(sale(), {"status": "no_contract_found", "noResultConfirmed": True,
                                           "personSearches": self.CPF_NONE})["status"], "no_contract_found")
        unconfirmed = [{"status": "completed", "clientCount": 0, "noResultConfirmed": False}]
        self.assertEqual(evaluate(sale(), {"status": "no_contract_found", "noResultConfirmed": True,
                                           "personSearches": unconfirmed})["status"], "line_not_found")

    def test_T16_technical_failure_is_never_absence(self):
        cases = {
            "cbcf_lookup_error": {"status": "error"},
            "person_search_incomplete": {"status": "no_contract_found", "noResultConfirmed": True, "personSearches": [{"status": "error"}]},
            "fidelity_read_incomplete": {"status": "partial", "contracts": [contract([], status="partial")]},
        }
        for expected, result in cases.items():
            status = evaluate(sale(), result)["status"]
            self.assertEqual(status, expected)
            self.assertNotIn(status, FINAL_CBCF_STATUSES)
        self.assertEqual(evaluate(sale(), None)["status"], "cbcf_not_queried")

    def test_T23_fiber_by_document_is_accepted_only_as_a_unique_link(self):
        rows = [fidelity("12/11/2026", "Fidelização Fibra")]
        accepted = contract(rows, associationMethod="unique_fiber_row_by_document", contractType="fiber")
        self.assertEqual(evaluate(sale(contract="", saleKind="fibra"), completed(accepted))["status"], "fidelity_in_window")
        other = contract(rows, associationMethod="algum_outro", contractType="fiber")
        self.assertEqual(evaluate(sale(contract="", saleKind="fibra"), completed(other))["status"], "sale_contract_missing")

    def test_T23b_tim_live_benefit_is_the_fiber_fidelity(self):
        # Correção de 18/12/2026: TIM Live é a Fibra. No CBCF a fidelização da Fibra aparece como categoria
        # "Benefício" e motivo "Taxa Habilitação TIM Live"; ela comprova a venda de Fibra (não é benefício avulso).
        row = {"Categoria": "Benefício", "Motivo": "Taxa Habilitação TIM Live", "Criação": "12/11/2026", "Expiração": "11/11/2027"}
        fiber = contract([row], associationMethod="unique_fiber_row_by_document", contractType="fiber")
        check = evaluate(sale(contract="", saleKind="fibra"), completed(fiber))
        self.assertEqual(check["status"], "fidelity_in_window")
        self.assertIn("TIM Live", check["label"])
        # Na venda móvel, o motivo da Fibra continua sem comprovar a linha.
        mobile = contract([row], contractType="mobile")
        self.assertNotEqual(evaluate(sale(saleKind="plano"), completed(mobile))["status"], "fidelity_in_window")
        # Benefício que não é da Fibra continua incompatível na venda de Fibra.
        other = contract([{**row, "Motivo": "Super Desc Fidel"}], associationMethod="unique_fiber_row_by_document", contractType="fiber")
        self.assertEqual(evaluate(sale(contract="", saleKind="fibra"), completed(other))["status"], "fidelity_reason_incompatible")

    def test_T24_mobile_contract_never_approves_fiber(self):
        mobile = contract([fidelity("12/11/2026", "Fidelização de plano")], contractType="mobile")
        self.assertEqual(evaluate(sale(saleKind="fibra"), completed(mobile))["status"], "contract_type_mismatch")
        fiber_reason_on_mobile_sale = contract([fidelity("12/11/2026", "Fidelização Fibra")], contractType="mobile")
        self.assertEqual(evaluate(sale(saleKind="plano"), completed(fiber_reason_on_mobile_sale))["status"], "fidelity_reason_unverified")


class StatusConsistencyTests(unittest.TestCase):
    def test_final_and_legacy_statuses(self):
        self.assertEqual(FINAL_CBCF_STATUSES, {"fidelity_in_window", "no_fidelity_in_window", "no_fidelity_rows", "no_contract_found",
                                               "fidelity_reason_incompatible", "line_not_found"})
        self.assertFalse(FINAL_CBCF_STATUSES & LEGACY_CBCF_STATUSES, "resultado da regra antiga nunca é decisão final")

    def test_javascript_uses_the_same_final_statuses(self):
        source = (ROOT / "src" / "audit-match.js").read_text(encoding="utf-8")
        def js_list(name):
            match = re.search(r"const " + name + r" = \[([^\]]*)\]", source)
            self.assertIsNotNone(match, name)
            return set(re.findall(r'"([a-z_]+)"', match.group(1)))
        self.assertEqual(js_list("CBCF_APPROVAL_STATUSES") | js_list("CBCF_ERROR_STATUSES"), FINAL_CBCF_STATUSES)
        self.assertEqual(js_list("CBCF_APPROVAL_STATUSES"), {"fidelity_in_window"})


@unittest.skipIf(agent is None, "Dependências do agente local não instaladas")
class BatchGuardTests(unittest.TestCase):
    """Etapa 5 / T27: um lote por vez e identificadores devolvidos para descartar respostas atrasadas."""

    def setUp(self):
        self.original_lock = agent._batch_lock
        self.original_impl = agent._batch_fidelities_impl

    def tearDown(self):
        agent._batch_lock = self.original_lock
        agent._batch_fidelities_impl = self.original_impl

    def test_T27_ids_are_echoed_and_invalid_ids_rejected(self):
        async def fake(payload):
            return {"results": [], "saleChecks": [], "summary": {}, "consultedOn": "2026-12-16"}
        agent._batch_fidelities_impl = fake
        client = TestClient(agent.app, base_url="http://127.0.0.1:8765")
        response = client.post("/api/cbcf/batch-fidelities", json={"gsms": [], "auditId": "audit-1", "batchId": "lote-7"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual((response.json()["auditId"], response.json()["batchId"]), ("audit-1", "lote-7"))
        bad = client.post("/api/cbcf/batch-fidelities", json={"gsms": [], "auditId": "../outra", "batchId": "lote-7"})
        self.assertEqual(bad.status_code, 422)

    def test_T27_second_batch_is_refused_while_one_runs(self):
        async def scenario():
            agent._batch_lock = asyncio.Lock()
            release = asyncio.Event()

            async def slow(payload):
                await release.wait()
                return {"results": [], "saleChecks": [], "summary": {}}
            agent._batch_fidelities_impl = slow
            first = asyncio.create_task(agent.batch_fidelities({"gsms": [], "auditId": "audit-1", "batchId": "lote-1"}))
            for _ in range(5):
                await asyncio.sleep(0)
            with self.assertRaises(HTTPException) as refused:
                await agent.batch_fidelities({"gsms": [], "auditId": "audit-2", "batchId": "lote-2"})
            self.assertEqual(refused.exception.status_code, 409)
            release.set()
            result = await first
            self.assertEqual(result["auditId"], "audit-1")
            second = await agent.batch_fidelities({"gsms": [], "auditId": "audit-2", "batchId": "lote-2"})
            self.assertEqual(second["batchId"], "lote-2", "depois do término, o próximo lote roda")
        asyncio.run(scenario())


if __name__ == "__main__":
    unittest.main()
