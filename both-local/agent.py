# ROBÔ CBCF (BOTH): automação local do navegador, pesquisa de contratos e leitura de fidelidades.
from __future__ import annotations

import asyncio
import hashlib
import os
import re
import unicodedata
from collections.abc import Awaitable, Callable
from datetime import datetime, date
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from playwright.async_api import BrowserContext, Page, async_playwright

from fastapi.middleware.trustedhost import TrustedHostMiddleware

from audit_helpers import (
    can_infer_unique_gsm_contract, linkable_sale, associate_accounts_by_line, associate_client_pages, classify_contract_page, contract_kind, contract_tariff_plan, no_fiber_account, is_fiber_contract_row, contract_number_matches, contract_row_cancelled, fiber_contract_row, fiber_contract_without_fidelity, line_contract_row, phone_rows, sale_phone_row, row_kind_compatible, digits_only, evaluate_sale_checks, fidelity_period,
    has_explicit_empty_fidelity_state, has_explicit_no_result_message, is_safe_detail_control, parse_audit_date,
)

ROOT = Path(__file__).resolve().parent
PROFILE_DIR = Path(os.environ.get("BOTH_PROFILE_DIR", str(ROOT / ".both-profile"))).expanduser().resolve()
CBCF_URL = "https://cbcf.timbrasil.com.br/cbcf-online/home.htm"
MAX_CONTRACTS_PER_GSM = 500
# Contas abertas, no máximo, quando a busca do GSM cai na lista "Buscar Clientes".
MAX_CLIENT_PAGES_PER_GSM = 10

app = FastAPI(title="Both Local Agent", version="1.11.0")
# Somente a interface local pode acionar o robô. A origem "null" (arquivos locais e
# iframes isolados de qualquer site) foi removida: permitiria que uma página externa
# consultasse o CBCF com a sessão do operador. Origens extras só por configuração explícita.
ALLOWED_ORIGINS = [
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://127.0.0.1:5500",
    "http://localhost:5500",
] + [origin.strip() for origin in os.environ.get("BOTH_EXTRA_ORIGINS", "").split(",") if origin.strip().startswith(("http://", "https://"))]
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)
# Bloqueia DNS rebinding: o agente só responde a requisições endereçadas ao próprio PC.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])

_playwright = None
_context: BrowserContext | None = None
_page: Page | None = None
_lock = asyncio.Lock()
# Um lote CBCF por vez: um segundo lote no mesmo navegador atrapalharia a navegação do primeiro.
_batch_lock = asyncio.Lock()
# Linhas clicáveis da lista de contratos/contas do CBCF.
CONTRACT_ROW_SELECTOR = 'tr[onclick*="contratosCliente.htm"]:visible'
# Lista "Buscar Clientes" (clientes.htm): uma linha por cadastro, que abre "Dados do Cliente" (detalheCliente.htm).
CLIENT_ROW_SELECTOR = 'tr[onclick*="detalheCliente.htm"]:visible'
# Identificadores de auditoria e de lote devolvidos à interface (sem dados pessoais).
_SAFE_ID = re.compile(r"[A-Za-z0-9_-]{1,80}")
_state: dict[str, Any] = {
    "browser": "stopped",
    "cbcfsession": "not_started",
    "message": "Agente local iniciado; navegador ainda não aberto.",
    "progress": {"running": False, "total": 0, "processed": 0, "errors": 0, "pending": 0, "stage": "Aguardando início."},
}
_headless = False
_window_minimized = False
_restore_window_bounds: dict[str, int] | None = None
_person_search_cache: dict[str, tuple[float, dict[str, Any]]] = {}
PERSON_SEARCH_CACHE_SECONDS = 15 * 60


# Fecha a sessão do navegador automatizado e libera os recursos associados.
async def _close_browser() -> None:
    global _context, _playwright, _page, _headless, _window_minimized, _restore_window_bounds
    if _context:
        await _context.close()
    if _playwright:
        await _playwright.stop()
    _context = None
    _playwright = None
    _page = None
    _headless = False
    _window_minimized = False
    _restore_window_bounds = None
    _state.update(browser="stopped", cbcfsession="not_started")


# Abre o navegador que será usado para acessar o CBCF.
async def _launch_browser(headless: bool) -> None:
    global _playwright, _context, _page, _headless, _window_minimized, _restore_window_bounds
    _playwright = await async_playwright().start()
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    executable_path = _find_browser_executable()
    _context = await _playwright.chromium.launch_persistent_context(
        user_data_dir=str(PROFILE_DIR), headless=headless,
        viewport={"width": 1440, "height": 950},
        # Sem flags que escondam a automação do portal: o CBCF deve ver o navegador
        # como ele é (não contornar mecanismos de segurança/detecção da operadora).
        **({"executable_path": executable_path} if executable_path else {}),
    )
    _page = _context.pages[0] if _context.pages else await _context.new_page()
    _headless = headless
    _window_minimized = False
    _restore_window_bounds = None
    _context.on("page", _on_browser_page)


# Registra novas abas abertas durante a automação.
def _on_browser_page(page: Page) -> None:
    """Não minimiza nem alterna o estado da janela quando o CBCF abre uma aba."""
    return


# Localiza um navegador instalado que possa ser controlado pelo Playwright.
def _find_browser_executable() -> str | None:
    roots = [
        Path(os.environ.get("PLAYWRIGHT_BROWSERS_PATH", "")),
        ROOT.parent / "build" / "windows" / "playwright-browsers",
    ]
    candidates = [
        "chromium-1255/chrome-win64/chrome.exe",
        "chromium-1255/chrome-win/chrome.exe",
        "chromium-1255/chrome-win64/chrome-headless-shell.exe",
    ]
    for root in roots:
        if not str(root):
            continue
        for relative in candidates:
            candidate = root / relative
            if candidate.is_file():
                return str(candidate)
    return None


# Minimiza a janela do navegador sem encerrar a sessão.
async def _minimize_page_window(page: Page) -> None:
    """Compatibilidade com chamadas antigas; a janela CBCF permanece visível."""
    return


# Controla se a janela do navegador fica visível durante a automação.
async def _set_browser_minimized(minimized: bool) -> None:
    """Não altera o estado da janela CBCF automaticamente."""
    return


# Verifica se a sessão atual do CBCF continua autenticada.
async def _has_authenticated_session() -> bool:
    if not _page or _page.is_closed() or "cbcf.timbrasil.com.br" not in _page.url.lower():
        return False
    return bool(await _page.evaluate("""() => [...document.querySelectorAll('a[href]')].some(a => {
      const text = (a.innerText || '').trim().toLocaleUpperCase();
      const visible = !!(a.offsetWidth || a.offsetHeight || a.getClientRects().length);
      return visible && text === 'LOGOUT';
    })"""))


# Confirma a autenticação antes de executar consultas no CBCF.
async def _ensure_user_login() -> bool:
    global _playwright, _context, _page, _headless
    if await _has_authenticated_session():
        # A sessão pode ter sido autenticada manualmente e a janela restaurada
        # entre execuções. Mantém o navegador visível e reutiliza a sessão autenticada.
        if not _headless:
            await _set_browser_minimized(True)
        return True
    if not _page or _page.is_closed() or _headless:
        if _context:
            await _context.close()
        if _playwright:
            await _playwright.stop()
        await _launch_browser(headless=False)
    else:
        await _set_browser_minimized(False)
    await _page.goto(CBCF_URL, wait_until="domcontentloaded", timeout=60000)
    _state.update(browser="running", cbcfsession="portal_open", message="A sessão CBCF expirou. Faça login na janela aberta para continuar a auditoria.")
    _state["progress"].update(stage="Aguardando novo login no CBCF.")
    for _ in range(400):
        await asyncio.sleep(1.5)
        if await _has_authenticated_session():
            await _set_browser_minimized(True)
            _state.update(browser="running", cbcfsession="authenticated", message="CBCF autenticado. Consultas continuarão com a janela do navegador aberta.")
            return True
    return False


async def _session_lost() -> bool:
    """Depois de uma falha: a sessão CBCF expirou (sem o botão LOGOUT)? Falha na verificação conta como perdida."""
    try:
        return not await _has_authenticated_session()
    except Exception:
        return True


@app.get("/health")
# Endpoint simples para verificar se o serviço local está ativo.
async def health() -> dict[str, Any]:
    return {"ok": True, "service": "both-local-agent", "version": app.version}


@app.get("/api/cbcf/status")
# Retorna o estado do navegador e da sessão CBCF.
async def cbcf_status() -> dict[str, Any]:
    global _playwright, _context, _page, _headless
    if _page and not _page.is_closed():
        try:
            current_url = _page.url
            title = await _page.title()
            on_cbcf = "cbcf.timbrasil.com.br" in current_url.lower()
            authenticated = await _has_authenticated_session() if on_cbcf else False
            _state["browser"] = "running"
            _state["cbcfsession"] = "authenticated" if authenticated else ("portal_open" if on_cbcf else "browser_open")
            _state["message"] = "CBCF conectado: sessão autenticada indicada pelo botão LOGOUT." if authenticated else ("Portal CBCF aberto; autenticação ainda não confirmada." if on_cbcf else "Navegador aberto; portal CBCF ainda não está na página atual.")
            if authenticated and not _headless and not _state["progress"].get("running"):
                # Preserve o mesmo contexto autenticado: encerrar a janela e abrir
                # outro Chromium pode invalidar sessões vinculadas ao navegador.
                await _set_browser_minimized(True)
            return {
                **_state,
                "url": current_url,
                "title": title,
                "authenticated": bool(authenticated),
                "authenticated_note": "Indicação baseada no botão LOGOUT visível; a validade pode expirar posteriormente.",
                "progress": dict(_state["progress"]),
            }
        except Exception:
            pass
    return dict(_state)


@app.post("/api/cbcf/start")
# Inicia o navegador e prepara o acesso ao CBCF.
async def start_cbcf() -> dict[str, Any]:
    global _playwright, _context, _page, _headless
    async with _lock:
        if _page and not _page.is_closed():
            await _page.goto(CBCF_URL, wait_until="domcontentloaded")
            await _page.wait_for_timeout(700)
            authenticated = await _has_authenticated_session()
            if not authenticated and _headless:
                await _context.close()
                await _playwright.stop()
                await _launch_browser(headless=False)
                await _page.goto(CBCF_URL, wait_until="domcontentloaded", timeout=60000)
            elif not authenticated:
                await _set_browser_minimized(False)
                await _page.goto(CBCF_URL, wait_until="domcontentloaded", timeout=60000)
            _state.update(browser="running", cbcfsession="authenticated" if authenticated else "portal_open",
                message="Sessão CBCF reutilizada; janela mantida aberta." if authenticated else "Sessão ausente ou expirada. Faça login na janela do CBCF, que permanecerá aberta.")
            return {"ok": True, "authenticated": authenticated,
                "message": _state["message"], "url": _page.url}
        try:
            # Checa primeiro o perfil salvo em segundo plano. Abre janela para login
            # somente se o CBCF não confirmar uma sessão ativa.
            await _launch_browser(headless=False)
            await _page.goto(CBCF_URL, wait_until="domcontentloaded", timeout=60000)
            await _page.wait_for_timeout(700)
            authenticated = await _has_authenticated_session()
            if not authenticated:
                await _context.close()
                await _playwright.stop()
                await _launch_browser(headless=False)
                await _page.goto(CBCF_URL, wait_until="domcontentloaded", timeout=60000)
            _state.update(
                browser="running",
                cbcfsession="authenticated" if authenticated else "portal_open",
                message="Sessão CBCF reutilizada; janela mantida aberta." if authenticated else "CBCF aberto. Faça login diretamente na janela, se solicitado.",
            )
            return {
                "ok": True,
                "authenticated": authenticated,
                "message": "Sessão CBCF reutilizada; janela mantida aberta." if authenticated else "Navegador CBCF aberto. Faça o login diretamente nele.",
                "url": _page.url,
            }
        except Exception as exc:
            await _close_browser()
            raise HTTPException(status_code=500, detail=f"Não foi possível abrir o navegador: {type(exc).__name__}: {exc}")


