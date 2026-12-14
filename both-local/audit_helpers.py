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
# Aceita AAAA-MM-DD, DD/MM/AAAA, DD-MM-AAAA, DD.MM.AAAA, DD/MM/AA, DDMMAAAA e AAAAMMDD,
# com ou sem hora. Datas impossíveis, anos fora de 1900–2100 ou 8 dígitos ambíguos
# devolvem None (a data não é inventada).
_DATE_PATTERNS = ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d/%m/%y", "%d-%m-%y")


def _valid_year(value: date) -> bool:
    return 1900 <= value.year <= 2100


def parse_audit_date(value: Any) -> date | None:
    """Parse the date formats currently encountered in Datasys/CBCF exports."""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value or "").strip()
    if not text:
        return None
    token = re.split(r"[\sT]", text, maxsplit=1)[0]
    if re.fullmatch(r"\d{8}", token):
        candidates = []
        for pattern in ("%Y%m%d", "%d%m%Y"):
            try:
                parsed = datetime.strptime(token, pattern).date()
            except ValueError:
                continue
            if _valid_year(parsed):
                candidates.append(parsed)
        return candidates[0] if len(set(candidates)) == 1 else None
    for pattern in _DATE_PATTERNS:
        try:
            parsed = datetime.strptime(token, pattern).date()
        except ValueError:
            continue
        return parsed if _valid_year(parsed) else None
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
        # Célula inteira só vale quando contém apenas o número (com separadores visuais);
        # "Tel 6199..." ou "Protocolo 123" não podem confirmar contrato.
        if re.fullmatch(r"[\d.\s/\-]+", text) and digits_only(text) == expected:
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
        and parse_audit_date(sale.get("saleDate")) is not None
    )


# A lista de contratos do CBCF traz uma linha por contrato: Telefone | Código do Contrato | Status
# (ex.: "(61) 99662-7347 | 123456789 | Ativo"; a Fibra aparece como "(00) 00000-0000 | Fiber").
# Quando o relatório não traz o número do contrato e o cadastro tem vários contratos, o contrato da
# venda é a ÚNICA linha cujo telefone é exatamente o GSM da venda. Nenhuma ou mais de uma: sem vínculo.
# Só aceita a célula formatada como telefone, com DDD entre parênteses; um número de contrato
# (só dígitos) nunca é lido como telefone.
_PHONE_CELL = re.compile(r"^\+?(?:55\s*)?\(\d{2}\)\s*\d{4,5}[-\s]?\d{4}$")


def _national_gsm(value: Any) -> str:
    number = digits_only(value)
    if len(number) in (12, 13) and number.startswith("55"):
        number = number[2:]
    return number if len(number) in (10, 11) else ""


def phone_contract_row(rows: list[list[Any]], gsm: Any) -> int | None:
    """Número (1-based) da única linha da lista de contratos cujo telefone é o GSM informado."""
    target = _national_gsm(gsm)
    if not target:
        return None
    hits = [
        index for index, cells in enumerate(rows or [], start=1)
        if any(_PHONE_CELL.match(str(cell or "").strip()) and _national_gsm(cell) == target for cell in (cells or []))
    ]
    return hits[0] if len(hits) == 1 else None


# Controles que nunca podem ser acionados no CBCF (somente leitura é permitida).
_FORBIDDEN_CONTROL = re.compile(
    r"editar|alterar|excluir|deletar|remover|cancelar|inativar|desativar|ativar|encerrar|salvar|gravar|"
    r"confirmar|enviar|aprovar|reprovar|bloquear|desbloquear|renovar|incluir|adicionar|novo|nova|criar|"
    r"estornar|baixar|finalizar|apagar|limpar|transferir|migrar|substituir|resetar|reset",
)
_DETAIL_CONTROL = re.compile(r"detalh|visualiz|consultar|ver fideliza|^ver$|exibir")


def _plain(value: Any) -> str:
    normalized = unicodedata.normalize("NFKD", str(value or ""))
    return "".join(character for character in normalized if not unicodedata.combining(character)).casefold().strip()


def is_safe_detail_control(*labels: Any) -> bool:
    """Only read-only "details/view" controls may be clicked; any editing verb blocks it."""
    text = " ".join(_plain(label) for label in labels if label)
    if not text:
        return False
    return bool(_DETAIL_CONTROL.search(text)) and not _FORBIDDEN_CONTROL.search(text)


# Mensagem explícita de pesquisa sem resultado (sem ela, "zero linhas" é inconclusivo).
def has_explicit_no_result_message(text: Any) -> bool:
    normalized = re.sub(r"\s+", " ", _plain(text))
    patterns = (
        r"\bnenhum(?:a)?\s+(?:cliente|contrato|registro|resultado|assinante|linha)s?\s+(?:foi\s+|foram\s+)?(?:encontrad|localizad)",
        r"\bnao\s+(?:foi|foram)\s+(?:encontrad|localizad)[oa]s?\s+(?:nenhum(?:a)?\s+)?(?:cliente|contrato|registro|resultado|assinante|linha)",
        r"\b(?:cliente|contrato|registro|assinante|linha)s?\s+nao\s+(?:encontrad|localizad)",
        r"\bsem\s+resultados?\b",
        r"\bnenhum resultado\b",
    )
    return any(re.search(pattern, normalized) for pattern in patterns)


FINAL_CBCF_STATUSES = {"fidelity_active_on_sale_date", "no_fidelity_on_sale_date"}


def _check(sale: dict[str, Any], status: str, label: str) -> dict[str, Any]:
    return {"saleId": sale["saleId"], "status": status, "label": label}


