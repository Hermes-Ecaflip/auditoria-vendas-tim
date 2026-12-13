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


# Compara o número completo do contrato, evitando correspondências parciais.
def contract_number_matches(expected_contract: Any, cells: list[Any]) -> bool:
    """Require an exact numeric-cell match; never accept a substring."""
    expected = digits_only(expected_contract)
    if not expected:
        return False
    return any(digits_only(cell) == expected for cell in cells)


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
