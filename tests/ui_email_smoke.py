"""Smoke test do e-mail das lojas: lista, envio sozinho ao terminar, nada repetido e falha mostrada (dados fictícios, Outlook simulado)."""
from __future__ import annotations

import asyncio
import base64
import os
import sys
import tempfile
import threading
import zipfile
from http.server import ThreadingHTTPServer
from pathlib import Path

from playwright.async_api import async_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ui_import_smoke import ROOT, _sheet_texts, _write_xlsx  # noqa: E402

HEAD = ["Pedido", "Número da Ordem Siebel", "Data Venda", "GSM", "Cliente", "CPF", "Filial", "Vendedor", "Modalidade", "Plano Operadora"]
FAKE_APP = """() => { window.mails = []; window.notices = []; window.refuse = []; window.pywebview = { api: {
  notify: async (...args) => { window.notices.push(args); return true; },
  send_store_emails: async items => { window.mails.push(items); const sent = items.map(item => !window.refuse.includes(item.to));
    return { sent, message: sent.every(Boolean) ? '' : 'O Outlook não aceitou o envio.' }; } } }; }"""


def write_files(folder: Path) -> dict[str, str]:
    def line(n, store):
        return [f"PV-880{n}", f"1-880{n}", "20/12/2026", f"6190000880{n}", f"Cliente {n}", "90000088100", store, "Ana Teste", "UPGRADE PÓS-PÓS", "TIM BLACK A"]
    first = [line(1, "LOJA UM"), line(2, "LOJA DOIS"), line(3, "LOJA TRES")]
    _write_xlsx(folder / "datasys.xlsx", [HEAD, *first], "RELTOTALATIVACOES")
    _write_xlsx(folder / "datasys2.xlsx", [HEAD, *first, line(4, "LOJA DOIS")], "RELTOTALATIVACOES")
    (folder / "thalles.csv").write_text("ID DO PACOTE|Protocolo|MSISDN|CPF|Operação|Plano|IMEI|Status|Loja|Data da transação\n"
                                       "770001|1-8801|61900008801|90000088100|Troca de plano|TIM Black A||black|LOJA UM|2026-12-20\n"
                                       "770009|1-8899|61900008899|90000088290|Troca de plano|TIM Black A||green|LOJA UM|2026-12-01\n", encoding="utf-8")
    _write_xlsx(folder / "emails.xlsx", [["Loja", "E-mail"], ["Loja Um", "Loja.Um@example.com"], ["LOJA DOIS", "loja.dois@example.com"], ["LOJA TRES", ""]], "Lojas")
    return {path.stem: str(path) for path in folder.iterdir()}