def evaluate_sale_checks(
    expected_sales_by_gsm: dict[str, list[dict[str, Any]]],
    results_by_gsm: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """Avalia cada venda contra a coleta CBCF do seu GSM.

    Regras: GSM não consultado ou com falha fica pendente; "sem contrato" só é erro com
    mensagem explícita do CBCF e pesquisa por CPF/CNPJ concluída; contrato exato
    obrigatório (ou inferência única e segura); vigência inclusiva nas duas abas.
    """
    sale_checks: list[dict[str, Any]] = []
    for gsm, sales_for_gsm in expected_sales_by_gsm.items():
        gsm_result = results_by_gsm.get(gsm)
        contracts_for_gsm = gsm_result.get("contracts", []) if gsm_result else []
        for sale in sales_for_gsm:
            sale_date = parse_audit_date(sale.get("saleDate"))
            expected_contract = sale.get("contract", "")
            if sale.get("transactionMatched") is not True:
                sale_checks.append(_check(sale, "sale_transaction_unmatched", "Venda sem vínculo confirmado entre Datasys e Thalles"))
                continue
            if sale.get("saleDateAmbiguous") is True:
                sale_checks.append(_check(sale, "sale_date_ambiguous", "Mais de uma data identificada para as linhas da mesma venda"))
                continue
            if sale.get("contractAmbiguous") is True:
                sale_checks.append(_check(sale, "sale_contract_ambiguous", "Mais de um número de contrato identificado para a mesma venda"))
                continue
            if sale.get("cpfCnpjAmbiguous") is True:
                sale_checks.append(_check(sale, "sale_document_ambiguous", "Mais de um CPF/CNPJ aparece associado às linhas desta venda"))
                continue
            if gsm_result is None:
                sale_checks.append(_check(sale, "cbcf_not_queried", "GSM ainda não consultado no CBCF (lote interrompido); retome a consulta"))
                continue
            if gsm_result.get("status") == "error":
                sale_checks.append(_check(sale, "cbcf_lookup_error", "Falha técnica na consulta CBCF; requer nova tentativa"))
                continue
            if gsm_result.get("status") == "no_contract_found":
                person_searches = gsm_result.get("personSearches") or []
                if any(search.get("status") != "completed" for search in person_searches):
                    sale_checks.append(_check(sale, "person_search_incomplete", "GSM sem contrato e pesquisa por CPF/CNPJ não concluída"))
                    continue
                if gsm_result.get("noResultConfirmed") is not True:
                    sale_checks.append(_check(sale, "search_result_unrecognized", "Nenhum contrato visível, mas o CBCF não exibiu mensagem explícita de ausência; revisar"))
                    continue
                sale_checks.append(_check(sale, "no_contract_found", "Nenhum contrato encontrado no CBCF para o GSM consultado"))
                continue
            matches = [contract for contract in contracts_for_gsm if sale["saleId"] in contract.get("matchedSaleIds", [])]
            if not expected_contract:
                if not (len(matches) == 1 and matches[0].get("associationMethod") in {
                    "unique_gsm_single_sale", "unique_portability_gsm_single_sale", "unique_phone_row"
                }):
                    sale_checks.append(_check(sale, "sale_contract_missing", "Número do contrato não veio no relatório e não foi possível provar um contrato CBCF único para a venda"))
                    continue
            if not matches:
                if gsm_result.get("contractListComplete") is False:
                    sale_checks.append(_check(sale, "fidelity_read_incomplete", "Lista de contratos do CBCF não foi lida por completo"))
                else:
                    sale_checks.append(_check(sale, "contract_not_matched", "Contrato exato não localizado nas linhas visíveis do CBCF"))
                continue
            if len(matches) != 1:
                sale_checks.append(_check(sale, "ambiguous_contract_match", "Mais de um contrato CBCF corresponde ao número informado"))
                continue
            contract = matches[0]
            if contract.get("status") != "completed":
                sale_checks.append(_check(sale, "fidelity_read_incomplete", "Contrato identificado, mas a leitura das fidelizações ficou incompleta"))
                continue
            if not sale_date:
                sale_checks.append(_check(sale, "sale_date_missing", "Contrato identificado; data da venda não foi reconhecida"))
                continue
            fidelity_data = contract.get("fidelities", {})
            fidelity_rows: list[dict[str, Any]] = []
            for tab in ("current", "terminated"):
                tables = fidelity_data.get(tab, []) if isinstance(fidelity_data, dict) else []
                if isinstance(tables, list):
                    for table in tables:
                        if isinstance(table, dict) and isinstance(table.get("rows"), list):
                            fidelity_rows.extend(row for row in table["rows"] if isinstance(row, dict))
            if not fidelity_rows:
                empty = contract.get("fidelityTabsEmptyConfirmed") or {}
                if empty.get("current") is True and empty.get("terminated") is True:
                    sale_checks.append(_check(sale, "no_fidelity_rows", "Contrato identificado; nenhuma linha de fidelização nas abas Correntes e Terminadas"))
                else:
                    sale_checks.append(_check(sale, "fidelity_read_incomplete", "Abas de fidelização sem linhas e sem mensagem explícita de vazio"))
                continue
            periods = [fidelity_period(row) for row in fidelity_rows]
            if any(start <= sale_date <= end for start, end in periods if start and end):
                sale_checks.append(_check(sale, "fidelity_active_on_sale_date", "Há fidelização cuja vigência inclui a data da venda"))
            elif any(start is None or end is None for start, end in periods):
                sale_checks.append(_check(sale, "period_indeterminate", "Contrato identificado; datas de vigência incompletas ou não reconhecidas"))
            else:
                sale_checks.append(_check(sale, "no_fidelity_on_sale_date", "Nenhuma vigência listada inclui a data da venda"))
    return sale_checks
