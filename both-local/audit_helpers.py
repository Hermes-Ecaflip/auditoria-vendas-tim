"""Funções auxiliares reutilizadas pelo robô local de auditoria CBCF."""
from __future__ import annotations

import re
import unicodedata
from datetime import date, datetime, timedelta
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


# Motivo da fidelização (ex.: "Multa TIM Controle", "Multa Desc Aparelho Fibra"), mostrado ao auditor.
def fidelity_reason(row: dict[str, Any]) -> str:
    for key, value in row.items():
        if normalized_header(key) == "motivo":
            return re.sub(r"\s+", " ", str(value or "")).strip()[:80]
    return ""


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
# (ex.: "(61) 90000-3954 | 123456789 | Ativo"; a Fibra aparece como "(00) 00000-0000 | Fiber").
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


def phone_rows(rows: list[list[Any]], gsm: Any) -> list[int]:
    """Linhas (1-based) da lista de contratos cujo telefone é o GSM informado."""
    target = _national_gsm(gsm)
    return [
        index for index, cells in enumerate(rows or [], start=1)
        if target and any(_PHONE_CELL.match(str(cell or "").strip()) and _national_gsm(cell) == target for cell in (cells or []))
    ]


def phone_contract_row(rows: list[list[Any]], gsm: Any) -> int | None:
    """Número da única linha da lista cujo telefone é o GSM. Com contratos antigos encerrados da mesma linha, a única ativa."""
    hits = phone_rows(rows, gsm)
    if len(hits) > 1:
        hits = [index for index in hits if not contract_row_cancelled(rows[index - 1])]
    return hits[0] if len(hits) == 1 else None


def sale_phone_row(rows: list[list[Any]], sales: list[dict[str, Any]], gsm: Any) -> int | None:
    """Linha do contrato pelo telefone da venda; na portabilidade, também pelo número portado (o GSM pode ser provisório)."""
    found = phone_contract_row(rows, gsm)
    ported = {sale.get("portedGsm") or "" if sale.get("portability") is True else "" for sale in sales or []}
    if found is None and not phone_rows(rows, gsm) and len(ported) == 1:
        found = phone_contract_row(rows, ported.pop())
    return found


# Linha de contrato de Fibra na lista do CBCF: o telefone vem zerado e o status/tipo traz "Fiber"
# (ex.: "(00) 00000-0000 | Fiber | Ativo"). Usado para não trocar contrato móvel por Fibra.
_FIBER_WORD = re.compile(r"\b(?:fiber|fibra|ultrafibra)\b")
FIBER_SALE_KINDS = {"fibra"}
MOBILE_SALE_KINDS = {"plano", "aparelho", "acessorio_tim"}
PRODUCT_SALE_KINDS = {"aparelho", "acessorio_tim"}


def contract_kind(sale: dict[str, Any]) -> Any:
    """Tipo do contrato a procurar: aparelho/acessório vendido pela Fibra ("Ultra Fibra") fica no contrato da Fibra."""
    return "fibra" if sale.get("fiberLine") is True else sale.get("saleKind")


def is_fiber_contract_row(cells: list[Any]) -> bool:
    """True quando alguma célula da linha identifica o contrato como Fibra."""
    return any(_FIBER_WORD.search(_plain(cell)) for cell in (cells or []))


def no_fiber_account(accounts: list[dict[str, Any]]) -> bool:
    """True quando todos os contratos do cliente foram lidos e todos são de linha móvel: a Fibra não está no CBCF.

    Tela não lida, tipo não reconhecido ou linha sem telefone de verdade: não dá para afirmar (False).
    """
    def mobile(account: dict[str, Any]) -> bool:
        cells = account.get("cells")
        phone = not cells or any(re.fullmatch(r"\(?[1-9]\d\)?\s*9?\d{4}-?\d{4}", str(cell).strip()) for cell in cells)
        return not account.get("error") and account.get("contractType") == "mobile" and phone
    return bool(accounts) and all(mobile(account) for account in accounts)


def fiber_contract_row(rows: list[list[Any]]) -> int | None:
    """Número (1-based) da única linha de Fibra na lista de contratos; nenhuma ou várias: None."""
    hits = [index for index, cells in enumerate(rows or [], start=1) if is_fiber_contract_row(cells)]
    return hits[0] if len(hits) == 1 else None


def row_kind_compatible(sale_kind: Any, cells: list[Any]) -> bool:
    """Venda de Fibra só se associa a contrato de Fibra; plano, aparelho e acessório, a contrato móvel."""
    if sale_kind in FIBER_SALE_KINDS:
        return is_fiber_contract_row(cells)
    if sale_kind in MOBILE_SALE_KINDS:
        return not is_fiber_contract_row(cells)
    return True