@app.get("/api/cbcf/inspect")
# Inspeciona a tela do CBCF para identificar os elementos disponíveis.
async def inspect_cbcf() -> dict[str, Any]:
    """Retorna estrutura da interface sem valores de campos ou dados pessoais."""
    if not _page or _page.is_closed():
        raise HTTPException(status_code=409, detail="Abra o CBCF pelo botão Conectar Both primeiro.")
    try:
        url = _page.url
        title = await _page.title()
        structure = await _page.evaluate("""() => {
          const attr = (e, name) => e.getAttribute(name) || '';
          const visible = e => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
          return {
            headings: [...document.querySelectorAll('h1,h2,h3,h4')].map(e => (e.innerText || '').trim()).filter(Boolean).slice(0, 40),
            labels: [...document.querySelectorAll('label')].map(e => (e.innerText || '').trim()).filter(Boolean).slice(0, 80),
            buttons: [...document.querySelectorAll('button,input[type=button],input[type=submit],a')].map(e => ({
              tag: e.tagName.toLowerCase(),
              text: (e.innerText || (e.type === 'hidden' ? '' : e.value) || e.getAttribute('aria-label') || '').trim().slice(0, 100),
              id: e.id || '', name: attr(e, 'name'), role: attr(e, 'role'),
              href: attr(e, 'href'), onclick: attr(e, 'onclick')
            })).filter(x => x.text || x.onclick || x.href).slice(0, 100),
            fields: [...document.querySelectorAll('input,select,textarea')].map(e => ({
              tag: e.tagName.toLowerCase(), type: attr(e, 'type'), id: e.id || '',
              name: attr(e, 'name'), placeholder: attr(e, 'placeholder'),
              ariaLabel: attr(e, 'aria-label'),
              checked: e.type === 'radio' || e.type === 'checkbox' ? e.checked : undefined,
              onclick: attr(e, 'onclick')
            })).slice(0, 100),
            forms: [...document.forms].map((form, index) => ({
              index, id: form.id || '', name: attr(form, 'name'),
              method: (attr(form, 'method') || 'get').toLowerCase(),
              action: attr(form, 'action'), onsubmit: attr(form, 'onsubmit'),
              controls: [...form.querySelectorAll('input,select,textarea,button')].map(e => ({
                tag: e.tagName.toLowerCase(), type: attr(e, 'type'),
                id: e.id || '', name: attr(e, 'name'),
                onclick: attr(e, 'onclick')
              })).slice(0, 80)
            })).slice(0, 20),
            tables: [...document.querySelectorAll('table')].map((table, index) => ({
              index,
              headers: [...table.querySelectorAll('tr:first-child th, tr:first-child td')].map(e => (e.innerText || '').trim()).filter(Boolean).slice(0, 30),
              rowCount: Math.max(0, table.querySelectorAll('tr').length - 1),
              rows: [...table.querySelectorAll('tr')].slice(0, 100).map((row, rowIndex) => ({
                rowIndex, className: typeof row.className === 'string' ? row.className : '',
                onclick: attr(row, 'onclick'), role: attr(row, 'role'),
                cellCount: row.querySelectorAll(':scope > th, :scope > td').length,
                cells: [...row.querySelectorAll(':scope > th, :scope > td')].map((cell, cellIndex) => ({
                  cellIndex, className: typeof cell.className === 'string' ? cell.className : '',
                  onclick: attr(cell, 'onclick'), role: attr(cell, 'role'),
                  controls: [...cell.querySelectorAll('a,button,input[type=button],input[type=submit],[role=button]')].slice(0, 12).map(el => ({
                    tag: el.tagName.toLowerCase(), text: (el.innerText || (el.type === 'hidden' ? '' : el.value) || '').trim().slice(0, 80),
                    href: attr(el, 'href'), onclick: attr(el, 'onclick'),
                    id: el.id || '', name: attr(el, 'name')
                  }))
                }))
              }))
            })).slice(0, 30),
            visibleNavigation: [...document.querySelectorAll('a[href]')].filter(visible).map(a => ({
              text: (a.innerText || '').trim().slice(0, 80),
              href: attr(a, 'href'), onclick: attr(a, 'onclick')
            })).filter(a => a.text || a.onclick).slice(0, 80),
            relevantScripts: [...document.scripts].map(s => s.src).filter(Boolean).slice(0, 30)
          };
        }""")
        return {"ok": True, "url": url, "title": title, "structure": structure}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Falha ao inspecionar interface: {type(exc).__name__}: {exc}")


@app.post("/api/cbcf/search-gsm")
# Pesquisa um contrato pelo número GSM informado.
async def search_gsm(payload: dict[str, Any]) -> dict[str, Any]:
    """Pesquisa um GSM no formulário visível do CBCF e devolve somente resultados visíveis."""
    if not _page or _page.is_closed():
        raise HTTPException(status_code=409, detail="Navegador do Both não está aberto.")
    gsm = "".join(ch for ch in str(payload.get("gsm", "")) if ch.isdigit())
    if len(gsm) < 10 or len(gsm) > 13:
        raise HTTPException(status_code=422, detail="Informe um GSM com 10 a 13 dígitos.")
    if "cbcf.timbrasil.com.br" not in _page.url.lower():
        raise HTTPException(status_code=409, detail="A página atual não é do CBCF.")
    async with _lock:
        try:
            radio = _page.locator("#busca4")
            phone = _page.locator("#txtTelefone")
            submit = _page.locator("#btnBuscar")
            # A consulta anterior pode deixar o CBCF em clientes.htm (detalhes do cliente).
            # Retorna à tela inicial de busca mantendo o perfil autenticado do navegador.
            if not await radio.count() or not await phone.count() or not await submit.count():
                await _page.goto(CBCF_URL, wait_until="domcontentloaded", timeout=60000)
                await _page.wait_for_timeout(700)
                radio = _page.locator("#busca4")
                phone = _page.locator("#txtTelefone")
                submit = _page.locator("#btnBuscar")
            if not await radio.count() or not await phone.count() or not await submit.count():
                raise HTTPException(status_code=409, detail="Não foi possível retornar à tela de busca do CBCF. Verifique se a sessão continua autenticada.")
            await radio.check(force=True)
            await phone.fill(gsm)
            try:
                async with _page.expect_navigation(wait_until="domcontentloaded", timeout=30000):
                    await submit.click()
            except Exception:
                # Alguns fluxos CBCF fazem redirecionamento JavaScript sem evento de navegação padrão.
                try:
                    await _page.wait_for_load_state("domcontentloaded", timeout=10000)
                except Exception:
                    pass
                await _page.wait_for_timeout(1200)
            await _page.wait_for_timeout(900)
            result = await _page.evaluate("""() => {
              const visible = e => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
              const text = e => (e.innerText || '').trim();
              return {
                headings: [...document.querySelectorAll('h1,h2,h3,h4')].filter(visible).map(text).filter(Boolean).slice(0,30),
                pageText: text(document.querySelector('main') || document.body).slice(0,18000),
                tables: [...document.querySelectorAll('table')].filter(visible).map((table,index) => {
                  const rowElements = [...table.querySelectorAll('tr')].slice(0,101);
                  const allRows = rowElements.map(row => [...row.querySelectorAll(':scope > th, :scope > td')].map(text));
                  return {
                    index,
                    headers: [...table.querySelectorAll('th')].map(text).filter(Boolean).slice(0,40),
                    rows: allRows.filter(row => row.some(Boolean)).slice(0,100),
                    rowLinks: rowElements.map(row => [...row.querySelectorAll('a[href]')].filter(visible).map(a => ({
                      text: text(a),
                      href: a.getAttribute('href') || '',
                      onclick: a.getAttribute('onclick') || ''
                    }))).filter(links => links.length).slice(0,100)
                  };
                }).slice(0,30),
                links: [...document.querySelectorAll('a[href]')].filter(visible).map(a => ({text:text(a),href:a.getAttribute('href')||''})).filter(a => a.text).slice(0,100)
              };
            }""")
            return {"ok": True, "searchedGsm": gsm, "url": _page.url, "title": await _page.title(), "result": result}
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Falha na pesquisa de GSM: {type(exc).__name__}: {exc}")


# A página atual é a lista "Buscar Clientes" (várias contas do mesmo cliente)?
async def _is_client_list() -> bool:
    if not _page or _page.is_closed():
        return False
    return bool(await _page.evaluate("""() => [...document.querySelectorAll('th,td')].some(cell =>
      /c[oó]digo do cliente/i.test((cell.innerText || '').trim()) && (cell.innerText || '').trim().length < 40)"""))


# Texto visível da página aberta (limitado), usado só em memória para achar contrato e telefone.
async def _visible_page_text() -> str:
    if not _page or _page.is_closed():
        return ""
    return str(await _page.evaluate("() => (document.body ? document.body.innerText : '').slice(0, 30000)") or "")


# Mascara o CPF/CNPJ antes de exibi-lo em mensagens e registros.
def _masked_document(document: str) -> str:
    return "***" + document[-4:]


