"""Verificador de dados pessoais no repositório (prevenção antes de commit, push ou release).

Uso:
  python scripts/check_sensitive_data.py                  # arquivos do Git (rastreados + novos não ignorados)
  python scripts/check_sensitive_data.py arquivo ...      # só os arquivos indicados
  python scripts/check_sensitive_data.py --referencia RelPlanilhaVendas.xls --referencia pacotes.csv
      # compara também com os valores de planilhas reais LOCAIS (que nunca entram no Git).

A saída traz arquivo:linha, o tipo do achado e o valor MASCARADO — nunca o valor completo.
Código de saída 1 quando há achados. Roda no CI pelo teste tests/test_sensitive_data.py.

Convenção dos dados fictícios em testes e documentação (o que o verificador aceita):
- CPF/CNPJ com dígito verificador INVÁLIDO de propósito (ex.: 900.000.001-00, 90.000.000/0001-00);
- celular com o bloco 0000 no número do assinante (ex.: 61 9 0000-0001) ou bloco repetido (9999, 8888…);
- IMEI e ICCID sintéticos, com sequência longa de zeros (ex.: 350000000000017, 8955000000000000017).
Linha revisada que precise de exceção (ex.: CNPJ público de empresa) leva o marcador "dados-ficticios-revisados";
o total de exceções aparece no resumo para quem revisa.
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import re
import subprocess
import sys
import unicodedata
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PRAGMA = "dados-ficticios-revisados"
SKIP_DIRS = ("vendor/", ".git/", "node_modules/")
MAX_BYTES = 5 * 1024 * 1024
# Planilhas, exportações e bancos locais nunca são versionados (podem conter dados de clientes).
FORBIDDEN_FILES = re.compile(r"\.(?:xls|xlsx|xlsm|xlsb|ods|csv|db|sqlite3?)$", re.I)
ALLOWED_FIXTURES = re.compile(r"^tests/fixtures/.+\.csv$", re.I)

CPF_RE = re.compile(r"(?<![\d\w])(\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11})(?![\d\w])")
CNPJ_RE = re.compile(r"(?<![\d\w])(\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}|\d{14})(?![\d\w])")
MOBILE_RE = re.compile(r"(?<![\d\w])(?:\+?55[\s.-]?)?\(?([1-9]{2})\)?[\s.-]?9[\s.]?(\d{4})[\s.-]?(\d{4})(?![\d\w])")
IMEI_RE = re.compile(r"(?<![\d\w])(\d{15})(?![\d\w])")
ICCID_RE = re.compile(r"(?<![\d\w])(8955\d{15,16})(?![\d\w])")


@dataclass(frozen=True)
class Finding:
    path: str
    line: int
    kind: str
    masked: str

    def __str__(self) -> str:
        return f"{self.path}:{self.line}: {self.kind} {self.masked}"


def digits(value: str) -> str:
    return re.sub(r"\D", "", value)


def mask(value: str) -> str:
    """Mantém só os 2 primeiros e os 2 últimos caracteres significativos."""
    clean = digits(value) or value
    return clean[:2] + "*" * max(0, len(clean) - 4) + clean[-2:] if len(clean) > 4 else "*" * len(clean)


def mask_name(value: str) -> str:
    return " ".join(word[:2] + "*" * max(0, len(word) - 2) for word in value.split())


def cpf_valid(number: str) -> bool:
    if len(number) != 11 or len(set(number)) == 1:
        return False
    values = [int(char) for char in number]
    for size in (9, 10):
        total = sum(values[index] * (size + 1 - index) for index in range(size))
        if (total * 10) % 11 % 10 != values[size]:
            return False
    return True


def cnpj_valid(number: str) -> bool:
    if len(number) != 14 or len(set(number)) == 1:
        return False
    values = [int(char) for char in number]
    for size, weights in ((12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]), (13, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])):
        remainder = sum(value * weight for value, weight in zip(values[:size], weights)) % 11
        if (0 if remainder < 2 else 11 - remainder) != values[size]:
            return False
    return True


def luhn_valid(number: str) -> bool:
    total = 0
    for index, char in enumerate(reversed(number)):
        value = int(char)
        if index % 2 == 1:
            value *= 2
            if value > 9:
                value -= 9
        total += value
    return total % 10 == 0


def fictitious_mobile(block1: str, block2: str) -> bool:
    subscriber = block1 + block2
    return "0000" in subscriber or bool(re.fullmatch(r"(\d)\1{3}", block1))


def looks_like_fictitious_mobile(number: str) -> bool:
    match = re.fullmatch(r"([1-9]{2})9(\d{4})(\d{4})", number)
    return bool(match) and fictitious_mobile(match.group(2), match.group(3))


def scan_line(line: str) -> list[tuple[str, str]]:
    found: list[tuple[str, str]] = []
    for match in CPF_RE.finditer(line):
        number = digits(match.group(1))
        # 11 dígitos sem máscara na faixa fictícia de celular são telefone, não CPF.
        if cpf_valid(number) and not ("." not in match.group(1) and looks_like_fictitious_mobile(number)):
            found.append(("CPF com dígito verificador válido", number))
    for match in CNPJ_RE.finditer(line):
        number = digits(match.group(1))
        if cnpj_valid(number):
            found.append(("CNPJ com dígito verificador válido", number))
    for match in MOBILE_RE.finditer(line):
        if not fictitious_mobile(match.group(2), match.group(3)):
            found.append(("celular fora da faixa fictícia (use 9 0000-xxxx)", match.group(1) + "9" + match.group(2) + match.group(3)))
    for match in IMEI_RE.finditer(line):
        number = match.group(1)
        if not number.startswith("8955") and luhn_valid(number) and "00000" not in number:
            found.append(("IMEI não sintético (Luhn válido)", number))
    for match in ICCID_RE.finditer(line):
        if "000000" not in match.group(1):
            found.append(("ICCID não sintético", match.group(1)))
    return found


def _plain(value: str) -> str:
    text = unicodedata.normalize("NFD", str(value or ""))
    return re.sub(r"\s+", " ", "".join(char for char in text if unicodedata.category(char) != "Mn")).strip().lower()


@dataclass
class Reference:
    numbers: set[str]
    names: set[str]


# Colunas de dados pessoais nas planilhas de referência (pelo cabeçalho). Só elas entram na comparação:
# datas, valores e códigos de produto não são dado pessoal e gerariam falso positivo.
PERSONAL_COLUMNS = (
    ("documento", re.compile(r"cpf|cnpj|documento")),
    ("telefone", re.compile(r"msisdn|gsm|fone|telefone|celular|linha")),
    ("contrato", re.compile(r"contrato")),
    ("aparelho", re.compile(r"imei|iccid|serial|chip")),
    ("protocolo", re.compile(r"protocolo|ordem|pedido|id do pacote|idpacote")),
    ("nome", re.compile(r"cliente|vendedor|consultor|nome|titular")),
)
# Textos de preenchimento que aparecem nas colunas de nome ("Cliente não identificado", "Não informado"…).
PLACEHOLDER_NAME = re.compile(r"^(?:nao|sem|cliente|consumidor|vendedor|loja|nome)\b|identificad|informad")
NOT_PERSONAL_COLUMN = re.compile(r"plano|loja|filial|produto|oferta|tipo|status|modalidade|operacao|grupo|descricao|data|valor|motivo|situacao")


def _read_reference_sheets(path: Path) -> list[list[list[str]]]:
    if path.suffix.lower() == ".csv":
        text = path.read_bytes().decode("utf-8-sig", errors="replace")
        # Separador = o mais frequente no cabeçalho; campos entre aspas podem ter quebras de linha.
        delimiter = max(",;\t", key=text.split("\n", 1)[0].count)
        return [[list(row) for row in csv.reader(io.StringIO(text), delimiter=delimiter)]]
    # .xls/.xlsx: lê com a biblioteca de planilhas já empacotada no projeto (Node). Nada é impresso.
    script = (
        "const XLSX=require(process.argv[1]);const wb=XLSX.readFile(process.argv[2]);"
        "process.stdout.write(JSON.stringify(wb.SheetNames.map(n=>XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1,defval:'',raw:false}))));"
    )
    result = subprocess.run(["node", "-e", script, str(ROOT / "vendor" / "xlsx-js-style.bundle.js"), str(path)],
                            capture_output=True, check=True)
    return [[[str(cell) for cell in row] for row in sheet] for sheet in json.loads(result.stdout.decode("utf-8"))]


def _trivial(number: str) -> bool:
    return len(set(number)) <= 2 or number in "01234567890123456789" or number in "98765432109876543210"


def _column_kind(header: str) -> str:
    text = _plain(header)
    if not text or NOT_PERSONAL_COLUMN.search(text) and not re.search(r"cpf|cnpj|msisdn|gsm|imei|iccid|contrato", text):
        return ""
    return next((kind for kind, pattern in PERSONAL_COLUMNS if pattern.search(text)), "")


def load_reference(paths: list[Path]) -> Reference:
    reference = Reference(set(), set())
    for path in paths:
        for rows in _read_reference_sheets(path):
            header_index = next((index for index, row in enumerate(rows) if sum(1 for cell in row if str(cell).strip()) > 5), None)
            if header_index is None:
                continue
            header = rows[header_index]
            header_texts = {_plain(cell) for cell in header}
            kinds = [_column_kind(cell) for cell in header]
            for row in rows[header_index + 1:]:
                for index, cell in enumerate(row[: len(kinds)]):
                    kind = kinds[index]
                    if not kind:
                        continue
                    text = str(cell)
                    if kind == "nome":
                        name = _plain(text)
                        if (len(name) >= 10 and len(name.split()) >= 2 and not re.search(r"\d", name) and name not in header_texts
                                and not PLACEHOLDER_NAME.search(name)):
                            reference.names.add(name)
                        continue
                    for number in {digits(text)} | set(re.findall(r"\d{7,}", text)):
                        if 7 <= len(number) <= 20 and not _trivial(number):
                            reference.numbers.add(number)
                            if number.startswith("55") and len(number) in (12, 13):
                                reference.numbers.add(number[2:])
    return reference


def scan_text(path: str, text: str, reference: Reference | None = None) -> tuple[list[Finding], int]:
    findings: list[Finding] = []
    suppressed = 0
    for number, line in enumerate(text.splitlines(), 1):
        hits = scan_line(line)
        if reference:
            for match in re.finditer(r"\d(?:[\d.\-/() +]*\d)?", line):
                candidates = {digits(match.group(0))} | set(re.findall(r"\d+", match.group(0)))
                hits.extend(("valor de planilha real", value) for value in candidates if value in reference.numbers)
            if reference.names:
                plain_line = _plain(line)
                hits.extend(("nome de planilha real", name) for name in reference.names if name in plain_line)
        if hits and PRAGMA in line:
            suppressed += len(hits)
            continue
        for kind, value in hits:
            findings.append(Finding(path, number, kind, mask_name(value) if kind.startswith("nome") else mask(value)))
    return findings, suppressed


def repository_files() -> list[str]:
    output = subprocess.run(["git", "-C", str(ROOT), "ls-files", "-co", "--exclude-standard", "-z"],
                            capture_output=True, check=True).stdout.decode("utf-8")
    return sorted(path for path in output.split("\0") if path)


def check(files: list[str] | None = None, reference: Reference | None = None) -> tuple[list[Finding], int, int]:
    """Retorna (achados, exceções revisadas, arquivos lidos)."""
    findings: list[Finding] = []
    suppressed = 0
    scanned = 0
    for relative in files if files is not None else repository_files():
        relative = relative.replace("\\", "/")
        path = Path(relative) if Path(relative).is_absolute() else ROOT / relative
        if any(relative.startswith(prefix) for prefix in SKIP_DIRS) or not path.is_file():
            continue
        if FORBIDDEN_FILES.search(relative) and not ALLOWED_FIXTURES.search(relative):
            findings.append(Finding(relative, 0, "planilha/exportação/banco no repositório", path.name[:2] + "…"))
            continue
        if path.stat().st_size > MAX_BYTES:
            continue
        data = path.read_bytes()
        if b"\0" in data[:8192]:
            continue
        scanned += 1
        file_findings, file_suppressed = scan_text(relative, data.decode("utf-8", errors="replace"), reference)
        findings.extend(file_findings)
        suppressed += file_suppressed
    return findings, suppressed, scanned


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("files", nargs="*", help="arquivos a verificar (padrão: os do Git)")
    parser.add_argument("--referencia", action="append", default=[], type=Path,
                        help="planilha real local (.xls/.xlsx/.csv) para comparar; nunca é copiada nem impressa")
    args = parser.parse_args(argv)
    reference = load_reference(args.referencia) if args.referencia else None
    findings, suppressed, scanned = check(args.files or None, reference)
    for finding in findings:
        print(finding)
    summary = f"{scanned} arquivo(s) verificados; {len(findings)} achado(s); {suppressed} exceção(ões) revisada(s)."
    if reference:
        summary += f" Referência local: {len(reference.numbers)} valores numéricos e {len(reference.names)} nomes (não impressos)."
    print(summary)
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main())