# Status "Cancelado" ou "Desativado" na lista de contratos do CBCF (Telefone | Código do Contrato | Status).
# Regra 18: cancelamento ainda não tem regra da gerência — nunca vira erro nem aprovação.
_CANCELLED_STATUS = re.compile(r"^(?:cancelad|desativad)[oa]s?\b")


def contract_row_cancelled(cells: list[Any]) -> bool:
    """True quando alguma célula da linha do contrato é um status de linha encerrada ("Cancelado" ou "Desativado")."""
    return any(_CANCELLED_STATUS.match(_plain(cell)) for cell in (cells or []))


_FIDELITY_STATUS_HEADERS = {
    "status", "situacao", "estado", "statusdafidelizacao", "situacaodafidelizacao",
    "motivodoencerramento", "motivoencerramento", "motivodecancelamento", "motivocancelamento",
}


def fidelity_row_cancelled(row: dict[str, Any]) -> bool:
    """Linha de fidelização com status ou motivo de cancelamento (não comprova a venda sem regra da gerência)."""
    for key, value in (row or {}).items():
        if normalized_header(key) in _FIDELITY_STATUS_HEADERS and "cancel" in _plain(value):
            return True
    return "cancel" in _plain(fidelity_reason_text(row or {}))


def contract_type_mismatch(sale_kind: Any, contract_type: Any) -> bool:
    """Contrato aberto de tipo incompatível com a venda (tipo desconhecido não conta como divergência)."""
    return (sale_kind in FIBER_SALE_KINDS and contract_type == "mobile") or (
        sale_kind in MOBILE_SALE_KINDS and contract_type == "fiber"
    )


def line_contract_row(rows: list[list[Any]], sales: list[dict[str, Any]], gsm: Any) -> int | None:
    """Várias vendas móveis do mesmo GSM sem número de contrato (ex.: aparelho + troca de plano).

    A linha móvel pertence a um único contrato: o único contrato móvel da lista, ou a única linha
    cujo telefone é o GSM. Só vale se todas as vendas forem de plano/aparelho/acessório TIM e cada
    uma estiver vinculada e com data (sem número de contrato ou com número que não aparece no CBCF).
    Nada disso: None (fica pendente).
    """
    sales = sales or []
    if len(sales) < 2 or any(contract_kind(sale) not in MOBILE_SALE_KINDS for sale in sales):
        return None
    if not all(linkable_sale(sale) for sale in sales):
        return None
    rows = rows or []
    if len(rows) == 1:
        return 1 if not is_fiber_contract_row(rows[0]) else None
    return sale_phone_row(rows, sales, gsm)


def classify_contract_headings(headings: list[Any]) -> str:
    """Tipo do contrato aberto pelos títulos da página: "fiber", "mobile" ou "unknown"."""
    for heading in headings or []:
        text = _plain(heading)
        if any(term in text for term in ("fiber", "fibra", "ultrafibra", "banda larga")):
            return "fiber"
        if any(term in text for term in ("pos-pago", "pre-pago", "cliente movel", "dados do cliente movel", "cliente controle")):
            return "mobile"
    return "unknown"


def classify_contract_page(headings: list[Any], text: Any = "") -> str:
    """Tipo do contrato pelos títulos; sem título reconhecido, pela linha "Dados do Cliente Fiber/Pós-Pago" da tela."""
    found = classify_contract_headings(headings)
    if found != "unknown":
        return found
    return classify_contract_headings([line for line in str(text or "").splitlines() if "dados do cliente" in _plain(line)])


def contract_tariff_plan(text: Any) -> str:
    """Plano verdadeiro da linha: campo "Plano Tarifário" da página do contrato. "" quando não aparece ou está vazio."""
    match = re.search(r"plano\s+tarif[aá]rio[ \t]*:?\s*([^\n\t]+)", str(text or ""), re.IGNORECASE)
    value = match.group(1).strip() if match else ""
    return "" if _plain(value).rstrip(":") in ("servicos", "lista de servicos", "pacote de minutos", "n/a") else value[:80]


# Telefone escrito na página do contrato (com ou sem parênteses, hífen ou espaço).
_PHONE_IN_TEXT = re.compile(r"(?<!\d)(?:\+?55\s*)?\(?(\d{2})\)?\s*(\d{4,5})[-\s]?(\d{4})(?!\d)")


def page_shows_gsm(text: Any, gsm: Any) -> bool:
    target = _national_gsm(gsm)
    return bool(target) and any(
        "".join(match.groups()) == target for match in _PHONE_IN_TEXT.finditer(str(text or ""))
    )


