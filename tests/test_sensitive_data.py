"""Prevenção de dados pessoais: o repositório inteiro passa no verificador e os detectores funcionam.

As amostras "parecidas com reais" são montadas em tempo de execução (dígito verificador calculado aqui),
para que este arquivo não contenha nenhum CPF, CNPJ, telefone, IMEI ou ICCID que o verificador aponte.
"""
from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import check_sensitive_data as checker  # noqa: E402


def _cpf_with_valid_digits(base9: str) -> str:
    values = [int(char) for char in base9]
    for size in (9, 10):
        values.append((sum(values[index] * (size + 1 - index) for index in range(size)) * 10) % 11 % 10)
    return "".join(map(str, values))


def _cnpj_with_valid_digits(base12: str) -> str:
    values = [int(char) for char in base12]
    for weights in ([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]):
        remainder = sum(value * weight for value, weight in zip(values, weights)) % 11
        values.append(0 if remainder < 2 else 11 - remainder)
    return "".join(map(str, values))


def _luhn(body: str) -> str:
    total = 0
    for index, char in enumerate(reversed(body)):
        value = int(char)
        if index % 2 == 0:
            value *= 2
            if value > 9:
                value -= 9
        total += value
    return body + str((10 - total % 10) % 10)


def _kinds(text: str) -> list[str]:
    findings, _ = checker.scan_text("amostra.txt", text)
    return [finding.kind for finding in findings]


class SensitiveDataTests(unittest.TestCase):
    def test_repository_has_no_findings(self):
        findings, _suppressed, scanned = checker.check()
        self.assertGreater(scanned, 20)
        self.assertEqual([str(finding) for finding in findings], [],
                         "Há dado com cara de real no repositório. Use valores fictícios (ver scripts/check_sensitive_data.py).")

    def test_valid_cpf_is_flagged_and_fictitious_is_accepted(self):
        # Base sem "9" na 3ª posição: sem máscara, CPF assim não se confunde com celular (DDD + 9).
        valid = _cpf_with_valid_digits("123" + "456" + "789")
        self.assertIn("CPF com dígito verificador válido", _kinds("cliente " + valid))
        formatted = f"{valid[:3]}.{valid[3:6]}.{valid[6:9]}-{valid[9:]}"
        self.assertIn("CPF com dígito verificador válido", _kinds("cliente " + formatted))
        broken = valid[:9] + str((int(valid[9]) + 1) % 10) + valid[10]
        self.assertEqual(_kinds("cliente " + broken), [])
        self.assertEqual(_kinds("CPF fictício 900.000.001-00"), [])

    def test_valid_cnpj_is_flagged(self):
        valid = _cnpj_with_valid_digits("11" + "444" + "777" + "0001")
        self.assertIn("CNPJ com dígito verificador válido", _kinds("empresa " + valid))
        self.assertEqual(_kinds("CNPJ fictício 90.000.001/0001-00"), [])

    def test_mobile_numbers_outside_the_fictitious_range_are_flagged(self):
        real_looking = "61" + "9" + "8123" + "4567"
        self.assertIn("celular fora da faixa fictícia (use 9 0000-xxxx)", _kinds("linha " + real_looking))
        masked = "(61) 9" + "8123" + "-" + "4567"
        self.assertIn("celular fora da faixa fictícia (use 9 0000-xxxx)", _kinds("linha " + masked))
        for fictitious in ("61900000001", "(61) 90000-0001", "+55 61 99999-0000", "6198888" + "0042"):
            self.assertEqual(_kinds("linha " + fictitious), [], fictitious)

    def test_imei_and_iccid(self):
        real_imei = _luhn("35" + "693803" + "564380")
        self.assertIn("IMEI não sintético (Luhn válido)", _kinds("imei " + real_imei))
        self.assertEqual(_kinds("imei " + _luhn("35000000" + "000017")), [])
        real_iccid = "8955" + "0406" + "3709" + "3293" + "0469"
        self.assertIn("ICCID não sintético", _kinds("chip " + real_iccid))
        self.assertEqual(_kinds("chip 8955000000000000469"), [])

    def test_spreadsheets_are_never_versioned(self):
        with tempfile.TemporaryDirectory() as directory:
            for name in ("RelPlanilhaVendas.xls", "pacotes.csv", "relatorio.xlsx"):
                (Path(directory) / name).write_text("x", encoding="utf-8")
            findings, _, _ = checker.check([str(Path(directory) / name) for name in ("RelPlanilhaVendas.xls", "pacotes.csv", "relatorio.xlsx")])
        self.assertEqual(len(findings), 3)
        self.assertTrue(all(finding.kind.startswith("planilha") for finding in findings))

    def test_reviewed_exception_is_counted_not_hidden(self):
        valid = _cnpj_with_valid_digits("11" + "444" + "777" + "0001")
        findings, suppressed = checker.scan_text("doc.md", f"CNPJ público {valid} ({checker.PRAGMA})")
        self.assertEqual(findings, [])
        self.assertEqual(suppressed, 1)

    def test_reference_mode_compares_with_local_spreadsheet_without_printing_values(self):
        secret_phone = "61" + "9" + "7345" + "1288"
        secret_contract = "8" + "4417" + "302"
        with tempfile.TemporaryDirectory() as directory:
            sheet = Path(directory) / "referencia.csv"
            sheet.write_text("Cliente;GSM;Contrato;Loja;Plano;Status\nFulano Ficticio de Tal;" + secret_phone + ";" + secret_contract
                             + ";Loja;Plano;Ativo\n", encoding="utf-8")
            reference = checker.load_reference([sheet])
            sample = Path(directory) / "codigo.js"
            sample.write_text("// contrato " + secret_contract + " do cliente fulano ficticio de tal\n", encoding="utf-8")
            findings, _, _ = checker.check([str(sample)], reference)
        kinds = sorted(finding.kind for finding in findings)
        self.assertEqual(kinds, ["nome de planilha real", "valor de planilha real"])
        rendered = "\n".join(str(finding) for finding in findings)
        self.assertNotIn(secret_contract, rendered)
        self.assertNotIn("fulano ficticio de tal", rendered.lower())


if __name__ == "__main__":
    unittest.main()
