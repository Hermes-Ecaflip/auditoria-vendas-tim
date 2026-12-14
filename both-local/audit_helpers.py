"""Funções auxiliares reutilizadas pelo robô local de auditoria CBCF."""
from __future__ import annotations

import re
import unicodedata
from datetime import date, datetime
from typing import Any


# Retorna somente dígitos, preservando zeros à esquerda.
def digits_only(value: Any) -> str:
    """Return only decimal digits while preserving leading zeroes."""
    return "".join(character for character in str(value or "") if character.isdigit())


# Interpreta os formatos de data encontrados nos relatórios Datasys e CBCF.
def parse_audit_date(value: Any) -> date | None:
    """Parse the date formats currently encountered in Datasys/CBCF exports."""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value or "").strip()
    if not text:
        return None
    for pattern in ("%Y-%m-%d", "%d%m%Y", "%Y%m%d", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d/%m/%y"):
        try:
            return datetime.strptime(text[:10], pattern).date()
        except ValueError:
            continue
    return None


# Normaliza cabeçalhos para localizar colunas com nomes diferentes.
def normalized_header(value: Any) -> str:
    """Normalize a Portuguese table header for stable matching."""
    normalized = unicodedata.normalize("NFKD", str(value or ""))
    without_accents = "".join(character for character in normalized if not unicodedata.combining(character))
    return re.sub(r"[^a-z]", "", without_accents.casefold())


# Confirma que a tela informa explicitamente que uma aba de fidelização está vazia.
def has_explicit_empty_fidelity_state(text: Any) -> bool:
    normalized = unicodedata.normalize("NFKD", str(text or "")).casefold()
    normalized = "".join(character for character in normalized if not unicodedata.combining(character))
    normalized = re.sub(r"\s+", " ", normalized).strip()
    patterns = (
        r"\bnenhum(?:a)?\s+(?:registro(?:s)?|fidelizac(?:ao|oes)|beneficio(?:s)?|dados?)\b",
        r"\bnao\s+(?:ha|existe(?:m)?|possui)\s+(?:nenhum(?:a)?\s+)?(?:registro(?:s)?|fidelizac(?:ao|oes)|beneficio(?:s)?|dados?)\b",
        r"\bsem\s+(?:registro(?:s)?|fidelizac(?:ao|oes)|beneficio(?:s)?|dados?)\b",
        r"\bnao\s+(?:foram encontrad[oa]s?|foi encontrad[oa])\s+(?:nenhum(?:a)?\s+)?(?:registro(?:s)?|fidelizac(?:ao|oes))\b",
    )
    return any(re.search(pattern, normalized) for pattern in patterns)


# Extrai as datas de início e fim de fidelidade de um registro.
def fidelity_period(row: dict[str, Any]) -> tuple[date | None, date | None]:
    """Extract fidelity start/expiry dates using recognized visible CBCF headers."""
    start_value = end_value = None
    for key, value in row.items():
        key_norm = normalized_header(key)
        if key_norm in {
            "criacao", "datacriacao", "datadecriacao",
            "inicio", "datainicio", "iniciovigencia",
        }:
            start_value = value
        elif key_norm in {
            "expiracao", "dataexpiracao", "datadeexpiracao",
            "fim", "datafim", "fimvigencia",
        }:
            end_value = value
    return parse_audit_date(start_value), parse_audit_date(end_value)


# Compara o número completo do contrato, inclusive quando a célula traz rótulos e outros campos.
def contract_number_matches(expected_contract: Any, cells: list[Any]) -> bool:
    """Match a full contract token; never accept a substring of a different identifier."""
    expected = digits_only(expected_contract)
    if not expected:
        return False
    separated_digits = r"[.\s/\-]*".join(re.escape(character) for character in expected)
    token_pattern = re.compile(rf"(?<!\d){separated_digits}(?!\d)")
    contract_label_pattern = re.compile(
        r"(?:n[uú]mero\s+do\s+)?(?:n[º°o.]?\s*)?contrato(?:\s+do\s+cliente)?"
        r"(?:\s*(?:n[º°o.]?))?\s*[:#-]?\s*$",
        re.IGNORECASE,
    )
    for cell in cells:
        text = str(cell or "").strip()
        if digits_only(text) == expected:
            return True
        for match in token_pattern.finditer(text):
            if contract_label_pattern.search(text[:match.start()]):
                return True
    return False


# Permite inferir contrato pelo GSM somente quando a relação é única e segura.
def can_infer_unique_gsm_contract(sales_count: int, contracts_count: int, sale: dict[str, Any]) -> bool:
    """Allow CBCF date checks only for a uniquely linked, uniquely returned contract."""
    return (
        sales_count == 1
        and contracts_count == 1
        and sale.get("transactionMatched") is True
        and not sale.get("contract")
        and sale.get("contractAmbiguous") is not True
        and sale.get("saleDateAmbiguous") is not True
        and sale.get("cpfCnpjAmbiguous") is not True
    )