# Pesquisa o cliente pelo CPF/CNPJ e coleta contratos relacionados.
async def search_person_document(payload: dict[str, Any]) -> dict[str, Any]:
    """Pesquisa o histórico por CPF/CNPJ sem devolver o documento pesquisado."""
    if not _page or _page.is_closed():
        raise HTTPException(status_code=409, detail="Navegador do Both não está aberto.")
    document = "".join(ch for ch in str(payload.get("cpfCnpj", "")) if ch.isdigit())
    if len(document) not in (11, 14):
        raise HTTPException(status_code=422, detail="Informe CPF com 11 ou CNPJ com 14 dígitos.")
    if "cbcf.timbrasil.com.br" not in _page.url.lower():
        raise HTTPException(status_code=409, detail="A página atual não é do CBCF.")
    async with _lock:
        try:
            radio = _page.locator("#busca2")
            field = _page.locator("#txtCPFCNPJ")
            submit = _page.locator("#btnBuscar")
            if not await radio.count() or not await field.count() or not await submit.count():
                await _page.goto(CBCF_URL, wait_until="domcontentloaded", timeout=60000)
                await _page.wait_for_timeout(500)
                radio, field, submit = _page.locator("#busca2"), _page.locator("#txtCPFCNPJ"), _page.locator("#btnBuscar")
            if not await radio.count() or not await field.count() or not await submit.count():
                raise HTTPException(status_code=409, detail="Busca por CPF/CNPJ não está disponível nesta tela CBCF.")
            await radio.check(force=True)
            await field.fill(document)
            try:
                async with _page.expect_navigation(wait_until="domcontentloaded", timeout=30000):
                    await submit.click()
            except Exception:
                try:
                    await _page.wait_for_load_state("domcontentloaded", timeout=10000)
                except Exception:
                    pass
                await _page.wait_for_timeout(1000)
            await _page.wait_for_timeout(500)
            result = await _page.evaluate("""() => {
              const visible = e => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
              const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
              const digit = s => (s || '').replace(/\\D/g, '');
              const tables = [...document.querySelectorAll('table')].filter(visible).map((table, tableIndex) => {
                const allRows = [...table.querySelectorAll('tr')];
                const headerIndex = allRows.findIndex(row => [...row.querySelectorAll(':scope > th,:scope > td')].some(cell => /c[oó]digo de cliente|cpf|cnpj/i.test(norm(cell.innerText))));
                if (headerIndex < 0) return null;
                const headerCells = [...allRows[headerIndex].querySelectorAll(':scope > th,:scope > td')];
                const headers = headerCells.map(cell => norm(cell.innerText));
                const rows = allRows.slice(headerIndex + 1).map((row, rowOffset) => {
                  const cells = [...row.querySelectorAll(':scope > th,:scope > td')];
                  if (!cells.some(cell => norm(cell.innerText))) return null;
                  const relatedGsms = [];
                  headers.forEach((header, index) => {
                    if (!/gsm|telefone|celular|linha/i.test(header)) return;
                    const value = digit(cells[index]?.innerText || '');
                    if (value.length >= 10 && value.length <= 13) relatedGsms.push(value);
                  });
                  return {
                    rowIndex: headerIndex + rowOffset + 1,
                    clickable: !!row.getAttribute('onclick') || !!row.getAttribute('ondblclick') || !!row.querySelector('a[href],button,[role=button]'),
                    relatedGsms: [...new Set(relatedGsms)]
                  };
                }).filter(Boolean);
                return {tableIndex, headers, rows};
              }).filter(Boolean);
              const clientTables = tables.filter(table => table.headers.some(header => /c[oó]digo de cliente/i.test(header)));
              return {
                headings: [...document.querySelectorAll('h1,h2,h3,h4')].filter(visible).map(e => norm(e.innerText)).filter(Boolean).slice(0,20),
                tables,
                clientCount: clientTables.reduce((sum, table) => sum + table.rows.length, 0),
                clientRows: [...document.querySelectorAll('tr[onclick*="detalheCliente.htm"]')].filter(visible).length,
                clientOpened: [...document.querySelectorAll('tr')].filter(visible).some(row => {
                  if (/contratosCliente\\.htm/.test(row.getAttribute('onclick') || '')) return true;
                  const cells = [...row.querySelectorAll(':scope > th,:scope > td')].map(cell => norm(cell.innerText));
                  return cells.length >= 2 && /^c[oó]digo do cliente:?$/i.test(cells[0]) && /^[\\d.]{4,}$/.test(cells[1]);
                }),
                relatedGsms: [...new Set(clientTables.flatMap(table => table.rows.flatMap(row => row.relatedGsms)))]
              };
            }""")
            # O CBCF mostra a lista de cadastros, ou abre direto o cadastro único. "Código de Cliente" é só o rótulo
            # do formulário de busca e não conta como cadastro.
            result["clientCount"] = int(result.pop("clientRows", 0) or 0) or (1 if result.pop("clientOpened", False) else 0)
            # Ausência só é comprovada com mensagem explícita do CBCF (o texto fica só em memória).
            result["noResultConfirmed"] = bool(
                not result.get("clientCount") and has_explicit_no_result_message(await _visible_page_text())
            )
            return {
                "ok": True,
                "searchedDocumentMasked": _masked_document(document),
                "url": _page.url,
                "result": result,
                "privacy": "O CPF/CNPJ foi enviado somente ao formulário CBCF autenticado e não é devolvido nem registrado em logs.",
            }
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Falha na busca de histórico CBCF: {type(exc).__name__}: {exc}")


@app.post("/api/cbcf/search-cpf-cnpj")
# Endpoint que recebe e encaminha uma pesquisa por documento.
async def search_cpf_cnpj(payload: dict[str, Any]) -> dict[str, Any]:
    return await search_person_document(payload)


@app.post("/api/cbcf/open-contract")
# Abre o contrato selecionado para leitura das fidelidades.
async def open_contract(payload: dict[str, Any]) -> dict[str, Any]:
    """Abre um contrato pela ação JavaScript da linha, sem expor identificadores."""
    if not _page or _page.is_closed():
        raise HTTPException(status_code=409, detail="Navegador do Both não está aberto.")
    row_index = payload.get("rowIndex")
    if isinstance(row_index, bool) or not isinstance(row_index, int) or row_index < 1 or row_index > MAX_CONTRACTS_PER_GSM:
        raise HTTPException(status_code=422, detail=f"Informe rowIndex entre 1 e {MAX_CONTRACTS_PER_GSM}.")
    async with _lock:
        try:
            if "cbcf.timbrasil.com.br" not in _page.url.lower():
                raise HTTPException(status_code=409, detail="A página atual não é do CBCF.")
            # Não presume que a tabela de contratos seja a segunda tabela do DOM:
            # o CBCF pode manter tabelas ocultas antes dela.
            contract_rows = _page.locator('tr[onclick*="contratosCliente.htm"]:visible')
            count = await contract_rows.count()
            if count < row_index:
                raise HTTPException(status_code=409, detail="A página não apresenta a linha de contrato selecionada. Pesquise o GSM novamente.")
            row = contract_rows.nth(row_index - 1)
            if not await row.is_visible():
                raise HTTPException(status_code=409, detail="A linha do contrato selecionado não está visível.")
            try:
                async with _page.expect_navigation(wait_until="domcontentloaded", timeout=30000):
                    await row.click()
            except Exception:
                # CBCF pode submeter o formulário sem disparar navegação convencional.
                await _page.wait_for_timeout(1500)
            await _page.wait_for_timeout(700)
            structure = await _page.evaluate("""() => {
              const visible = e => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
              const text = e => (e.innerText || e.value || '').trim();
              return {
                headings: [...document.querySelectorAll('h1,h2,h3,h4')].filter(visible).map(text).filter(Boolean).slice(0,30),
                tabs: [...document.querySelectorAll('a,button,input[type=button],input[type=submit],[role=tab]')].filter(visible).map(e => ({
                  tag: e.tagName.toLowerCase(), text: text(e).slice(0,100),
                  role: e.getAttribute('role') || '', href: e.getAttribute('href') || '',
                  onclick: e.getAttribute('onclick') || ''
                })).filter(x => x.text || x.role === 'tab' || x.onclick).slice(0,100),
                forms: [...document.forms].map((f,index) => ({
                  index, id: f.id || '', method: (f.method || 'get').toLowerCase(),
                  action: f.getAttribute('action') || '',
                  controls: [...f.querySelectorAll('input,select,textarea,button')].map(e => ({
                    tag: e.tagName.toLowerCase(), type: e.getAttribute('type') || '',
                    id: e.id || '', name: e.getAttribute('name') || '',
                    onclick: e.getAttribute('onclick') || ''
                  })).slice(0,100)
                })).slice(0,20),
                tables: [...document.querySelectorAll('table')].filter(visible).map((t,index) => ({
                  index,
                  headers: [...t.querySelectorAll('tr:first-child th,tr:first-child td')].map(text).filter(Boolean).slice(0,30),
                  rowCount: Math.max(0,t.querySelectorAll('tr').length-1)
                })).slice(0,30),
                visibleTextLength: text(document.querySelector('main') || document.body).length
              };
            }""")
            return {"ok": True, "url": _page.url, "title": await _page.title(), "structure": structure}
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Falha ao abrir contrato: {type(exc).__name__}: {exc}")