def linkable_sale(sale: dict[str, Any]) -> bool:
    """Venda vinculada ao Thalles, sem ambiguidade e com data: pode ser associada pela linha ou pelo tipo.

    Vale também para venda com número de contrato que não aparece no CBCF: a coluna Contrato do
    Datasys nem sempre traz o contrato CBCF (já trouxe GSM, protocolo e contrato de outro sistema).
    """
    return (
        sale.get("transactionMatched") is True
        and sale.get("contractAmbiguous") is not True
        and sale.get("saleDateAmbiguous") is not True
        and sale.get("cpfCnpjAmbiguous") is not True
        and parse_audit_date(sale.get("saleDate")) is not None
    )


def associate_client_pages(
    pages: list[dict[str, Any]], sales: list[dict[str, Any]], gsm: Any
) -> list[tuple[int, list[str], str]]:
    """Associa vendas às contas abertas a partir da lista "Buscar Clientes" do CBCF.

    Quando a busca do GSM cai na lista de clientes (Código do Cliente | Nome | Resp. Pagamento),
    cada linha é uma conta (móvel, Fibra...) sem telefone nem número de contrato visíveis. Depois
    de abrir cada conta, a venda vai para:
    1. a única conta cuja página mostra o número de contrato da venda; senão,
    2. Fibra: a única conta de Fibra; plano/aparelho/acessório: a única conta móvel que mostra o
       GSM, ou a única conta móvel. Só com todas as contas lidas (sem falha) e venda vinculada.
    Devolve (linha, ids das vendas, método).
    """
    pages = pages or []
    readable = [page for page in pages if not page.get("error")]
    complete = bool(pages) and len(readable) == len(pages)
    links: list[tuple[int, list[str], str]] = []
    linked: set[str] = set()
    for sale in sales or []:
        contract = sale.get("contract", "")
        if not contract:
            continue
        hits = [page for page in readable
                if contract_number_matches(contract, [line for line in str(page.get("text", "")).splitlines() if line.strip()])]
        if len(hits) == 1:
            links.append((hits[0]["rowIndex"], [sale["saleId"]], "exact_contract_in_page"))
            linked.add(sale["saleId"])
    if not complete:
        return links
    rest = [sale for sale in sales or [] if sale["saleId"] not in linked and linkable_sale(sale)]
    fiber_sales = [sale for sale in rest if contract_kind(sale) in FIBER_SALE_KINDS]
    mobile_sales = [sale for sale in rest if contract_kind(sale) in MOBILE_SALE_KINDS]
    fiber_pages = [page for page in readable if page.get("contractType") == "fiber"]
    mobile_pages = [page for page in readable if page.get("contractType") == "mobile"]
    if len(fiber_sales) == 1 and len(fiber_pages) == 1:
        links.append((fiber_pages[0]["rowIndex"], [fiber_sales[0]["saleId"]], "unique_fiber_row"))
    if mobile_sales:
        with_gsm = [page for page in mobile_pages if page_shows_gsm(page.get("text"), gsm)]
        target = with_gsm[0] if len(with_gsm) == 1 else mobile_pages[0] if len(mobile_pages) == 1 else None
        if target is not None:
            method = "unique_phone_row" if len(mobile_sales) == 1 else "unique_line_contract"
            links.append((target["rowIndex"], sorted(sale["saleId"] for sale in mobile_sales), method))
    return links


def associate_accounts_by_line(
    pages: list[dict[str, Any]], sales: list[dict[str, Any]], gsm: Any
) -> list[tuple[int, list[str], str]]:
    """Associação pelos cadastros do CPF/CNPJ, quando a busca pelo GSM não achou a linha.

    Igual a associate_client_pages, mas a linha móvel só vale com o telefone da venda (ou o número portado) na
    tela: o cadastro pode ter outra linha, que não é a vendida.
    """
    shown = {page["rowIndex"]: page.get("text") for page in pages or []}
    links = [link for link in associate_client_pages(pages, sales, gsm)
             if link[2] in {"exact_contract_in_page", "unique_fiber_row"} or page_shows_gsm(shown.get(link[0]), gsm)]
    if any(page.get("error") for page in pages or []):
        return links
    linked = {sale_id for _, ids, _ in links for sale_id in ids}
    for sale in sales or []:
        if sale["saleId"] in linked or contract_kind(sale) not in MOBILE_SALE_KINDS or not linkable_sale(sale):
            continue
        if sale.get("portability") is not True or not sale.get("portedGsm"):
            continue
        hits = [page for page in pages if page.get("contractType") == "mobile" and page_shows_gsm(page.get("text"), sale["portedGsm"])]
        if len(hits) == 1:
            links.append((hits[0]["rowIndex"], [sale["saleId"]], "unique_phone_row"))
    return links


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


# ------------------------------------------------------------
# Regras oficiais da gerência para a fidelização (PRINCIPIOS/REGRAS_AUDITORIA_GERENCIA.md, seção 4)
# ------------------------------------------------------------
# Janela: a fidelização precisa começar em até 15 dias corridos contando a data da venda como dia 1
# (venda no dia 10 → aceita início do dia 10 ao dia 24). Início antes da venda é fidelização anterior.
FIDELITY_WINDOW_DAYS = 15