async def run() -> None:
    sys.path.insert(0, str(ROOT / "desktop"))
    from static_server import LocalUiHandler

    server = ThreadingHTTPServer(("127.0.0.1", 0), lambda *args, **kwargs: LocalUiHandler(*args, directory=str(ROOT), **kwargs))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    shots = os.environ.get("UI_SHOTS")
    with tempfile.TemporaryDirectory(prefix="telecel-ui-email-") as directory:
        files = write_files(Path(directory))
        try:
            async with async_playwright() as playwright:
                browser = await playwright.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE") or None)
                page = await browser.new_page(viewport={"width": 1360, "height": 900}, reduced_motion="reduce")
                errors: list[str] = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.on("dialog", lambda dialog: asyncio.ensure_future(dialog.accept()))
                await page.route("http://127.0.0.1:8765/**", lambda route: route.fulfill(json={"browser": "running", "authenticated": True, "ok": True, "results": [], "saleChecks": [], "summary": {}}))
                await page.route("https://fonts.*/**", lambda route: route.abort())
                state = lambda: page.locator("#store-mail-state").inner_text()
                sent = lambda: page.evaluate("() => window.mails.map(items => items.map(item => item.to))")

                async def audit(datasys):
                    await page.locator('.side-link[data-view="overview"]').click()
                    await page.locator("#datasys-file").set_input_files(files[datasys])
                    await page.locator("#thalles-file").set_input_files(files["thalles"])
                    await page.evaluate("() => { window.notices = []; }")
                    if not await page.locator("#analyze-files").is_visible():
                        await page.locator("#import-toggle").click()
                    await page.locator("#analyze-files").click()
                    await page.wait_for_function("() => window.notices.some(notice => notice[0] === 'Auditoria concluída')", timeout=15000)
                    await page.wait_for_timeout(300)
                    await page.locator('.side-link[data-view="ranking"]').click()

                await page.goto(f"http://127.0.0.1:{server.server_port}/index.html", wait_until="domcontentloaded")
                await page.evaluate(FAKE_APP)
                # Computador que não ligou o envio: a auditoria termina e nenhum e-mail sai.
                await audit("datasys")
                assert await sent() == []
                assert await page.locator("#store-mail-send").is_disabled()
                await page.locator("#store-mail summary").click()
                await page.locator("#store-mail-file").set_input_files(files["emails"])
                await page.wait_for_function("() => document.querySelector('[data-store-mail=\"LOJA UM\"]')?.value === 'loja.um@example.com'", timeout=15000)
                assert "LOJA TRES (sem e-mail)" in await state(), await state()
                assert await page.locator("#store-mail-send").inner_text() == "Enviar agora para 2 lojas"
                if shots:
                    for theme in ("light", "dark"):
                        await page.evaluate("theme => { document.documentElement.dataset.theme = theme; }", theme)
                        await page.locator("#store-mail").screenshot(path=f"{shots}/email-{theme}.png", animations="disabled")
                    await page.evaluate("() => { document.documentElement.dataset.theme = 'light'; }")
                    await page.set_viewport_size({"width": 390, "height": 900})
                    await page.locator("#store-mail").screenshot(path=f"{shots}/email-390.png", animations="disabled")
                    await page.set_viewport_size({"width": 1360, "height": 900})
                # Teste: vai só para a própria conta e não marca nada como enviado.
                await page.locator("#store-mail-test").click()
                await page.wait_for_function("() => window.mails.length === 1", timeout=5000)
                assert await page.evaluate("() => [window.mails[0].length, window.mails[0][0].to, window.mails[0][0].test]") == [1, "", True]
                # Uma loja falha: só ela continua na lista para enviar de novo.
                await page.wait_for_function("() => document.querySelector('#store-mail-send').textContent === 'Enviar agora para 2 lojas'", timeout=5000)
                await page.evaluate("() => { window.refuse = ['loja.dois@example.com']; }")
                await page.locator("#store-mail-send").click()
                await page.wait_for_function("() => document.querySelector('#store-mail-state').textContent.includes('Não enviado: LOJA DOIS')", timeout=5000)
                assert (await sent())[1] == ["loja.dois@example.com", "loja.um@example.com"]
                await page.evaluate("() => { window.refuse = []; }")
                assert await page.locator("#store-mail-send").inner_text() == "Enviar agora para 1 loja"
                await page.locator("#store-mail-send").click()
                await page.wait_for_function("() => window.mails.length === 3 && document.querySelector('#store-mail-send').disabled", timeout=5000)
                assert (await sent())[2] == ["loja.dois@example.com"]
                # Cada planilha só tem a loja dela.
                sheets = await page.evaluate("() => window.mails[1].map(item => [item.filename, item.content])")
                for (name, content), own, other in zip(sheets, ("LOJA DOIS", "LOJA UM"), ("LOJA UM", "LOJA DOIS")):
                    path = Path(directory) / name
                    path.write_bytes(base64.b64decode(content))
                    with zipfile.ZipFile(path) as book:
                        text = str(_sheet_texts(book))
                    assert own in text and other not in text and "MOTIVO DO ERRO" in text, name
                    assert ("Fraude" in text) == (own == "LOJA UM")
                # Ligado: a mesma auditoria não repete e-mail; com erro novo, só a loja dele recebe, sozinha.
                await page.locator("#store-mail-auto").check()
                await audit("datasys")
                assert len(await sent()) == 3, await sent()
                await audit("datasys2")
                await page.wait_for_function("() => window.mails.length === 4", timeout=5000)
                assert (await sent())[3] == ["loja.dois@example.com"]
                assert "2 vendas com erro" in await page.evaluate("() => window.mails[3][0].subject")
                assert "sendo <b>1 nova</b>" in await page.evaluate("() => window.mails[3][0].html")
                await page.wait_for_function("() => window.notices.some(notice => notice[0] === 'E-mail das lojas')", timeout=5000)
                # Fecha e abre: endereços e opção continuam neste computador.
                await page.reload(wait_until="domcontentloaded")
                await page.wait_for_selector("#sales-rows .sale-item", state="attached", timeout=15000)
                await page.locator('.side-link[data-view="ranking"]').click()
                assert await page.locator("#store-mail-auto").is_checked()
                assert await page.locator("#store-mail-send").is_disabled()
                assert not errors, errors
                await browser.close()
        finally:
            server.shutdown()
    print("UI e-mail das lojas: lista, envio, repetição e falha passaram.")


if __name__ == "__main__":
    asyncio.run(run())