@app.post("/api/cbcf/read-fidelities")
# Lê os registros de fidelidade disponíveis no contrato aberto.
async def read_fidelities(payload: dict[str, Any]) -> dict[str, Any]:
    """Lê somente a tabela de fidelizações da aba solicitada; não retorna dados cadastrais."""
    if not _page or _page.is_closed():
        raise HTTPException(status_code=409, detail="Navegador do Both não está aberto.")
    tab = str(payload.get("tab", "current")).strip().lower()
    if tab not in ("current", "terminated"):
        raise HTTPException(status_code=422, detail="Informe tab como current ou terminated.")
    async with _lock:
        try:
            if "cbcf.timbrasil.com.br" not in _page.url.lower() or "contratoscliente.htm" not in _page.url.lower():
                raise HTTPException(status_code=409, detail="Abra primeiro os detalhes de um contrato no CBCF.")
            # Na interface real, a aba corrente aparece com o nome do contrato
            # (ex.: Dados do Cliente Pós-Pago), não com o texto "Fidelizações Correntes".
            if tab == "current":
                link = _page.locator('a[href*="abaExibir"][href*="ativas"]')
            else:
                link = _page.locator('a[href*="abaExibir"][href*="terminadas"]')
            if await link.count() == 0:
                raise HTTPException(status_code=409, detail="A ação da aba solicitada não foi encontrada nesta tela.")
            link = link.first
            if not await link.is_visible():
                raise HTTPException(status_code=409, detail="A aba solicitada não está visível.")
            try:
                async with _page.expect_navigation(wait_until="domcontentloaded", timeout=20000):
                    await link.click()
            except Exception:
                await _page.wait_for_timeout(1200)
            await _page.wait_for_timeout(500)
            data = await _page.evaluate("""() => {
              const visible = e => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
              const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
              const tables = [...document.querySelectorAll('table')].filter(visible);
              const matches = [];
              for (const table of tables) {
                const rows = [...table.querySelectorAll('tr')].map(row =>
                  [...row.querySelectorAll(':scope > th, :scope > td')].map(cell => norm(cell.innerText))
                );
                const headerIndex = rows.findIndex(row => row.some(cell => /categoria/i.test(cell)) && row.some(cell => /motivo/i.test(cell)));
                if (headerIndex < 0) continue;
                const headers = rows[headerIndex];
                const dataRows = [...table.querySelectorAll('tr')].slice(headerIndex + 1).filter(row =>
                  [...row.querySelectorAll(':scope > th, :scope > td')].some(cell => norm(cell.innerText))
                );
                const values = dataRows.map(row => {
                  const cells = [...row.querySelectorAll(':scope > th, :scope > td')];
                  const item = {};
                  headers.forEach((header, index) => {
                    if (header) item[header] = norm(cells[index]?.innerText || '');
                  });
                  return item;
                });
                const rowActions = dataRows.map((row, rowIndex) => {
                  const cells = [...row.querySelectorAll(':scope > th, :scope > td')];
                  const controls = [...row.querySelectorAll('a,button,input[type=button],input[type=submit],[role=button]')].filter(visible);
                  const clickableCells = cells.map((cell, cellIndex) => ({
                    cellIndex,
                    hasClickAction: !!cell.getAttribute('onclick') || !!cell.getAttribute('ondblclick') ||
                      cell.getAttribute('role') === 'button' ||
                      getComputedStyle(cell).cursor === 'pointer'
                  })).filter(cell => cell.hasClickAction).map(cell => cell.cellIndex);
                  return {
                    rowIndex,
                    rowClickable: !!row.getAttribute('onclick') || row.getAttribute('role') === 'button',
                    rowDoubleClickable: !!row.getAttribute('ondblclick'),
                    rowHasPointer: getComputedStyle(row).cursor === 'pointer',
                    clickableCells,
                    controls: controls.slice(0, 10).map(el => ({
                      tag: el.tagName.toLowerCase(),
                      label: norm(el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '').slice(0, 80),
                      title: norm(el.getAttribute('title') || '').slice(0, 80),
                      ariaLabel: norm(el.getAttribute('aria-label') || '').slice(0, 80),
                      role: el.getAttribute('role') || '',
                      hasLink: el.tagName.toLowerCase() === 'a' && !!el.getAttribute('href'),
                      hasClickAction: !!el.getAttribute('onclick') || !!el.getAttribute('ondblclick') ||
                        el.getAttribute('role') === 'button' || getComputedStyle(el).cursor === 'pointer'
                    }))
                  };
                });
                matches.push({tableIndex: tables.indexOf(table), headerIndex, headers, rows: values, rowActions});
              }
              const headings = [...document.querySelectorAll('h1,h2,h3,h4')].filter(visible).map(e => norm(e.innerText)).filter(Boolean);
              const activeTab = [...document.querySelectorAll('a')].filter(visible).map(a => ({
                text: norm(a.innerText), className: typeof a.className === 'string' ? a.className : '',
                ariaCurrent: a.getAttribute('aria-current') || ''
              })).filter(a => /Fideliza|Pós-Pago/i.test(a.text));
              const visibleText = norm(document.body?.innerText || '');
              return {headings, activeTab, fidelityTables: matches, visibleText};
            }""")
            if payload.get("includeDetails") is True:
                source_page = _page
                for table in data.get("fidelityTables", []):
                    table_index = int(table.get("tableIndex", -1))
                    header_index = int(table.get("headerIndex", 0))
                    for action in table.get("rowActions", []):
                        control_candidates = [
                            (index, control) for index, control in enumerate(action.get("controls", []))
                            if is_safe_detail_control(control.get("label"), control.get("title"), control.get("ariaLabel"))
                        ]
                        if table_index < 0 or not control_candidates:
                            continue
                        control_index = control_candidates[0][0]
                        dom_row_index = header_index + 1 + int(action.get("rowIndex", -1))
                        original_url = source_page.url
                        pages_before = list(_context.pages) if _context else [source_page]
                        try:
                            table_locator = source_page.locator("table:visible").nth(table_index)
                            row_locator = table_locator.locator("tr").nth(dom_row_index)
                            controls = row_locator.locator("a:visible,button:visible,input[type=button]:visible,input[type=submit]:visible,[role=button]:visible")
                            control = controls.nth(control_index)
                            if not await control.count() or not await control.is_visible():
                                continue
                            # Confere o rótulo real do elemento antes do clique: nunca aciona
                            # editar/excluir/cancelar/inativar mesmo que os índices mudem.
                            actual_label = await control.evaluate(
                                "el => [el.innerText, el.value, el.getAttribute('title'), el.getAttribute('aria-label')].filter(Boolean).join(' ')"
                            )
                            if not is_safe_detail_control(actual_label):
                                continue
                            await control.click(timeout=5000)
                            await source_page.wait_for_timeout(500)
                            detail_page = next((page for page in (_context.pages if _context else []) if page not in pages_before), source_page)
                            fields = await detail_page.evaluate("""() => {
                              const visible = e => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
                              const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
                              const allowed = /categoria|tipo\\s+de\\s+benef[ií]cio|motivo|data\\s+(de\\s+)?cria|data\\s+(de\\s+)?expira|desconto|status|multa|forma\\s+(de\\s+)?multa/i;
                              const fields = {};
                              const roots = [...document.querySelectorAll('[role=dialog],dialog,.modal,.ui-dialog')].filter(visible);
                              const root = roots[0] || document.body;
                              for (const table of [...root.querySelectorAll('table')].filter(visible)) {
                                for (const row of table.querySelectorAll('tr')) {
                                  const cells = [...row.querySelectorAll(':scope > th,:scope > td')];
                                  if (cells.length < 2) continue;
                                  const label = norm(cells[0].innerText), value = norm(cells.slice(1).map(c=>c.innerText).join(' '));
                                  if (label && value && allowed.test(label)) fields[label] = value;
                                }
                              }
                              for (const dt of root.querySelectorAll('dt')) {
                                const label = norm(dt.innerText), value = norm(dt.nextElementSibling?.innerText || '');
                                if (label && value && allowed.test(label)) fields[label] = value;
                              }
                              for (const label of root.querySelectorAll('label')) {
                                const name = norm(label.innerText), control = label.control || label.parentElement?.querySelector('input,textarea,select');
                                const value = norm(control?.value || control?.innerText || '');
                                if (name && value && allowed.test(name)) fields[name] = value;
                              }
                              return fields;
                            }""")
                            if detail_page is not source_page:
                                await detail_page.close()
                            else:
                                dialogs = source_page.locator('[role=dialog]:visible,dialog:visible,.modal:visible,.ui-dialog:visible')
                                if await dialogs.count():
                                    close_control = dialogs.first.get_by_text(re.compile(r"fechar|close", re.IGNORECASE)).first
                                    if await close_control.count():
                                        await close_control.click(timeout=2000)
                                    else:
                                        await source_page.keyboard.press("Escape")
                                elif source_page.url != original_url:
                                    await source_page.go_back(wait_until="domcontentloaded", timeout=10000)
                                else:
                                    await source_page.keyboard.press("Escape")
                            if fields:
                                row_data = table["rows"][int(action["rowIndex"])]
                                row_data["Detalhes da fidelização"] = fields
                        except Exception:
                            # A ação só é tentada em controles rotulados como consulta/visualização.
                            # Se o CBCF usar outro padrão, preserva-se a tabela original sem arriscar outra ação.
                            try:
                                if _context:
                                    for extra_page in [page for page in _context.pages if page not in pages_before]:
                                        await extra_page.close()
                                if not source_page.is_closed() and source_page.url != original_url:
                                    await source_page.go_back(wait_until="domcontentloaded", timeout=5000)
                                elif not source_page.is_closed():
                                    await source_page.keyboard.press("Escape")
                            except Exception:
                                pass
                            continue
            return {"ok": True, "tab": tab, "url": _page.url, "data": data}
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Falha ao ler fidelizações: {type(exc).__name__}: {exc}")


@app.post("/api/cbcf/inspect-fidelity-actions")
# Inspeciona controles e ações disponíveis sem acioná-los.
async def inspect_fidelity_actions(payload: dict[str, Any]) -> dict[str, Any]:
    """Inspeciona controles visíveis das fidelizações sem devolver valores ou identificadores."""
    tab = str(payload.get("tab", "current")).strip().lower()
    if tab not in ("current", "terminated"):
        raise HTTPException(status_code=422, detail="Informe tab como current ou terminated.")

    # read_fidelities controla o lock e navega até a aba solicitada.
    result = await read_fidelities({"tab": tab})
    source_tables = result.get("data", {}).get("fidelityTables", [])
    safe_tables: list[dict[str, Any]] = []

    for table_index, table in enumerate(source_tables):
        if not isinstance(table, dict):
            continue
        safe_rows: list[dict[str, Any]] = []
        for action in table.get("rowActions", []):
            if not isinstance(action, dict):
                continue
            controls = []
            for control in action.get("controls", []):
                if not isinstance(control, dict):
                    continue
                raw_label = str(
                    control.get("label") or control.get("title") or control.get("ariaLabel") or ""
                ).strip()
                safe_label = re.sub(r"\d{5,}", "[número ocultado]", raw_label)[:80]
                controls.append({
                    "tag": str(control.get("tag", ""))[:20],
                    "label": safe_label,
                    "role": str(control.get("role", ""))[:30],
                    "hasLink": bool(control.get("hasLink")),
                    "hasClickAction": bool(control.get("hasClickAction")),
                })
            safe_rows.append({
                "rowIndex": action.get("rowIndex"),
                "rowClickable": bool(action.get("rowClickable")),
                "rowDoubleClickable": bool(action.get("rowDoubleClickable")),
                "rowHasPointer": bool(action.get("rowHasPointer")),
                "clickableCells": [
                    index for index in action.get("clickableCells", [])
                    if isinstance(index, int) and not isinstance(index, bool) and 0 <= index < 30
                ],
                "controls": controls[:10],
            })
        safe_tables.append({
            "tableIndex": table_index,
            "headers": [str(value)[:80] for value in table.get("headers", [])[:30]],
            "rowCount": len(table.get("rows", [])),
            "rows": safe_rows,
        })

    return {
        "ok": True,
        "tab": tab,
        "tables": safe_tables,
        "privacy": "Não retorna conteúdo das linhas, nomes, GSM, contrato, URLs ou comandos JavaScript.",
        "note": "A presença de um controle clicável não confirma que ele abre detalhes da fidelização.",
    }


@app.post("/api/cbcf/batch-fidelities")
# Executa as consultas de fidelidade em lote para as vendas recebidas (um lote por vez).
async def batch_fidelities(payload: dict[str, Any]) -> dict[str, Any]:
    """Consulta GSMs e avalia contrato e fidelização sem liberar a operação.

    A resposta devolve os mesmos auditId/batchId recebidos: a interface só aplica o resultado
    à auditoria e ao lote que o pediram (proteção contra respostas atrasadas).
    """
    if _batch_lock.locked():
        raise HTTPException(status_code=409, detail="Já existe um lote CBCF em execução. Aguarde o término ou interrompa o robô.")
    ids = {}
    for key in ("auditId", "batchId"):
        value = str(payload.get(key, "") or "")
        if value and not _SAFE_ID.fullmatch(value):
            raise HTTPException(status_code=422, detail=f"{key} inválido.")
        ids[key] = value
    async with _batch_lock:
        response = await _batch_fidelities_impl(payload)
    return {**response, **ids}


async def _read_fidelity_tabs() -> tuple[dict[str, Any], list[str], dict[str, bool]]:
    """Lê as abas Correntes e Terminadas do contrato aberto. Falha de leitura nunca vira ausência."""
    fidelity_data: dict[str, Any] = {}
    fidelity_read_errors: list[str] = []
    fidelity_empty_confirmed: dict[str, bool] = {"current": False, "terminated": False}
    for tab in ("current", "terminated"):
        try:
            read_result = await read_fidelities({"tab": tab, "includeDetails": True})
            tab_data = read_result.get("data", {})
            tables = tab_data.get("fidelityTables", [])
            fidelity_data[tab] = tables
            # Aba vazia no CBCF: a tabela aparece só com o cabeçalho (Categoria, Motivo, Criação...), sem mensagem.
            fidelity_empty_confirmed[tab] = (
                not any(table.get("rows") for table in tables) if tables
                else has_explicit_empty_fidelity_state(tab_data.get("visibleText", ""))
            )
            if not tables and not fidelity_empty_confirmed[tab]:
                fidelity_read_errors.append(f"{tab}: tabela ou estado vazio das fidelizações não identificado")
        except HTTPException as exc:
            fidelity_data[tab] = {"error": exc.status_code, "message": exc.detail}
            fidelity_read_errors.append(f"{tab}: HTTP {exc.status_code}")
    return fidelity_data, fidelity_read_errors, fidelity_empty_confirmed