# Status finais: aprovam (fidelity_in_window) ou comprovam a ausência depois de consulta completa.
FINAL_CBCF_STATUSES = {"fidelity_in_window", "no_fidelity_in_window", "no_fidelity_rows", "no_contract_found", "fidelity_reason_incompatible", "line_not_found"}
# Status de versões anteriores (regra antiga: vigência na data da venda). Não aprovam nem reprovam.
LEGACY_CBCF_STATUSES = {"fidelity_active_on_sale_date", "no_fidelity_on_sale_date"}

# Famílias de motivo (tabela PROVISÓRIA, a validar com os motivos reais do CBCF — homologação H17).
_REASON_FAMILIES = (
    # "TIM Live" é a Fibra (ex.: categoria "Benefício", motivo "Taxa Habilitação TIM Live": é a fidelização da Fibra).
    ("fibra", re.compile(r"fibra|fiber|ultrafibra|banda\s*larga|tim\s*live|\blive\b")),
    ("acessorio", re.compile(r"acessori")),
    ("aparelho", re.compile(r"aparelho|smartphone|celular|subsidi")),
    ("plano", re.compile(r"plano|controle|\bpos\b|pos[\s-]*pago|black|familia|express|\bfit\b")),
    # "Super Desc Fidel" (categoria "Benefício") é a fidelização do plano (decisão de 22/12/2026, todos os planos móveis): nasce na ativação ou no upgrade, com
    # 12 meses e multa. Só comprova venda de plano; aparelho, acessório e Fibra têm motivo próprio.
    ("desconto_plano", re.compile(r"super\s*desc")),
)
# Benefício/desconto avulso não é a fidelização do produto vendido. Sem outra
# família reconhecida no texto, o motivo é incompatível (decisão do responsável, 17/12/2026: relatório conferido).
_BENEFIT_PATTERN = re.compile(r"beneficio|super\s*desc|desconto")
# Motivos aceitos por tipo de venda. Para venda móvel, motivo de Fibra nunca é compatível.
_COMPATIBLE_FAMILIES = {
    "plano": {"plano", "desconto_plano"},
    # Produto precisa da própria fidelização; a do plano não comprova (decisão do responsável, 24/12/2026).
    "aparelho": {"aparelho"},
    "acessorio_tim": {"acessorio"},
    "fibra": {"fibra"},
}


# Pacote do Thalles feito até 3 dias antes do lançamento no Datasys: a fidelização nasce com o pacote, e a janela
# conta da data dele (decisão do responsável, 22/12/2026). O mesmo limite está em src/audit-engine.js.
PACKAGE_LEAD_DAYS = 3


def fidelity_window_base(sale: dict[str, Any], sale_date: date) -> date:
    """Dia 1 da janela: a data do pacote, se for de 1 a 3 dias antes da venda; senão, a data da venda."""
    package_date = parse_audit_date(sale.get("packageDate"))
    if package_date and 1 <= (sale_date - package_date).days <= PACKAGE_LEAD_DAYS:
        return package_date
    return sale_date


def fidelity_window_bounds(sale_date: date) -> tuple[date, date]:
    """Primeiro e último dia aceitos para o início da fidelização (inclusive)."""
    return sale_date, sale_date + timedelta(days=FIDELITY_WINDOW_DAYS - 1)


def fidelity_window(sale: dict[str, Any], sale_date: date) -> tuple[date, date]:
    """Primeiro e último dia aceitos para o início da fidelização desta venda.

    Fibra: a fidelização nasce na instalação, que pode vir antes da baixa no Datasys. Vale da data do pacote
    (até 15 dias antes da venda) até 15 dias contando da venda.
    """
    package_date = parse_audit_date(sale.get("packageDate"))
    if sale.get("saleKind") in FIBER_SALE_KINDS and package_date and 1 <= (sale_date - package_date).days <= FIDELITY_WINDOW_DAYS:
        return package_date, fidelity_window_bounds(sale_date)[1]
    return fidelity_window_bounds(fidelity_window_base(sale, sale_date))


def fidelity_reason_text(row: dict[str, Any]) -> str:
    """Motivo e categoria da linha de fidelização, juntos, para classificar a compatibilidade."""
    parts = []
    for key, value in row.items():
        if normalized_header(key) in {"motivo", "categoria", "tipodebeneficio", "tipobeneficio"}:
            parts.append(re.sub(r"\s+", " ", str(value or "")).strip())
    return " ".join(part for part in parts if part)[:160]


def reason_families(text: Any) -> set[str]:
    plain = _plain(text)
    return {family for family, pattern in _REASON_FAMILIES if pattern.search(plain)}


