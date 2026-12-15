"""Testes das funções auxiliares de datas, documentos, contratos e fidelidade."""
import sys
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "both-local"))

from audit_helpers import (
    associate_client_pages, classify_contract_headings, page_shows_gsm,
    can_infer_unique_gsm_contract, contract_number_matches, contract_type_mismatch, evaluate_sale_checks, fiber_contract_row,
    fidelity_period, is_fiber_contract_row, line_contract_row, phone_contract_row, row_kind_compatible,
    has_explicit_empty_fidelity_state, has_explicit_no_result_message, is_safe_detail_control, parse_audit_date,
)


class AuditHelpersTests(unittest.TestCase):
    def test_parse_iso_and_brazilian_dates(self):
        self.assertEqual(parse_audit_date("2026-12-08"), date(2026, 12, 8))
        self.assertEqual(parse_audit_date("08/12/2026 00:00"), date(2026, 12, 8))
        self.assertEqual(parse_audit_date("08122026"), date(2026, 12, 8))

    def test_invalid_date_is_indeterminate(self):
        self.assertIsNone(parse_audit_date("31/02/2026"))
        self.assertIsNone(parse_audit_date(""))

    def test_portuguese_fidelity_headers(self):
        start, end = fidelity_period({
            "Criação": "01/10/2026",
            "Expiração": "01/10/2027",
        })
        self.assertEqual(start, date(2026, 10, 1))
        self.assertEqual(end, date(2027, 10, 1))

    def test_contract_match_requires_full_cell_number(self):
        self.assertTrue(contract_number_matches("0012345", ["Contrato 0012345"]))
        self.assertTrue(contract_number_matches("98072597", ["Nº contrato: 98.072.597 / GSM: 61999990000"]))
        self.assertTrue(contract_number_matches("81625134", ["Número do contrato 81625134 - Status ativo"]))
        self.assertFalse(contract_number_matches("12345", ["Contrato 912345"]))
        self.assertFalse(contract_number_matches("12345", ["Protocolo 12345 e outro número 999"]))

    def test_empty_contract_never_matches(self):
        self.assertFalse(contract_number_matches("", ["12345"]))

    def test_empty_fidelity_tab_requires_explicit_empty_message(self):
        self.assertTrue(has_explicit_empty_fidelity_state("Nenhuma fidelização encontrada."))
        self.assertTrue(has_explicit_empty_fidelity_state("Não há registros nesta aba."))
        self.assertTrue(has_explicit_empty_fidelity_state("Sem registros de fidelização."))
        self.assertTrue(has_explicit_empty_fidelity_state("Não existem fidelizações cadastradas."))
        self.assertFalse(has_explicit_empty_fidelity_state("Aguarde, carregando fidelizações..."))
        self.assertFalse(has_explicit_empty_fidelity_state("Falha ao consultar contrato."))

    def test_unique_gsm_contract_requires_one_linked_sale_and_one_contract(self):
        sale = {"transactionMatched": True, "contract": "", "contractAmbiguous": False, "saleDateAmbiguous": False, "saleDate": "2026-12-08"}
        self.assertTrue(can_infer_unique_gsm_contract(1, 1, sale))
        self.assertFalse(can_infer_unique_gsm_contract(2, 1, sale))
        self.assertFalse(can_infer_unique_gsm_contract(1, 2, sale))

    def test_unique_gsm_contract_never_infers_unmatched_or_ambiguous_sales(self):
        sale = {"transactionMatched": False, "contract": "", "contractAmbiguous": False, "saleDateAmbiguous": False}
        self.assertFalse(can_infer_unique_gsm_contract(1, 1, sale))
        sale["transactionMatched"] = True
        sale["contractAmbiguous"] = True
        self.assertFalse(can_infer_unique_gsm_contract(1, 1, sale))

    def test_unique_gsm_contract_requires_sale_date(self):
        sale = {"transactionMatched": True, "contract": "", "saleDate": ""}
        self.assertFalse(can_infer_unique_gsm_contract(1, 1, sale))

    def test_date_formats_and_year_range(self):
        self.assertEqual(parse_audit_date("20121130"), date(2012, 11, 30))
        self.assertEqual(parse_audit_date("30112012"), date(2012, 11, 30))
        self.assertEqual(parse_audit_date("08-12-2026"), date(2026, 12, 8))
        self.assertEqual(parse_audit_date("08.12.2026"), date(2026, 12, 8))
        self.assertEqual(parse_audit_date("2026-12-08T13:45:00"), date(2026, 12, 8))
        self.assertIsNone(parse_audit_date("01/01/1850"))
        self.assertIsNone(parse_audit_date("99999999"))
        self.assertIsNone(parse_audit_date("texto"))

    def test_contract_whole_cell_must_be_only_the_number(self):
        self.assertTrue(contract_number_matches("123456", ["123.456"]))
        self.assertFalse(contract_number_matches("61999990000", ["Tel 61 99999-0000"]))

    def test_detail_control_filter_blocks_editing_actions(self):
        self.assertTrue(is_safe_detail_control("Detalhes"))
        self.assertTrue(is_safe_detail_control("Visualizar fidelização"))
        for label in ("Editar", "Excluir", "Cancelar fidelização", "Inativar", "Desativar", "Salvar", "Confirmar", "Ver e editar", "Encerrar"):
            self.assertFalse(is_safe_detail_control(label), label)
        self.assertFalse(is_safe_detail_control(""))

    def test_no_result_message_must_be_explicit(self):
        self.assertTrue(has_explicit_no_result_message("Nenhum cliente encontrado para o filtro informado."))
        self.assertTrue(has_explicit_no_result_message("Não foram encontrados registros."))
        self.assertFalse(has_explicit_no_result_message("Pesquisar cliente  Telefone  Buscar"))
        self.assertFalse(has_explicit_no_result_message("Sessão expirada"))