def _fidelity_actions(fidelity_data: dict[str, Any]) -> list[dict[str, Any]]:
    """Controles clicáveis das linhas de fidelização (sem conteúdo das linhas)."""
    fidelity_actions = []
    for tab_name, tables in fidelity_data.items():
        if not isinstance(tables, list):
            continue
        for table_index, table in enumerate(tables):
            if not isinstance(table, dict):
                continue
            for action in table.get("rowActions", []):
                controls = action.get("controls", []) if isinstance(action, dict) else []
                clickable_cells = action.get("clickableCells", []) if isinstance(action, dict) else []
                if not isinstance(controls, list):
                    controls = []
                if not isinstance(clickable_cells, list):
                    clickable_cells = []
                clickable = bool(
                    action.get("rowClickable") or action.get("rowDoubleClickable")
                    or action.get("rowHasPointer") or clickable_cells
                    or any(control.get("hasClickAction") or control.get("hasLink") for control in controls)
                )
                if clickable:
                    fidelity_actions.append({
                        "tab": tab_name,
                        "tableIndex": table_index,
                        "rowIndex": action.get("rowIndex"),
                        "rowClickable": bool(action.get("rowClickable")),
                        "rowDoubleClickable": bool(action.get("rowDoubleClickable")),
                        "rowHasPointer": bool(action.get("rowHasPointer")),
                        "clickableCells": clickable_cells,
                        "controls": [{
                            "tag": control.get("tag", ""),
                            "label": control.get("label", ""),
                            "title": control.get("title", ""),
                            "ariaLabel": control.get("ariaLabel", ""),
                            "role": control.get("role", ""),
                            "hasLink": bool(control.get("hasLink")),
                            "hasClickAction": bool(control.get("hasClickAction"))
                        } for control in controls if isinstance(control, dict)]
                    })
    return fidelity_actions


def _fidelity_row_count(fidelity_data: dict[str, Any]) -> int:
    return sum(
        len(table.get("rows", []))
        for value in fidelity_data.values()
        if isinstance(value, list)
        for table in value
        if isinstance(table, dict)
    )


# Quantos cadastros a lista "Buscar Clientes" aberta mostra (0 quando a tela é outra).
async def _client_list_size() -> int:
    if not _page or _page.is_closed():
        return 0
    return await _page.locator(CLIENT_ROW_SELECTOR).count()


async def _open_client(index: int) -> None:
    """Abre (somente leitura) um cadastro da lista "Buscar Clientes"."""
    async with _lock:
        rows = _page.locator(CLIENT_ROW_SELECTOR)
        if await rows.count() < index:
            raise HTTPException(status_code=409, detail="A lista de cadastros do CBCF mudou durante a consulta.")
        try:
            async with _page.expect_navigation(wait_until="domcontentloaded", timeout=30000):
                await rows.nth(index - 1).click()
        except Exception:
            await _page.wait_for_timeout(1500)
        await _page.wait_for_timeout(400)
        if await rows.count():
            raise HTTPException(status_code=409, detail="O CBCF não abriu o cadastro selecionado.")


async def _contract_rows_cells() -> list[list[str]]:
    rows = _page.locator(CONTRACT_ROW_SELECTOR)
    if not await rows.count():
        return []
    return await rows.evaluate_all("""rows => rows.map(row =>
      [...row.querySelectorAll(':scope > th, :scope > td')].map(cell => (cell.innerText || '').trim())
    )""")


async def _read_client_accounts(search: Callable[[], Awaitable[Any]]) -> list[dict[str, Any]]:
    """Lista os contratos de todos os cadastros da busca que está aberta na tela (Telefone | Contrato | Status)."""
    accounts: list[dict[str, Any]] = []

    def add_rows(client: int, rows: list[list[str]]) -> None:
        for row, cells in enumerate(rows, start=1):
            accounts.append({"client": client, "row": row, "cells": cells, "text": "\n".join(cells),
                             "contractType": "fiber" if is_fiber_contract_row(cells) else "mobile"})

    size = await _client_list_size()
    if not size:
        add_rows(0, await _contract_rows_cells())
    for client in range(1, min(size, MAX_CLIENT_PAGES_PER_GSM) + 1):
        _state["progress"].update(stage=f"Cliente com {size} cadastros no CBCF; abrindo o cadastro {client}.")
        try:
            if client > 1:
                await search()
            await _open_client(client)
            rows = await _contract_rows_cells()
            if rows:
                add_rows(client, rows)
                continue
            # Cadastro de contrato único pode abrir direto no contrato.
            text = await _visible_page_text()
            accounts.append({"client": client, "row": 0, "cells": [], "text": text, "contractType": classify_contract_page([], text)})
        except HTTPException:
            if await _session_lost():
                raise
            accounts.append({"client": client, "row": 0, "cells": [], "text": "", "contractType": "unknown", "error": True})
    if size > MAX_CLIENT_PAGES_PER_GSM:
        accounts.append({"client": 0, "row": 0, "cells": [], "text": "", "contractType": "unknown", "error": True})
    for index, account in enumerate(accounts, start=1):
        account["rowIndex"] = index
    return accounts


async def _read_account_contract(
    search: Callable[[], Awaitable[Any]], account: dict[str, Any], sale_ids: list[str], method: str, totals: dict[str, int]
) -> dict[str, Any]:
    """Abre o contrato de um cadastro e lê as fidelizações."""
    await search()
    if account["client"]:
        await _open_client(account["client"])
    headings: list[str] = []
    if account["row"]:
        headings = (await open_contract({"rowIndex": account["row"]})).get("structure", {}).get("headings", [])
    page_text = await _visible_page_text()
    opened_type = classify_contract_page(headings, page_text)
    fidelity_data, fidelity_read_errors, fidelity_empty_confirmed = await _read_fidelity_tabs()
    totals["contractsRead"] += 1
    totals["fidelityRows"] += _fidelity_row_count(fidelity_data)
    totals["errors"] += len(fidelity_read_errors)
    return {
        "rowIndex": account["rowIndex"],
        "listOrigin": "clients",
        "contractType": opened_type if opened_type != "unknown" else account["contractType"],
        "tariffPlan": contract_tariff_plan(page_text),
        "heading": headings[0] if headings else "Contrato não identificado",
        "matchesSaleContract": True,
        "matchedSaleIds": sale_ids,
        "associationMethod": method,
        "contractCancelled": contract_row_cancelled(account["cells"] or re.findall(r"status do contrato\s*:?\s*(\w+)", account["text"], re.IGNORECASE)),
        "status": "partial" if fidelity_read_errors else "completed",
        "fidelityReadErrors": fidelity_read_errors,
        "fidelityTabsEmptyConfirmed": fidelity_empty_confirmed,
        "fidelityActions": _fidelity_actions(fidelity_data),
        "fidelities": fidelity_data,
    }


async def _link_sales_by_accounts(
    search: Callable[[], Awaitable[Any]], sales: list[dict[str, Any]], gsm: str, result: dict[str, Any],
    totals: dict[str, int], by_document: bool = False,
) -> list[dict[str, Any]]:
    """Procura o contrato de cada venda dentro dos cadastros listados pela busca aberta na tela.

    Fibra com mais de um contrato de Fibra no cliente: vale o único que tem a fidelização da venda no prazo.
    Nenhum: todos foram lidos e a Fibra não está fidelizada (ver fiber_contract_without_fidelity). Mais de um: pendente.
    """
    accounts = await _read_client_accounts(search)
    result["clientList"] = True
    result["fiberAbsent"] = no_fiber_account(accounts)
    result["clientPagesRead"] = len({account["client"] for account in accounts if not account.get("error")})
    associate = associate_accounts_by_line if by_document else associate_client_pages
    contracts = []
    for index, sale_ids, method in associate(accounts, sales, gsm):
        if by_document and method == "unique_fiber_row":
            method = "unique_fiber_row_by_document"
        contracts.append(await _read_account_contract(search, accounts[index - 1], sale_ids, method, totals))
    linked = {sale_id for contract in contracts for sale_id in contract["matchedSaleIds"]}
    fiber = [account for account in accounts if account["contractType"] == "fiber"]
    if len(fiber) > 1 and not any(account.get("error") for account in accounts):
        for sale in sales:
            if contract_kind(sale) != "fibra" or sale["saleId"] in linked or not linkable_sale(sale):
                continue
            proven, read = [], []
            for account in fiber:
                contract = await _read_account_contract(search, account, [sale["saleId"]], "unique_fiber_fidelity_in_window", totals)
                read.append(contract)
                check = evaluate_sale_checks({gsm: [sale]}, {gsm: {"status": "completed", "contracts": [contract]}})[0]
                if check["status"] == "fidelity_in_window":
                    proven.append(contract)
            if len(proven) == 1:
                contracts.append(proven[0])
            elif not proven:
                answer = fiber_contract_without_fidelity(sale, read)
                if answer:
                    contracts.append({**answer, "associationMethod": "all_fiber_without_fidelity"})
    return contracts