def reason_compatible(sale_kind: Any, row: dict[str, Any]) -> bool | None:
    """True/False pela tabela provisória; None quando o motivo está vazio ou não é reconhecido."""
    text = fidelity_reason_text(row)
    families = reason_families(text)
    if not families and _BENEFIT_PATTERN.search(_plain(text)):
        # Benefício sem família reconhecida; benefício com família (ex.: "... Aparelho Pós Loja") segue a tabela.
        return False
    if not families:
        return None
    allowed = _COMPATIBLE_FAMILIES.get(str(sale_kind or ""))
    if not allowed:
        return None
    if sale_kind in MOBILE_SALE_KINDS and "fibra" in families:
        return False
    return bool(families & allowed)


def sale_reason_compatible(sale: dict[str, Any], row: dict[str, Any]) -> bool | None:
    """reason_compatible para a venda; no produto vendido pela Fibra, a palavra "Fibra" no motivo não atrapalha."""
    kind = sale.get("saleKind")
    if kind in PRODUCT_SALE_KINDS and sale.get("fiberLine") is True and reason_families(fidelity_reason_text(row)) & _COMPATIBLE_FAMILIES[kind]:
        return True
    return reason_compatible(kind, row)


def reason_of_other_sale(sale: dict[str, Any], row: dict[str, Any]) -> bool:
    """Motivo que com certeza não é o do produto vendido: benefício/desconto ou, no produto, só a fidelização do plano ou da Fibra."""
    if sale_reason_compatible(sale, row) is not False:
        return False
    text = fidelity_reason_text(row)
    return bool(_BENEFIT_PATTERN.search(_plain(text))) or (
        sale.get("saleKind") in PRODUCT_SALE_KINDS and not reason_families(text) & {"aparelho", "acessorio"})


def _format_date(value: date | None) -> str:
    return value.strftime("%d/%m/%Y") if value else "data não reconhecida"


def _check(sale: dict[str, Any], status: str, label: str, evidence: dict[str, Any] | None = None) -> dict[str, Any]:
    item = {"saleId": sale["saleId"], "status": status, "label": label}
    if evidence:
        item["evidence"] = evidence
    return item


def _evaluate_fidelity_rows(
    sale: dict[str, Any], sale_date: date, rows: list[dict[str, Any]], consulted_on: date, base_evidence: dict[str, Any]
) -> tuple[str, str, dict[str, Any]]:
    """Aplica a janela de 15 dias e a compatibilidade do motivo às linhas de fidelização de um contrato comprovado."""
    window_start, window_end = fidelity_window(sale, sale_date)
    window_closed = consulted_on > window_end
    evidence = {
        **base_evidence,
        "windowStart": window_start.isoformat(),
        "windowEnd": window_end.isoformat(),
        "consultedOn": consulted_on.isoformat(),
    }
    if window_start != sale_date:
        evidence["windowFrom"] = "package"
    origin = "da venda" if window_start == sale_date else "da data do pacote no Thalles"
    window_text = f"{_format_date(window_start)} a {_format_date(window_end)}"
    starts = [fidelity_period(row)[0] for row in rows]
    in_window = [(row, start) for row, start in zip(rows, starts) if start and window_start <= start <= window_end]
    compatible = [(row, start) for row, start in in_window if sale_reason_compatible(sale, row) is True]
    if compatible:
        active = [(row, start) for row, start in compatible if not fidelity_row_cancelled(row)]
        row, start = min(active or compatible, key=lambda item: item[1])
        day = (start - window_start).days + 1
        if day > FIDELITY_WINDOW_DAYS:  # Fibra com pacote anterior: conta da venda
            day = (start - sale_date).days + 1
        reason = fidelity_reason(row) or fidelity_reason_text(row)
        evidence.update(fidelityStart=start.isoformat(), fidelityReason=reason, fidelityDay=day)
        if not active:
            # Regra 18: cancelamento sem regra definida — não aprova nem reprova (conservador).
            evidence.update(fidelityCancelled=True)
            return (
                "fidelity_cancelled",
                f"Fidelização compatível iniciada em {_format_date(start)} (dia {day} de {FIDELITY_WINDOW_DAYS}; motivo: {reason}), "
                "mas registrada como cancelada no CBCF — regra de cancelamento aguardando a gerência",
                evidence,
            )
        return (
            "fidelity_in_window",
            f"Fidelização compatível iniciada em {_format_date(start)} (dia {day} de {FIDELITY_WINDOW_DAYS}; motivo: {reason})",
            evidence,
        )
    if in_window:
        reasons = list(dict.fromkeys(fidelity_reason_text(row) or "motivo vazio" for row, _ in in_window))
        evidence.update(fidelityStart=in_window[0][1].isoformat(), fidelityReason="; ".join(reasons[:3]))
        if all(reason_of_other_sale(sale, row) for row, _ in in_window):
            # Só fidelizações de motivo incompatível (ex.: benefício/desconto) no prazo: a fidelização criada na venda
            # não é a do produto vendido → erro (decisão do responsável, 17/12/2026). Com a janela ainda aberta a
            # venda volta a ser consultada (o app reconsulta) e passa a aprovada se a fidelização correta surgir.
            open_note = "" if window_closed else f"; janela ({window_text}) ainda aberta na consulta: será consultada de novo"
            return (
                "fidelity_reason_incompatible",
                "Fidelização do produto vendido não criada: no prazo só há motivo incompatível (motivo: "
                + "; ".join(reasons[:3]) + ")" + open_note,
                evidence,
            )
        return (
            "fidelity_reason_unverified",
            "Fidelização iniciada no prazo, mas o motivo não comprova a operação vendida (motivo: "
            + "; ".join(reasons[:3]) + "); conferir",
            evidence,
        )
    if any(start is None for start in starts):
        return "period_indeterminate", "Contrato identificado; data de início de alguma fidelização não foi reconhecida", evidence
    if not window_closed:
        return (
            "fidelity_window_open",
            f"Nenhuma fidelização iniciada ainda; a janela de {FIDELITY_WINDOW_DAYS} dias ({window_text}) "
            f"não terminou na data da consulta ({_format_date(consulted_on)}). Consultar de novo depois do prazo",
            evidence,
        )
    latest = max(((row, start) for row, start in zip(rows, starts) if start), key=lambda item: item[1], default=None)
    detail = ""
    if latest:
        reason = fidelity_reason(latest[0]) or fidelity_reason_text(latest[0])
        detail = f"; a mais recente começou em {_format_date(latest[1])}" + (f" (motivo: {reason})" if reason else "")
        evidence.update(latestFidelityStart=latest[1].isoformat(), latestFidelityReason=reason)
    return (
        "no_fidelity_in_window",
        f"Nenhuma fidelização iniciada entre {window_text} (15 dias a partir {origin}){detail}",
        evidence,
    )