def _sale(**overrides):
    sale = {"saleId": "d1", "contract": "900001", "transactionMatched": True, "saleDate": "2026-11-10"}
    sale.update(overrides)
    return sale


def _contract(rows, status="completed", sale_id="d1", empty=None):
    return {"status": status, "matchedSaleIds": [sale_id], "associationMethod": "exact_contract",
            "fidelityTabsEmptyConfirmed": empty or {"current": False, "terminated": False},
            "fidelities": {"current": [{"rows": rows}], "terminated": []}}


class SaleCheckTests(unittest.TestCase):
    def check(self, sale, result):
        return evaluate_sale_checks({"61999990001": [sale]}, {"61999990001": result} if result is not None else {})[0]["status"]

    def test_unqueried_gsm_stays_pending_not_error(self):
        self.assertEqual(self.check(_sale(), None), "cbcf_not_queried")

    def test_lookup_error_stays_pending(self):
        self.assertEqual(self.check(_sale(), {"status": "error"}), "cbcf_lookup_error")

    def test_no_contract_requires_explicit_message(self):
        self.assertEqual(self.check(_sale(), {"status": "no_contract_found", "noResultConfirmed": False}), "search_result_unrecognized")
        self.assertEqual(self.check(_sale(), {"status": "no_contract_found", "noResultConfirmed": True}), "no_contract_found")

    def test_no_contract_with_incomplete_person_search_is_pending(self):
        result = {"status": "no_contract_found", "noResultConfirmed": True, "personSearches": [{"status": "error"}]}
        self.assertEqual(self.check(_sale(), result), "person_search_incomplete")

    def test_contract_not_matched_status(self):
        result = {"status": "completed", "contracts": [_contract([], sale_id="outra")]}
        self.assertEqual(self.check(_sale(), result), "contract_not_matched")

    def test_validity_is_inclusive_on_both_ends(self):
        rows = [{"Criação": "10/11/2026", "Expiração": "10/11/2027"}]
        self.assertEqual(self.check(_sale(saleDate="2026-11-10"), {"status": "completed", "contracts": [_contract(rows)]}), "fidelity_active_on_sale_date")
        self.assertEqual(self.check(_sale(saleDate="2027-11-10"), {"status": "completed", "contracts": [_contract(rows)]}), "fidelity_active_on_sale_date")
        self.assertEqual(self.check(_sale(saleDate="2027-11-11"), {"status": "completed", "contracts": [_contract(rows)]}), "no_fidelity_on_sale_date")
        self.assertEqual(self.check(_sale(saleDate="2026-11-09"), {"status": "completed", "contracts": [_contract(rows)]}), "no_fidelity_on_sale_date")

    def test_terminated_tab_counts_for_period(self):
        contract = _contract([])
        contract["fidelities"]["terminated"] = [{"rows": [{"Data Início": "2025-01-01", "Data Fim": "2026-12-31"}]}]
        self.assertEqual(self.check(_sale(), {"status": "completed", "contracts": [contract]}), "fidelity_active_on_sale_date")

    def test_one_active_period_wins_over_incomplete_row(self):
        # Decisão D07 (docs/HOMOLOGACAO.md): uma fidelização vigente basta, mesmo com outra linha sem data.
        rows = [{"Criação": "01/11/2026", "Expiração": "01/11/2027"}, {"Criação": "", "Expiração": ""}]
        self.assertEqual(self.check(_sale(), {"status": "completed", "contracts": [_contract(rows)]}), "fidelity_active_on_sale_date")

    def test_empty_tabs_need_explicit_confirmation(self):
        self.assertEqual(self.check(_sale(), {"status": "completed", "contracts": [_contract([])]}), "fidelity_read_incomplete")
        confirmed = _contract([], empty={"current": True, "terminated": True})
        self.assertEqual(self.check(_sale(), {"status": "completed", "contracts": [confirmed]}), "no_fidelity_rows")

    def test_partial_read_and_missing_dates_are_pending(self):
        self.assertEqual(self.check(_sale(), {"status": "partial", "contracts": [_contract([], status="partial")]}), "fidelity_read_incomplete")
        rows = [{"Criação": "", "Expiração": "10/11/2027"}]
        self.assertEqual(self.check(_sale(), {"status": "completed", "contracts": [_contract(rows)]}), "period_indeterminate")

    def test_ambiguities_and_unlinked_sales_never_reach_cbcf_verdict(self):
        rows = [{"Criação": "01/01/2026", "Expiração": "01/01/2028"}]
        result = {"status": "completed", "contracts": [_contract(rows)]}
        self.assertEqual(self.check(_sale(transactionMatched=False), result), "sale_transaction_unmatched")
        self.assertEqual(self.check(_sale(contractAmbiguous=True), result), "sale_contract_ambiguous")
        self.assertEqual(self.check(_sale(saleDateAmbiguous=True), result), "sale_date_ambiguous")
        self.assertEqual(self.check(_sale(cpfCnpjAmbiguous=True), result), "sale_document_ambiguous")
        self.assertEqual(self.check(_sale(saleDate=""), result), "sale_date_missing")

    def test_missing_contract_requires_safe_inference(self):
        rows = [{"Criação": "01/01/2026", "Expiração": "01/01/2028"}]
        result = {"status": "completed", "contracts": [_contract(rows)]}
        self.assertEqual(self.check(_sale(contract=""), result), "sale_contract_missing")
        result["contracts"][0]["associationMethod"] = "unique_gsm_single_sale"
        self.assertEqual(self.check(_sale(contract=""), result), "fidelity_active_on_sale_date")

    def test_phone_row_selects_the_sale_line_among_several_contracts(self):
        # Formato real da lista do CBCF: Telefone | Código do Contrato | Status (números fictícios).
        rows = [
            ["(61) 98123-6836", "538850001", "Ativo"],
            ["(61) 99681-0102", "538850002", "Ativo"],
            ["(00) 00000-0000", "Fiber", "Ativo"],
            ["(61) 98236-1111", "538850003", "Cancelado"],
        ]
        self.assertEqual(phone_contract_row(rows, "61996810102"), 2)
        self.assertEqual(phone_contract_row(rows, "5561996810102"), 2, "DDI 55 é ignorado")
        self.assertIsNone(phone_contract_row(rows, "61999990000"), "telefone ausente: sem vínculo")
        self.assertIsNone(phone_contract_row(rows + [["(61) 99681-0102", "538850009", "Cancelado"]], "61996810102"),
                          "dois contratos para o mesmo telefone: ambíguo")
        # O número do contrato nunca é lido como telefone, mesmo que tenha os mesmos dígitos.
        self.assertIsNone(phone_contract_row([["(61) 98888-0000", "61996810102", "Ativo"]], "61996810102"))
        self.assertIsNone(phone_contract_row(rows, ""))

    def test_phone_row_association_is_accepted_without_contract_number(self):
        rows = [{"Criação": "01/01/2026", "Expiração": "01/01/2028"}]
        result = {"status": "completed", "contracts": [_contract(rows)]}
        result["contracts"][0]["associationMethod"] = "unique_phone_row"
        self.assertEqual(self.check(_sale(contract=""), result), "fidelity_active_on_sale_date")
        result["contracts"][0]["associationMethod"] = "algum_outro"
        self.assertEqual(self.check(_sale(contract=""), result), "sale_contract_missing")

    def test_fiber_row_is_the_only_fiber_line_of_the_list(self):
        rows = [
            ["(61) 98123-6836", "538850001", "Ativo"],
            ["(00) 00000-0000", "Fiber", "Ativo"],
            ["(61) 99681-0102", "538850002", "Ativo"],
        ]
        self.assertEqual(fiber_contract_row(rows), 2)
        self.assertTrue(is_fiber_contract_row(["(00) 00000-0000", "TIM Ultrafibra", "Ativo"]))
        self.assertFalse(is_fiber_contract_row(["(61) 99681-0102", "538850002", "Ativo"]))
        self.assertIsNone(fiber_contract_row(rows + [["(00) 00000-0000", "Fiber", "Cancelado"]]), "duas Fibras: ambíguo")
        self.assertIsNone(fiber_contract_row(rows[:1]), "sem Fibra: sem vínculo")

    def test_sale_kind_never_links_fiber_and_mobile_contracts(self):
        fiber = ["(00) 00000-0000", "Fiber", "Ativo"]
        mobile = ["(61) 99681-0102", "538850002", "Ativo"]
        self.assertTrue(row_kind_compatible("fibra", fiber))
        self.assertFalse(row_kind_compatible("fibra", mobile))
        for kind in ("plano", "aparelho", "acessorio_tim"):
            self.assertTrue(row_kind_compatible(kind, mobile), kind)
            self.assertFalse(row_kind_compatible(kind, fiber), kind)
        self.assertTrue(row_kind_compatible("", fiber), "tipo desconhecido mantém a regra anterior")
        self.assertTrue(contract_type_mismatch("fibra", "mobile"))
        self.assertTrue(contract_type_mismatch("aparelho", "fiber"))
        self.assertFalse(contract_type_mismatch("fibra", "fiber"))
        self.assertFalse(contract_type_mismatch("fibra", "unknown"))

    def test_fiber_row_association_and_type_check(self):
        rows = [{"Criação": "01/01/2026", "Expiração": "01/01/2028", "Motivo": "Multa Desc Aparelho Fibra"}]
        result = {"status": "completed", "contracts": [_contract(rows)]}
        result["contracts"][0]["associationMethod"] = "unique_fiber_row"
        result["contracts"][0]["contractType"] = "fiber"
        checks = evaluate_sale_checks({"61999990001": [_sale(contract="", saleKind="fibra")]}, {"61999990001": result})
        self.assertEqual(checks[0]["status"], "fidelity_active_on_sale_date")
        self.assertIn("Multa Desc Aparelho Fibra", checks[0]["label"], "o motivo da fidelização aparece para o auditor")
        result["contracts"][0]["contractType"] = "mobile"
        self.assertEqual(self.check(_sale(contract="", saleKind="fibra"), result), "contract_type_mismatch")
        result["contracts"][0]["contractType"] = "fiber"
        self.assertEqual(self.check(_sale(saleKind="aparelho"), result), "contract_type_mismatch")

    def test_line_contract_links_several_mobile_sales_of_the_same_gsm(self):
        device = _sale(saleId="d1", contract="", saleKind="aparelho")
        upgrade = _sale(saleId="d2", contract="", saleKind="plano", saleDate="2026-11-12")
        mobile = ["(61) 99681-0102", "538850002", "Ativo"]
        fiber = ["(00) 00000-0000", "Fiber", "Ativo"]
        self.assertEqual(line_contract_row([mobile], [device, upgrade], "61996810102"), 1)
        self.assertEqual(line_contract_row([fiber, mobile], [device, upgrade], "61996810102"), 2, "pelo telefone")
        self.assertIsNone(line_contract_row([fiber], [device, upgrade], "61996810102"), "contrato único de Fibra não serve")
        self.assertIsNone(line_contract_row([mobile, ["(61) 99681-0102", "538850009", "Cancelado"]], [device, upgrade], "61996810102"),
                          "dois contratos do mesmo telefone: ambíguo")
        self.assertIsNone(line_contract_row([mobile], [device], "61996810102"), "uma venda só usa as regras anteriores")
        self.assertIsNone(line_contract_row([mobile], [device, _sale(saleId="d3", contract="", saleKind="fibra")], "61996810102"))
        self.assertIsNone(line_contract_row([mobile], [device, _sale(saleId="d3", contract="", saleKind="plano", transactionMatched=False)], "61996810102"))
        rows = [{"Criação": "11/11/2026", "Expiração": "11/11/2027"}]
        contract = _contract(rows)
        contract.update(associationMethod="unique_line_contract", matchedSaleIds=["d1", "d2"], contractType="mobile")
        checks = evaluate_sale_checks({"61999990001": [device, upgrade]}, {"61999990001": {"status": "completed", "contracts": [contract]}})
        self.assertEqual([check["status"] for check in checks], ["no_fidelity_on_sale_date", "fidelity_active_on_sale_date"],
                         "cada venda é conferida na sua própria data")

    def test_client_list_pages_link_the_fiber_account(self):
        # Cliente com 4 códigos na tela "Buscar Clientes" (dados fictícios): móvel x2, Fibra e outra.
        pages = [
            {"rowIndex": 1, "contractType": "mobile", "text": "Dados do Cliente Pós-Pago\nTelefone (61) 99681-0102\nContrato 538850002"},
            {"rowIndex": 2, "contractType": "mobile", "text": "Dados do Cliente Controle\nTelefone (61) 98123-6836"},
            {"rowIndex": 3, "contractType": "fiber", "text": "Dados do Cliente Fiber\nInstalação 70000-000"},
            {"rowIndex": 4, "contractType": "unknown", "text": "Conta encerrada"},
        ]
        fibra = _sale(saleId="f1", contract="12345102", saleKind="fibra")
        port = _sale(saleId="p1", contract="", saleKind="plano")
        links = associate_client_pages(pages, [fibra, port], "61996810102")
        self.assertIn((3, ["f1"], "unique_fiber_row"), links, "a Fibra vai para a única conta de Fibra")
        self.assertIn((1, ["p1"], "unique_phone_row"), links, "a linha móvel vai para a conta que mostra o GSM")
        # Número do contrato visível numa conta: vale o número.
        self.assertEqual(associate_client_pages(pages, [_sale(saleId="x", contract="538850002", saleKind="plano")], "61996810102"),
                         [(1, ["x"], "exact_contract_in_page")])
        # Uma conta não lida: nada por tipo (só o número exato).
        broken = pages[:3] + [{"rowIndex": 4, "error": True}]
        self.assertEqual(associate_client_pages(broken, [fibra], "61996810102"), [])
        # Duas contas de Fibra: ambíguo.
        two = pages + [{"rowIndex": 5, "contractType": "fiber", "text": ""}]
        self.assertEqual(associate_client_pages(two, [fibra], "61996810102"), [])
        # Venda sem vínculo com o Thalles nunca é associada por tipo.
        self.assertEqual(associate_client_pages(pages, [_sale(saleId="f2", contract="", saleKind="fibra", transactionMatched=False)], "61996810102"), [])

    def test_client_list_without_link_is_pending_not_fidelity_error(self):
        result = {"status": "completed", "clientList": True, "contracts": []}
        self.assertEqual(self.check(_sale(), result), "contract_not_found_in_client_pages")
        self.assertEqual(self.check(_sale(), {"status": "completed", "contracts": []}), "contract_not_matched")

    def test_contract_type_and_phone_on_page(self):
        self.assertEqual(classify_contract_headings(["", "Dados do Cliente Fiber"]), "fiber")
        self.assertEqual(classify_contract_headings(["Dados do Cliente Pós-Pago"]), "mobile")
        self.assertEqual(classify_contract_headings(["Contrato"]), "unknown")
        self.assertTrue(page_shows_gsm("Telefone: (61) 99681-0102", "5561996810102"))
        self.assertFalse(page_shows_gsm("Contrato 61996810102999", "61996810102"))

    def test_contract_number_not_in_cbcf_falls_back_to_line_or_type(self):
        rows = [{"Criação": "01/01/2026", "Expiração": "01/01/2028"}]
        contract = _contract(rows)
        contract["associationMethod"] = "unique_phone_row"
        check = evaluate_sale_checks({"61999990001": [_sale(contract="98072597")]}, {"61999990001": {"status": "completed", "contracts": [contract]}})[0]
        self.assertEqual(check["status"], "fidelity_active_on_sale_date")
        self.assertIn("não aparece no CBCF", check["label"])
        exact = _contract(rows)
        check = evaluate_sale_checks({"61999990001": [_sale()]}, {"61999990001": {"status": "completed", "contracts": [exact]}})[0]
        self.assertNotIn("não aparece no CBCF", check["label"])
        mobile = ["(61) 99681-0102", "538850002", "Ativo"]
        sales = [_sale(saleId="a", contract="98072597", saleKind="aparelho"), _sale(saleId="b", contract="", saleKind="plano")]
        self.assertEqual(line_contract_row([mobile], sales, "61996810102"), 1)


if __name__ == "__main__":
    unittest.main()