async def _link_fiber_sales_by_document(
    fiber_sales: list[dict[str, Any]], gsm: str, gsm_result: dict[str, Any], totals: dict[str, int]
) -> list[dict[str, Any]]:
    """Regra 2.15: o contrato de Fibra é localizado pelo CPF/CNPJ, não só pelo telefone.

    Abre (somente leitura) as contas/contratos listados para o documento e associa a venda à única
    conta de Fibra (ou à única que mostra o número do contrato). Contrato móvel nunca comprova Fibra.
    Qualquer falha deixa a venda pendente; nada é inferido.
    """
    contracts: list[dict[str, Any]] = []
    for sale in fiber_sales:
        document = sale.get("cpfCnpj", "")
        if sale.get("cpfCnpjAmbiguous") or len(document) not in (11, 14):
            continue
        _state["progress"].update(stage=f"Fibra: procurando o contrato pelo CPF/CNPJ · {_masked_document(document)}.")
        search: dict[str, Any] = {"status": "error", "documentMasked": _masked_document(document), "purpose": "fibra"}
        try:
            person = await search_person_document({"cpfCnpj": document})
            summary = person.get("result", {}) or {}
            search.update(
                status="completed", clientCount=int(summary.get("clientCount", 0) or 0),
                noResultConfirmed=bool(summary.get("noResultConfirmed")),
                relatedGsms=summary.get("relatedGsms", []), tables=summary.get("tables", []),
            )
            rows = _page.locator(CONTRACT_ROW_SELECTOR) if _page and not _page.is_closed() else None
            count = await rows.count() if rows is not None else 0

            async def search_again(document: str = document) -> Any:
                return await search_person_document({"cpfCnpj": document})

            if not count and await _client_list_size():
                found = await _link_sales_by_accounts(search_again, [sale], gsm, search, totals, by_document=True)
                contracts.extend(found)
                gsm_result["personSearches"].append(search)
                continue
            row_cells: list[list[str]] = []
            if rows is not None and count:
                row_cells = await rows.evaluate_all("""rows => rows.map(row =>
                  [...row.querySelectorAll(':scope > th, :scope > td')].map(cell => (cell.innerText || '').trim())
                )""")
            pages: list[dict[str, Any]] = []
            for row_number in range(1, min(count, MAX_CLIENT_PAGES_PER_GSM) + 1):
                try:
                    if row_number > 1:
                        await search_person_document({"cpfCnpj": document})
                    opened = await open_contract({"rowIndex": row_number})
                    pages.append({
                        "rowIndex": row_number,
                        "contractType": classify_contract_page(opened.get("structure", {}).get("headings", []), await _visible_page_text()),
                        # Texto visível só em memória, para achar contrato/telefone; não é devolvido nem registrado.
                        "text": await _visible_page_text(),
                    })
                except HTTPException:
                    pages.append({"rowIndex": row_number, "contractType": "unknown", "text": "", "error": True})
            if count > MAX_CLIENT_PAGES_PER_GSM:
                pages.append({"rowIndex": 0, "contractType": "unknown", "text": "", "error": True})
            search["accountsListed"] = count
            search["fiberAbsent"] = no_fiber_account(pages)
            search["accountsRead"] = sum(1 for page in pages if not page.get("error"))
            links = [link for link in associate_client_pages(pages, [sale], gsm) if sale["saleId"] in link[1]]
            if len(links) == 1:
                row_index, _, method = links[0]
                await search_person_document({"cpfCnpj": document})
                opened = await open_contract({"rowIndex": row_index})
                headings = opened.get("structure", {}).get("headings", [])
                fidelity_data, fidelity_read_errors, fidelity_empty_confirmed = await _read_fidelity_tabs()
                totals["contractsRead"] += 1
                totals["fidelityRows"] += _fidelity_row_count(fidelity_data)
                if fidelity_read_errors:
                    totals["errors"] += len(fidelity_read_errors)
                contracts.append({
                    "rowIndex": row_index,
                    "listOrigin": "document",
                    "contractType": classify_contract_page(headings, await _visible_page_text()),
                    "heading": headings[0] if headings else "Contrato não identificado",
                    "matchesSaleContract": True,
                    "matchedSaleIds": [sale["saleId"]],
                    "associationMethod": "unique_fiber_row_by_document" if method == "unique_fiber_row" else method,
                    "contractCancelled": contract_row_cancelled(row_cells[row_index - 1]) if 0 < row_index <= len(row_cells) else False,
                    "status": "partial" if fidelity_read_errors else "completed",
                    "fidelityReadErrors": fidelity_read_errors,
                    "fidelityTabsEmptyConfirmed": fidelity_empty_confirmed,
                    "fidelityActions": _fidelity_actions(fidelity_data),
                    "fidelities": fidelity_data,
                })
            elif sum(1 for page in pages if page["contractType"] == "fiber") > 1:
                await search_again()
                contracts.extend(await _link_sales_by_accounts(search_again, [sale], gsm, search, totals, by_document=True))
        except HTTPException as exc:
            search.update(status="error", message=f"HTTP {exc.status_code}: {exc.detail}")
            totals["errors"] += 1
        except Exception as exc:
            search.update(status="error", message=f"Falha técnica: {type(exc).__name__}")
            totals["errors"] += 1
        gsm_result["personSearches"].append(search)
    return contracts