def fiber_contract_without_fidelity(sale: dict[str, Any], contracts: list[dict[str, Any]], consulted_on: date | None = None) -> dict[str, Any] | None:
    """Cliente com vários contratos de Fibra, todos lidos, e nenhum com a fidelização da venda no prazo.

    Seja qual for o contrato da venda, a resposta é a mesma: não há fidelização (erro, ou prazo ainda aberto). Devolve o
    contrato que representa a resposta; None quando algum contrato não foi lido por completo ou deixa dúvida (pendente).
    """
    order = ["fidelity_in_window", "fidelity_reason_incompatible", "fidelity_window_open", "no_fidelity_in_window", "no_fidelity_rows"]
    ranked = []
    for contract in contracts:
        # Contrato encerrado: a fidelização que ele teve diz se é o da venda (linha desativada) ou um contrato antigo.
        reading = {**contract, "contractCancelled": False}
        status = evaluate_sale_checks({"": [sale]}, {"": {"status": "completed", "contracts": [reading]}}, consulted_on)[0]["status"]
        if status not in order or (status == "fidelity_in_window" and contract.get("contractCancelled") is not True):
            return None
        ranked.append((order.index(status), contract.get("contractCancelled") is True, len(ranked), contract))
    return min(ranked, key=lambda item: item[:3])[3] if ranked else None


def _fidelity_tables(contract: dict[str, Any]) -> list[dict[str, Any]]:
    """Tabelas de fidelização lidas nas abas Correntes e Terminadas."""
    data = contract.get("fidelities")
    tabs = [data.get(tab) for tab in ("current", "terminated")] if isinstance(data, dict) else []
    return [table for tab in tabs if isinstance(tab, list) for table in tab if isinstance(table, dict) and isinstance(table.get("rows"), list)]


