"""Testes das funções auxiliares de datas, documentos, contratos e fidelidade."""
import sys
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "both-local"))

from audit_helpers import can_infer_unique_gsm_contract, contract_number_matches, fidelity_period, has_explicit_empty_fidelity_state, parse_audit_date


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
        sale = {"transactionMatched": True, "contract": "", "contractAmbiguous": False, "saleDateAmbiguous": False}
        self.assertTrue(can_infer_unique_gsm_contract(1, 1, sale))
        self.assertFalse(can_infer_unique_gsm_contract(2, 1, sale))
        self.assertFalse(can_infer_unique_gsm_contract(1, 2, sale))

    def test_unique_gsm_contract_never_infers_unmatched_or_ambiguous_sales(self):
        sale = {"transactionMatched": False, "contract": "", "contractAmbiguous": False, "saleDateAmbiguous": False}
        self.assertFalse(can_infer_unique_gsm_contract(1, 1, sale))
        sale["transactionMatched"] = True
        sale["contractAmbiguous"] = True
        self.assertFalse(can_infer_unique_gsm_contract(1, 1, sale))


if __name__ == "__main__":
    unittest.main()