async def _batch_fidelities_impl(payload: dict[str, Any]) -> dict[str, Any]:
    raw_gsms = payload.get("gsms")
    # PowerShell 5.1 pode serializar uma coleção de um único item como string.
    # Aceita string ou lista para manter compatibilidade com ambos os formatos.
    if isinstance(raw_gsms, str):
        raw_gsms = [raw_gsms]
    if raw_gsms is None:
        raw_gsms = []
    if not isinstance(raw_gsms, list):
        raise HTTPException(status_code=422, detail="Envie um GSM ou uma lista não vazia em gsms.")
    if len(raw_gsms) > 200:
        raise HTTPException(status_code=422, detail="O limite por lote é de 200 GSMs.")

    normalized: list[str] = []
    for value in raw_gsms:
        gsm = "".join(ch for ch in str(value) if ch.isdigit())
        if len(gsm) < 10 or len(gsm) > 13:
            raise HTTPException(status_code=422, detail="Cada GSM deve conter de 10 a 13 dígitos.")
        normalized.append(gsm)

    # Recebe referências de venda, GSM, contrato/data e CPF/CNPJ somente quando
    # a planilha fornece o documento; o documento não é escrito em logs.
    raw_sales = payload.get("sales", [])
    if raw_sales is None:
        raw_sales = []
    if not isinstance(raw_sales, list) or len(raw_sales) > 5000:
        raise HTTPException(status_code=422, detail="sales deve ser uma lista com no máximo 5.000 registros.")
    expected_sales_by_gsm: dict[str, list[dict[str, str]]] = {}
    # Regra 15: Fibra só é encontrada no CBCF pelo CPF/CNPJ. Mesmo com telefone na venda, a linha não é pesquisada.
    document_sales: list[dict[str, Any]] = []
    for item in raw_sales:
        if not isinstance(item, dict):
            continue
        sale_id = str(item.get("saleId", "")).strip()
        if not sale_id or len(sale_id) > 80 or not re.fullmatch(r"[A-Za-z0-9_-]+", sale_id):
            continue
        sale_gsm = "".join(ch for ch in str(item.get("gsm", "")) if ch.isdigit())
        sale_contract = "".join(ch for ch in str(item.get("contract", "")) if ch.isdigit())
        sale_date = str(item.get("saleDate", "")).strip()[:20]
        sale_record = {
            "saleId": sale_id,
            "contract": sale_contract,
            "portability": item.get("portability") is True,
            "portedGsm": "".join(ch for ch in str(item.get("portedGsm", "")) if ch.isdigit()),
            "transactionMatched": item.get("transactionMatched") is True,
            "greenConfirmed": item.get("greenConfirmed") is True,
            "cpfCnpj": "".join(ch for ch in str(item.get("cpfCnpj", "")) if ch.isdigit()),
            "cpfCnpjAmbiguous": item.get("cpfCnpjAmbiguous") is True,
            "contractAmbiguous": item.get("contractAmbiguous") is True,
            "saleDateAmbiguous": item.get("saleDateAmbiguous") is True,
            "saleDate": sale_date,
            # Pacote do Thalles até 3 dias antes do Datasys: dia 1 da janela da fidelização (ver fidelity_window_base).
            "packageDate": str(item.get("packageDate", "") or "").strip()[:20],
            # Tipo da venda (plano, aparelho, acessorio_tim, fibra) para não associar Fibra a contrato móvel.
            "saleKind": str(item.get("saleKind", "")) if str(item.get("saleKind", "")) in {"plano", "aparelho", "acessorio_tim", "fibra"} else "",
            # Aparelho/acessório vendido pela Fibra: o contrato é o da Fibra, achado só pelo CPF/CNPJ.
            "fiberLine": item.get("fiberLine") is True,
        }
        has_line = 10 <= len(sale_gsm) <= 13
        if (contract_kind(sale_record) == "fibra" and len(sale_record["cpfCnpj"]) in (11, 14)
                and not sale_record["cpfCnpjAmbiguous"] and len(document_sales) < 200):
            document_sales.append({**sale_record, "gsm": sale_gsm if has_line else ""})
        elif has_line:
            expected_sales_by_gsm.setdefault(sale_gsm, []).append(sale_record)
    if not normalized and not document_sales:
        raise HTTPException(status_code=422, detail="Envie um GSM ou uma lista não vazia em gsms (ou venda de Fibra com CPF/CNPJ).")

    # Remove duplicidades preservando a ordem, sem registrar os números em logs.
    source_indexes: dict[str, list[int]] = {}
    for index, gsm in enumerate(normalized, start=1):
        source_indexes.setdefault(gsm, []).append(index)
    unique_gsms = list(source_indexes)
    person_search_cache: dict[str, dict[str, Any]] = {}
    results: list[dict[str, Any]] = []
    totals = {
        "requested": len(normalized),
        "unique": len(unique_gsms),
        "duplicatesSkipped": len(normalized) - len(unique_gsms),
        "contractsRead": 0,
        "fidelityRows": 0,
        "noContracts": 0,
        "errors": 0,
    }
    total_sales = payload.get("totalSales", len(normalized))
    if isinstance(total_sales, bool) or not isinstance(total_sales, int) or total_sales < len(normalized) or total_sales > 100000:
        total_sales = len(normalized)
    processed_offset = payload.get("processedOffset", 0)
    if isinstance(processed_offset, bool) or not isinstance(processed_offset, int) or processed_offset < 0 or processed_offset > total_sales:
        processed_offset = 0
    _state["progress"] = {"running": True, "total": total_sales, "uniqueGsms": len(unique_gsms), "requested": len(normalized), "processed": processed_offset, "queriesProcessed": 0, "errors": 0, "pending": total_sales - processed_offset, "stage": "Preparando consultas no CBCF."}
    processed_sale_count = 0
    totals["documents"] = len(document_sales)

    # Sessão do CBCF dura ~15 min. Se ela expira no meio de um GSM, o login é pedido de novo
    # (_ensure_user_login) e o mesmo GSM é repetido uma única vez; nada da tentativa interrompida é usado.
    retried_gsms: set[str] = set()
    queue_position = 0
    while queue_position < len(unique_gsms):
        gsm = unique_gsms[queue_position]
        queue_position += 1
        gsm_index = queue_position
        totals_before_attempt = dict(totals)
        sales_for_gsm = expected_sales_by_gsm.get(gsm, [])
        expected_for_gsm = sales_for_gsm
        _state["progress"].update(queriesProcessed=gsm_index, stage=f"Consultando fidelizações no CBCF · GSM {gsm_index} de {len(unique_gsms)}.")
        gsm_result: dict[str, Any] = {
            "item": gsm_index,
            "gsmMasked": f"***{gsm[-4:]}",
            "sourceIndexes": source_indexes[gsm],
            "status": "pending",
            "contractsAvailable": 0,
            "contractsOmitted": 0,
            "contracts": [],
            "personSearches": [],
        }
        try:
            if not await _ensure_user_login():
                raise HTTPException(status_code=401, detail="O login CBCF não foi confirmado. As consultas restantes não foram realizadas.")
            primary_search = await search_gsm({"gsm": gsm})
            contract_rows = _page.locator('tr[onclick*="contratosCliente.htm"]:visible') if _page and not _page.is_closed() else None
            contract_count = await contract_rows.count() if contract_rows is not None else 0
            # "Sem contrato" só é conclusivo quando o CBCF exibe mensagem explícita de ausência.
            gsm_result["noResultConfirmed"] = contract_count == 0 and has_explicit_no_result_message(
                (primary_search.get("result") or {}).get("pageText", "")
            )
            lookup_gsm = gsm
            related_gsm_is_unique = False
            # Cliente com mais de um cadastro: a busca mostra a lista de clientes, sem contratos. Abre cada cadastro.
            account_contracts: list[dict[str, Any]] = []

            def sales_without_account() -> list[dict[str, Any]]:
                found = {sale_id for contract in account_contracts for sale_id in contract["matchedSaleIds"]}
                return [sale for sale in expected_for_gsm if sale["saleId"] not in found]

            if contract_count == 0 and await _client_list_size():
                account_contracts.extend(await _link_sales_by_accounts(
                    lambda: search_gsm({"gsm": gsm}), expected_for_gsm, gsm, gsm_result, totals))
            # Em portabilidade, o GSM recebido na venda pode ser provisório.
            # Se a fonte também trouxe o GSM portado, tente-o antes da busca cadastral.
            ported_gsms = list(dict.fromkeys(
                sale.get("portedGsm", "") for sale in expected_for_gsm
                if sale.get("portability") is True and sale.get("portedGsm")
            ))
            if contract_count == 0 and sales_without_account() and len(ported_gsms) == 1 and all(
                sale.get("portability") is True for sale in expected_for_gsm
            ):
                candidate_gsm = ported_gsms[0]
                if candidate_gsm != gsm:
                    await search_gsm({"gsm": candidate_gsm})
                    candidate_rows = _page.locator('tr[onclick*="contratosCliente.htm"]:visible') if _page and not _page.is_closed() else None
                    candidate_count = await candidate_rows.count() if candidate_rows is not None else 0
                    if candidate_count:
                        lookup_gsm, contract_rows, contract_count = candidate_gsm, candidate_rows, candidate_count
                    elif await _client_list_size():
                        account_contracts.extend(await _link_sales_by_accounts(
                            lambda: search_gsm({"gsm": candidate_gsm}), sales_without_account(), candidate_gsm, gsm_result, totals))

            # GSM é a busca primária. Só consulta CPF/CNPJ quando o CBCF não
            # encontrou contratos; então tenta as linhas GSM relacionadas ao
            # cadastro, mantendo o vínculo final condicionado ao contrato exato.
            if contract_count == 0:
                person_documents = list(dict.fromkeys(
                    sale["cpfCnpj"] for sale in sales_without_account()
                    if not sale.get("cpfCnpjAmbiguous") and len(sale.get("cpfCnpj", "")) in (11, 14)
                ))
                for document in person_documents:
                    _state["progress"].update(stage=f"GSM sem contratos; tentando CPF/CNPJ · {_masked_document(document)}.")
                    if document not in person_search_cache:
                        cache_key = hashlib.sha256(document.encode("ascii")).hexdigest()
                        cached = _person_search_cache.get(cache_key)
                        if cached and cached[0] > asyncio.get_running_loop().time():
                            person_search_cache[document] = cached[1]
                        else:
                            try:
                                person_search_cache[document] = await search_person_document({"cpfCnpj": document})
                            except HTTPException as exc:
                                person_search_cache[document] = {"ok": False, "error": f"HTTP {exc.status_code}: {exc.detail}"}
                            if person_search_cache[document].get("ok"):
                                _person_search_cache[cache_key] = (
                                    asyncio.get_running_loop().time() + PERSON_SEARCH_CACHE_SECONDS,
                                    person_search_cache[document],
                                )
                    person_result = person_search_cache[document]
                    if not person_result.get("ok"):
                        totals["errors"] += 1
                        gsm_result["personSearches"].append({"status": "error", "message": person_result.get("error", "Busca não concluída.")})
                        continue
                    summary = person_result.get("result", {})
                    related_gsms = summary.get("relatedGsms", [])
                    valid_related_gsms = list(dict.fromkeys(
                        "".join(ch for ch in str(value) if ch.isdigit())
                        for value in related_gsms
                        if 10 <= len("".join(ch for ch in str(value) if ch.isdigit())) <= 13
                        and "".join(ch for ch in str(value) if ch.isdigit()) != gsm
                    ))
                    gsm_result["personSearches"].append({
                        "status": "completed", "documentMasked": person_result.get("searchedDocumentMasked", ""),
                        "clientCount": int(summary.get("clientCount", 0)), "relatedGsms": related_gsms,
                        "noResultConfirmed": bool(summary.get("noResultConfirmed")),
                        "tables": summary.get("tables", []),
                    })
                    for related_gsm in valid_related_gsms:
                        await search_gsm({"gsm": related_gsm})
                        related_rows = _page.locator('tr[onclick*="contratosCliente.htm"]:visible') if _page and not _page.is_closed() else None
                        related_count = await related_rows.count() if related_rows is not None else 0
                        if related_count:
                            lookup_gsm, contract_rows, contract_count = related_gsm, related_rows, related_count
                            related_gsm_is_unique = len(valid_related_gsms) == 1
                            break
                    if contract_count:
                        break
                    # Linha não achada pelo GSM, mas o cliente tem cadastro: procura a linha nos contratos dele.
                    mobile_left = [sale for sale in sales_without_account()
                                   if contract_kind(sale) != "fibra" and sale.get("cpfCnpj") == document and linkable_sale(sale)]
                    if mobile_left and int(summary.get("clientCount", 0) or 0):
                        async def search_document(document: str = document) -> Any:
                            return await search_person_document({"cpfCnpj": document})

                        await search_document()
                        account_contracts.extend(await _link_sales_by_accounts(
                            search_document, mobile_left, gsm, gsm_result, totals, by_document=True))
            gsm_result["contractsAvailable"] = contract_count
            expected_contracts = {
                sale["contract"] for sale in expected_for_gsm if sale.get("contract")
            }
            visible_contract_rows: list[list[str]] = []
            if contract_rows is not None and contract_count:
                visible_contract_rows = await contract_rows.evaluate_all("""rows => rows.map(row =>
                  [...row.querySelectorAll(':scope > th, :scope > td')].map(cell => (cell.innerText || '').trim())
                )""")
            matched_sales_by_row: dict[int, list[str]] = {}
            association_methods_by_row: dict[int, str] = {}
            for row_number, cells in enumerate(visible_contract_rows, start=1):
                row_matches = []
                for sale in expected_for_gsm:
                    expected = sale.get("contract", "")
                    if not expected:
                        continue
                    # Exige que todos os dígitos de uma célula correspondam
                    # ao contrato informado; não aceita correspondência parcial
                    # com GSM, protocolo ou outro texto da mesma linha.
                    if contract_number_matches(expected, cells):
                        row_matches.append(sale["saleId"])
                if row_matches:
                    matched_sales_by_row[row_number] = sorted(set(row_matches))
            # Sem contrato no relatório, admite inferência apenas quando há uma venda
            # vinculada e um único contrato CBCF. Em portabilidade, o vínculo pode usar
            # o GSM portado informado na fonte ou o único GSM relacionado ao CPF/CNPJ.
            # Também vale para venda com número de contrato que não apareceu na lista (a coluna Contrato
            # do Datasys nem sempre traz o contrato CBCF).
            if contract_count == 1 and len(expected_for_gsm) == 1 and not matched_sales_by_row:
                sale = expected_for_gsm[0]
                same_gsm = lookup_gsm == gsm
                portability_gsm = (
                    sale.get("portability") is True
                    and lookup_gsm != gsm
                    and (lookup_gsm == sale.get("portedGsm") or related_gsm_is_unique)
                )
                if (same_gsm or portability_gsm) and visible_contract_rows and row_kind_compatible(
                    contract_kind(sale), visible_contract_rows[0]
                ) and linkable_sale(sale):
                    matched_sales_by_row[1] = [sale["saleId"]]
                    association_methods_by_row[1] = (
                        "unique_gsm_single_sale" if same_gsm else "unique_portability_gsm_single_sale"
                    )
            # Vendas ainda sem contrato associado: sem número no relatório ou com número que não aparece
            # na lista do CBCF. Seguem para a associação pela linha (telefone) ou pelo tipo (Fibra).
            linked_ids = {sale_id for ids in matched_sales_by_row.values() for sale_id in ids}
            open_sales = [sale for sale in sales_without_account() if sale["saleId"] not in linked_ids]

            def link_open_sales(row_number: int, sales: list[dict[str, Any]], method: str) -> None:
                matched_sales_by_row[row_number] = sorted(
                    set(matched_sales_by_row.get(row_number, [])) | {sale["saleId"] for sale in sales}
                )
                association_methods_by_row[row_number] = method

            # Vendas móveis e de Fibra do mesmo GSM são associadas separadamente: uma venda de Fibra no GSM
            # não impede o vínculo da linha móvel, e a Fibra nunca usa a linha móvel (regra 15).
            mobile_open = [sale for sale in open_sales if contract_kind(sale) != "fibra"]
            fiber_open = [sale for sale in open_sales if contract_kind(sale) == "fibra"]
            # Uma venda móvel: a única linha da lista cujo telefone é o GSM da venda (ver phone_contract_row).
            # Nunca a linha de Fibra para plano, aparelho ou acessório.
            if mobile_open and lookup_gsm == gsm:
                gsm_result["samePhoneContracts"] = len(phone_rows(visible_contract_rows, gsm))
            if len(mobile_open) == 1 and contract_count >= 1 and lookup_gsm == gsm and (contract_count > 1 or fiber_open):
                sale = mobile_open[0]
                phone_row = sale_phone_row(visible_contract_rows, [sale], gsm)
                if phone_row is not None and row_kind_compatible(
                    contract_kind(sale), visible_contract_rows[phone_row - 1]
                ) and linkable_sale(sale):
                    link_open_sales(phone_row, [sale], "unique_phone_row")
            # Várias vendas móveis do mesmo GSM sem número de contrato: todas pertencem ao contrato da linha.
            elif len(mobile_open) > 1 and lookup_gsm == gsm:
                line_row = line_contract_row(visible_contract_rows, mobile_open, gsm)
                if line_row is not None:
                    link_open_sales(line_row, mobile_open, "unique_line_contract")
            # Venda de Fibra sem número de contrato: a única linha "Fiber" da lista do cadastro.
            if len(fiber_open) == 1:
                sale = fiber_open[0]
                fiber_row = fiber_contract_row(visible_contract_rows)
                if fiber_row is not None and linkable_sale(sale):
                    link_open_sales(fiber_row, [sale], "unique_fiber_row")
            # A busca do GSM pode cair na lista "Buscar Clientes" (Código do Cliente | Nome | Resp.
            # Pagamento): cada linha é uma conta do cliente (móvel, Fibra...) sem telefone nem número
            # de contrato. Nesse caso abre cada conta (somente leitura) para achar a da venda.
            linked_ids = {sale_id for ids in matched_sales_by_row.values() for sale_id in ids}
            unlinked_sales = [sale for sale in expected_for_gsm if sale["saleId"] not in linked_ids]
            list_stale = False
            if contract_count > 1 and unlinked_sales and await _is_client_list():
                gsm_result["clientList"] = True
                pages: list[dict[str, Any]] = []
                for row_number in range(1, min(contract_count, MAX_CLIENT_PAGES_PER_GSM) + 1):
                    _state["progress"].update(stage=f"Cadastro com {contract_count} contas no CBCF; abrindo a conta {row_number}.")
                    try:
                        if list_stale:
                            await search_gsm({"gsm": lookup_gsm})
                        opened = await open_contract({"rowIndex": row_number})
                        list_stale = True
                        pages.append({
                            "rowIndex": row_number,
                            "contractType": classify_contract_page(opened.get("structure", {}).get("headings", []), await _visible_page_text()),
                            # Texto visível só em memória, para achar contrato/telefone; não é devolvido nem registrado.
                            "text": await _visible_page_text(),
                        })
                    except HTTPException:
                        list_stale = True
                        pages.append({"rowIndex": row_number, "contractType": "unknown", "text": "", "error": True})
                if contract_count > MAX_CLIENT_PAGES_PER_GSM:
                    pages.append({"rowIndex": 0, "contractType": "unknown", "text": "", "error": True})
                gsm_result["clientPagesRead"] = sum(1 for page in pages if not page.get("error"))
                for row_number, sale_ids, method in associate_client_pages(pages, unlinked_sales, gsm):
                    link_open_sales(row_number, [{"saleId": sale_id} for sale_id in sale_ids], method)
            # Regra 2.15: venda de Fibra sem conta de Fibra associada pela lista do GSM é procurada pelo CPF/CNPJ.
            linked_ids = {sale_id for ids in matched_sales_by_row.values() for sale_id in ids}
            fiber_unlinked = [
                sale for sale in sales_without_account()
                if contract_kind(sale) == "fibra" and sale["saleId"] not in linked_ids and linkable_sale(sale)
            ]
            fiber_contracts: list[dict[str, Any]] = []
            if fiber_unlinked:
                fiber_contracts = await _link_fiber_sales_by_document(fiber_unlinked, gsm, gsm_result, totals)
                list_stale = True
            fiber_contracts.extend(account_contracts)
            if contract_count == 0 and not fiber_contracts:
                gsm_result.update(status="no_contract_found", contracts=[])
                totals["noContracts"] += 1
                results.append(gsm_result)
                processed_sale_count += len(sales_for_gsm)
                processed_now = min(total_sales, processed_offset + processed_sale_count)
                _state["progress"].update(processed=processed_now, errors=totals["errors"], pending=max(0, total_sales - processed_now))
                continue

            # A lista inteira já foi examinada para identificar correspondências
            # exatas. Só é necessário abrir contratos associados a uma venda;
            # ler fidelizações de contratos alheios aumenta o tempo sem alterar
            # o resultado da auditoria.
            matched_row_indexes = sorted(matched_sales_by_row)
            if len(matched_row_indexes) > MAX_CONTRACTS_PER_GSM:
                gsm_result["contractsOmitted"] = len(matched_row_indexes) - MAX_CONTRACTS_PER_GSM
                matched_row_indexes = matched_row_indexes[:MAX_CONTRACTS_PER_GSM]
            for row_index in matched_row_indexes:
                try:
                    if row_index > 1 or list_stale:
                        await search_gsm({"gsm": lookup_gsm})
                    opened = await open_contract({"rowIndex": row_index})
                    headings = opened.get("structure", {}).get("headings", [])
                    heading = headings[0] if headings else "Contrato não identificado"
                    page_text = await _visible_page_text()
                    contract_type = classify_contract_page(headings, page_text)

                    fidelity_data, fidelity_read_errors, fidelity_empty_confirmed = await _read_fidelity_tabs()
                    row_count = _fidelity_row_count(fidelity_data)
                    fidelity_actions = _fidelity_actions(fidelity_data)
                    totals["contractsRead"] += 1
                    totals["fidelityRows"] += row_count
                    if fidelity_read_errors:
                        totals["errors"] += len(fidelity_read_errors)
                    gsm_result["contracts"].append({
                        "rowIndex": row_index,
                        "contractType": contract_type,
                        "tariffPlan": contract_tariff_plan(page_text),
                        # Regra 18: "Cancelado" na lista de contratos → pendente (nunca erro nem aprovação).
                        "contractCancelled": contract_row_cancelled(visible_contract_rows[row_index - 1])
                        if not gsm_result.get("clientList") and 0 < row_index <= len(visible_contract_rows) else False,
                        "heading": heading,
                        "matchesSaleContract": bool(matched_sales_by_row.get(row_index)),
                        "matchedSaleIds": matched_sales_by_row.get(row_index, []),
                        "associationMethod": association_methods_by_row.get(row_index, "exact_contract"),
                        "status": "partial" if fidelity_read_errors else "completed",
                        "fidelityReadErrors": fidelity_read_errors,
                        "fidelityTabsEmptyConfirmed": fidelity_empty_confirmed,
                        "fidelityActions": fidelity_actions,
                        "fidelities": fidelity_data,
                    })
                except HTTPException as exc:
                    gsm_result["contracts"].append({
                        "rowIndex": row_index,
                        "status": "error",
                        "errorCode": exc.status_code,
                        "message": str(exc.detail),
                    })
                    totals["errors"] += 1
                except Exception as exc:
                    gsm_result["contracts"].append({
                        "rowIndex": row_index,
                        "status": "error",
                        "message": f"Falha técnica: {type(exc).__name__}",
                    })
                    totals["errors"] += 1

            gsm_result["contracts"].extend(fiber_contracts)
            gsm_result["status"] = (
                "completed"
                if gsm_result["contracts"]
                and gsm_result["contractsOmitted"] == 0
                and all(c.get("status") == "completed" for c in gsm_result["contracts"])
                else "partial"
            )
        except HTTPException as exc:
            if exc.status_code != 401 and gsm not in retried_gsms and await _session_lost():
                retried_gsms.add(gsm)
                totals.update(totals_before_attempt)
                queue_position -= 1
                _state["progress"].update(stage="Sessão CBCF expirada durante a consulta; aguardando novo login para repetir o GSM.")
                continue
            gsm_result.update(status="error", errorCode=exc.status_code, message=str(exc.detail))
            totals["errors"] += 1
        except Exception as exc:
            if gsm not in retried_gsms and await _session_lost():
                retried_gsms.add(gsm)
                totals.update(totals_before_attempt)
                queue_position -= 1
                _state["progress"].update(stage="Sessão CBCF expirada durante a consulta; aguardando novo login para repetir o GSM.")
                continue
            gsm_result.update(status="error", message=f"Falha técnica: {type(exc).__name__}")
            totals["errors"] += 1

        results.append(gsm_result)
        if gsm_result.get("errorCode") != 401:
            processed_sale_count += len(sales_for_gsm)
        processed_now = min(total_sales, processed_offset + processed_sale_count)
        _state["progress"].update(processed=processed_now, errors=totals["errors"], pending=max(0, total_sales - processed_now))
        if gsm_result.get("errorCode") == 401:
            break

    # Regra 15: vendas de Fibra são consultadas só pelo CPF/CNPJ, depois dos GSMs.
    # O resultado fica por venda (documentResults), nunca misturado ao resultado de um GSM.
    stopped_for_login = len(results) < len(unique_gsms) or any(item.get("errorCode") == 401 for item in results)
    document_results_by_key: dict[str, dict[str, Any]] = {}
    retried_documents: set[int] = set()
    document_position = 0
    while not stopped_for_login and document_position < len(document_sales):
        sale = document_sales[document_position]
        document_position += 1
        key = f"doc:{document_position}"
        totals_before_attempt = dict(totals)
        document_result: dict[str, Any] = {
            "item": document_position,
            "lookup": "document",
            "documentMasked": _masked_document(sale["cpfCnpj"]),
            "saleIds": [sale["saleId"]],
            "status": "pending",
            "contracts": [],
            "personSearches": [],
        }
        try:
            if not await _ensure_user_login():
                raise HTTPException(status_code=401, detail="O login CBCF não foi confirmado. As consultas restantes não foram realizadas.")
            _state["progress"].update(stage=f"Fibra: consultando pelo CPF/CNPJ · {document_position} de {len(document_sales)}.")
            contracts = await _link_fiber_sales_by_document([sale], sale["gsm"], document_result, totals)
            searches = document_result["personSearches"]
            if any(search.get("status") != "completed" for search in searches) and document_position not in retried_documents and await _session_lost():
                retried_documents.add(document_position)
                totals.update(totals_before_attempt)
                document_position -= 1
                _state["progress"].update(stage="Sessão CBCF expirada durante a consulta; aguardando novo login para repetir a Fibra.")
                continue
            document_result["contracts"] = contracts
            if contracts:
                document_result["status"] = "completed" if all(contract.get("status") == "completed" for contract in contracts) else "partial"
            elif searches and all(search.get("status") == "completed" for search in searches):
                document_result["status"] = "no_contract_found"
                totals["noContracts"] += 1
            else:
                document_result["status"] = "partial"
        except HTTPException as exc:
            document_result.update(status="error", errorCode=exc.status_code, message=str(exc.detail))
            totals["errors"] += 1
        except Exception as exc:
            document_result.update(status="error", message=f"Falha técnica: {type(exc).__name__}")
            totals["errors"] += 1
        document_results_by_key[key] = document_result
        if document_result.get("errorCode") == 401:
            stopped_for_login = True
            break
        processed_sale_count += 1
        processed_now = min(total_sales, processed_offset + processed_sale_count)
        _state["progress"].update(processed=processed_now, errors=totals["errors"], pending=max(0, total_sales - processed_now))

    # Avaliação por venda (audit_helpers.evaluate_sale_checks, coberta por testes).
    # GSMs e vendas de Fibra não consultados (lote interrompido por login) ficam como cbcf_not_queried.
    results_by_gsm: dict[str, dict[str, Any]] = {}
    for item in results:
        for index in item.get("sourceIndexes", []):
            if 1 <= index <= len(normalized):
                results_by_gsm[normalized[index - 1]] = item
    expected_by_key: dict[str, list[dict[str, Any]]] = {
        gsm: sales for gsm, sales in expected_sales_by_gsm.items() if gsm in source_indexes
    }
    for position, sale in enumerate(document_sales, start=1):
        key = f"doc:{position}"
        expected_by_key[key] = [sale]
        if key in document_results_by_key and document_results_by_key[key].get("errorCode") != 401:
            results_by_gsm[key] = document_results_by_key[key]
    consulted_on = date.today()
    sale_checks = evaluate_sale_checks(expected_by_key, results_by_gsm, consulted_on=consulted_on)

    processed_sales = min(total_sales, processed_offset + processed_sale_count)
    _state["progress"].update(
        running=False, processed=processed_sales, pending=max(0, total_sales - processed_sales),
        errors=totals["errors"],
        stage="Pausado: autentique o CBCF e retome os itens pendentes." if stopped_for_login else "Consultas CBCF concluídas; vendas inconclusivas continuam pendentes.",
    )
    return {
        "ok": totals["errors"] == 0,
        "summary": totals,
        "results": results,
        "documentResults": list(document_results_by_key.values()),
        "saleChecks": sale_checks,
        "consultedOn": consulted_on.isoformat(),
        "stoppedForLogin": stopped_for_login,
        "privacy": "GSMs e documentos mascarados; números de contrato, dados cadastrais e valores identificadores não são retornados.",
        "validationNote": "A correspondência exige contrato exato ou associação única e segura. A fidelização precisa começar em até 15 dias contando a venda como dia 1, com motivo compatível; fidelização antiga não comprova a venda.",
    }

@app.post("/api/cbcf/stop")
# Interrompe a automação e fecha o navegador CBCF.
async def stop_cbcf() -> dict[str, Any]:
    async with _lock:
        await _close_browser()
    _state["message"] = "Navegador do Both encerrado."
    return {"ok": True, "message": _state["message"]}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("agent:app", host="127.0.0.1", port=8765, reload=False)