def evaluate_sale_checks(
    expected_sales_by_gsm: dict[str, list[dict[str, Any]]],
    results_by_gsm: dict[str, dict[str, Any]],
    consulted_on: date | None = None,
) -> list[dict[str, Any]]:
    """Avalia cada venda contra a coleta CBCF do seu GSM (regras oficiais da gerência).

    - Sem contrato pelo GSM: só é erro depois da busca por CPF/CNPJ concluída, com ausência
      explícita no GSM e no CPF; sem CPF, com cadastro no CPF ou com falha → pendente.
    - Contrato exato obrigatório (ou associação única e segura); Fibra nunca em contrato móvel.
    - Fidelização: início em até 15 dias contando a venda como dia 1, com motivo compatível.
      Pacote do Thalles de 1 a 3 dias antes da venda: o dia 1 é a data do pacote.
      Fidelização anterior ao dia 1 não comprova. Janela ainda aberta → pendente.
    - Falha técnica nunca é erro.
    """
    consulted_on = consulted_on or date.today()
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
            sale_matches = [contract for contract in contracts_for_gsm if sale["saleId"] in contract.get("matchedSaleIds", [])]
            if gsm_result.get("lookup") == "document" and not sale_matches:
                # Venda de Fibra: a busca pelo CPF/CNPJ é a busca completa (regra 15). Fibra que não aparece por ela é erro,
                # mesmo dentro dos 15 dias (decisão do responsável, 24/12/2026). Dúvida ou falha de leitura: pendente.
                person_searches = gsm_result.get("personSearches") or []
                confirmed = all(search.get("noResultConfirmed") is True for search in person_searches)
                if not person_searches or any(search.get("status") != "completed" for search in person_searches):
                    sale_checks.append(_check(sale, "person_search_incomplete", "Fibra: a pesquisa pelo CPF/CNPJ não foi concluída"))
                elif any(search.get("fiberAbsent") is True for search in person_searches):
                    sale_checks.append(_check(sale, "no_contract_found", "O cliente tem cadastro no CBCF, mas só com linha móvel: nenhum contrato de Fibra"))
                elif any(int(search.get("clientCount") or 0) > 0 for search in person_searches):
                    sale_checks.append(_check(sale, "person_records_unlinked", "Fibra: o CPF/CNPJ tem cadastro no CBCF, mas nenhuma conta de Fibra pôde ser associada com segurança à venda; conferir manualmente"))
                else:
                    sale_checks.append(_check(sale, "no_contract_found" if confirmed else "line_not_found", "Nenhum cadastro no CBCF pelo CPF/CNPJ do cliente da Fibra" + (" (ausência confirmada)" if confirmed else " (busca concluída, sem mensagem explícita de ausência)")))
                continue
            if gsm_result.get("status") == "no_contract_found" and not sale_matches and gsm_result.get("clientList") is True:
                sale_checks.append(_check(sale, "contract_not_found_in_client_pages", "O CBCF listou cadastros para esta venda e nenhum contrato pôde ser associado com segurança; conferir manualmente"))
                continue
            if gsm_result.get("status") == "no_contract_found" and not sale_matches:
                person_searches = gsm_result.get("personSearches") or []
                if not person_searches:
                    sale_checks.append(_check(sale, "person_search_missing", "Nenhum contrato pelo GSM e a busca obrigatória pelo CPF/CNPJ não foi feita (documento ausente ou ambíguo na venda)"))
                    continue
                if any(search.get("status") != "completed" for search in person_searches):
                    sale_checks.append(_check(sale, "person_search_incomplete", "GSM sem contrato e pesquisa por CPF/CNPJ não concluída"))
                    continue
                if any(int(search.get("clientCount") or 0) > 0 for search in person_searches):
                    sale_checks.append(_check(sale, "person_records_unlinked", "O CPF/CNPJ tem cadastro no CBCF, mas nenhum contrato pôde ser associado com segurança à venda; conferir manualmente"))
                    continue
                if gsm_result.get("noResultConfirmed") is not True or not all(search.get("noResultConfirmed") is True for search in person_searches):
                    # Busca pelo GSM e pelo CPF/CNPJ concluídas, nenhum contrato nem cadastro visível, mas sem a mensagem
                    # explícita de ausência em alguma delas. Decisão do responsável (17/12/2026, relatório conferido):
                    # é "Linha não localizada no CBCF" (erro), distinto da ausência confirmada por mensagem.
                    sale_checks.append(_check(sale, "line_not_found", "Linha não localizada no CBCF: nenhum contrato pelo GSM e nenhum cadastro pelo CPF/CNPJ (buscas concluídas, sem mensagem explícita de ausência)"))
                    continue
                sale_checks.append(_check(sale, "no_contract_found", "Nenhum contrato no CBCF pelo GSM nem pelo CPF/CNPJ (ausência confirmada nas duas buscas)"))
                continue
            matches = sale_matches
            if not expected_contract:
                if not (len(matches) == 1 and matches[0].get("associationMethod") in {
                    "unique_gsm_single_sale", "unique_portability_gsm_single_sale", "unique_phone_row", "unique_fiber_row",
                    "unique_line_contract", "unique_fiber_row_by_document", "unique_fiber_fidelity_in_window", "all_fiber_without_fidelity",
                }):
                    listed, same = int(gsm_result.get("contractsAvailable") or 0), gsm_result.get("samePhoneContracts")
                    detail = "" if not listed or same is None else f" ({listed} contratos no cadastro; " + ("nenhum mostra o telefone da venda)" if not same else f"{same} com o telefone da venda)")
                    sale_checks.append(_check(sale, "sale_contract_missing", "Número do contrato não veio no relatório e não foi possível provar um contrato CBCF único para a venda" + detail))
                    continue
            if not matches:
                if gsm_result.get("clientList") is True:
                    sale_checks.append(_check(sale, "contract_not_found_in_client_pages", "O CBCF listou várias contas do cliente e nenhuma pôde ser associada com segurança à venda; conferir manualmente"))
                elif gsm_result.get("contractListComplete") is False:
                    sale_checks.append(_check(sale, "fidelity_read_incomplete", "Lista de contratos do CBCF não foi lida por completo"))
                else:
                    sale_checks.append(_check(sale, "contract_not_matched", "Contrato da venda não localizado no CBCF: o número do relatório não aparece e não houve associação segura pela linha ou pelo tipo"))
                continue
            if len(matches) != 1:
                sale_checks.append(_check(sale, "ambiguous_contract_match", "Mais de um contrato CBCF corresponde ao número informado"))
                continue
            contract = matches[0]
            checks_before = len(sale_checks)
            base_evidence = {
                "associationMethod": contract.get("associationMethod", "exact_contract"),
                "contractType": contract.get("contractType", "unknown"),
            }
            # Código do contrato CBCF (coluna "Contrato CBCF" do relatório): o informado, senão o do título da conta.
            contract_code = re.sub(r"\D", "", str(contract.get("contractCode") or ""))
            if not contract_code:
                found = re.search(r"\d{6,}", str(contract.get("heading") or ""))
                contract_code = found.group(0) if found else ""
            if contract_code:
                base_evidence["contractCode"] = contract_code[:20]
            if contract_type_mismatch(contract_kind(sale), contract.get("contractType")):
                sale_checks.append(_check(sale, "contract_type_mismatch", "Contrato associado é de outro tipo (Fibra × linha móvel); contrato móvel não comprova Fibra", base_evidence))
                continue
            if contract.get("contractCancelled") is True:
                # A fidelização lida acompanha a explicação, mas não aprova: a linha já foi encerrada (regra 18).
                rows = [row for table in _fidelity_tables(contract) for row in table["rows"] if isinstance(row, dict)]
                created = [f"{fidelity_reason(row) or fidelity_reason_text(row) or 'sem motivo'} de {_format_date(fidelity_period(row)[0])}"
                           for row in rows if fidelity_period(row)[0]]
                detail = ". Fidelização que o contrato teve: " + ", ".join(created[:3]) if created else ". Nenhuma fidelização foi encontrada no contrato"
                sale_checks.append(_check(sale, "contract_cancelled", "A linha desta venda está desativada no CBCF" + detail, {**base_evidence, "contractCancelled": True}))
                continue
            if contract.get("status") != "completed":
                sale_checks.append(_check(sale, "fidelity_read_incomplete", "Contrato identificado, mas a leitura das fidelizações ficou incompleta", base_evidence))
                continue
            if not sale_date:
                sale_checks.append(_check(sale, "sale_date_missing", "Contrato identificado; data da venda não foi reconhecida", base_evidence))
                continue
            fidelity_rows = [row for table in _fidelity_tables(contract) for row in table["rows"] if isinstance(row, dict)]
            if not fidelity_rows:
                empty = contract.get("fidelityTabsEmptyConfirmed") or {}
                window_start, window_end = fidelity_window(sale, sale_date)
                if not (empty.get("current") is True and empty.get("terminated") is True):
                    sale_checks.append(_check(sale, "fidelity_read_incomplete", "Abas de fidelização sem linhas e sem mensagem explícita de vazio", base_evidence))
                elif consulted_on <= window_end:
                    sale_checks.append(_check(sale, "fidelity_window_open", f"Nenhuma fidelização ainda; a janela de {FIDELITY_WINDOW_DAYS} dias ({_format_date(window_start)} a {_format_date(window_end)}) não terminou na data da consulta", {**base_evidence, "windowStart": window_start.isoformat(), "windowEnd": window_end.isoformat(), "consultedOn": consulted_on.isoformat()}))
                else:
                    sale_checks.append(_check(sale, "no_fidelity_rows", "Contrato identificado; nenhuma linha de fidelização nas abas Correntes e Terminadas", base_evidence))
                continue
            status, label, evidence = _evaluate_fidelity_rows(sale, sale_date, fidelity_rows, consulted_on, base_evidence)
            sale_checks.append(_check(sale, status, label, evidence))
            if expected_contract and len(sale_checks) > checks_before and contract.get("associationMethod") not in {
                "exact_contract", "exact_contract_in_page", None
            }:
                sale_checks[-1]["label"] += " (o número de contrato do relatório não aparece no CBCF; contrato associado pela linha ou pelo tipo)"
    return sale_checks
