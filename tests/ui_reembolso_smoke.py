"""Smoke test do reembolso da TIM: tabela semanal, planilha de reembolsos, histórico e Excel (dados fictícios, CBCF simulado)."""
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

IMEI = "350000000000019"
HEAD = ["Regra Reembolso Pós Fidelizado", "CATEGORIA MKT", "CÓDIGO", "DESCRIÇÃO COMERCIAL", "DESCRIÇÃO SAP", "PRÉ", "PREÇO BASE FATURAMENTO RETAIL",
        "CONTROLE NÃO FIDELIZADO - TODOS", "PÓS PAGO NÃO FIDELIZADO - VIDE ABA REGRAS"]


def write_files(folder: Path) -> dict[str, str]:
    _write_xlsx(folder / "datasys.xlsx", [
        ["Pedido", "Número da Ordem Siebel", "Data Venda", "GSM", "Cliente", "CPF", "Filial", "Vendedor", "Modalidade", "Plano Operadora", "IMEI", "Aparelho",
         "Valor Compra", "Valor Plano", "Base Faturamento Compra", "Base Faturamento Venda"],
        ["PV-8801", "1-8801", "24/12/2026", "61900008801", "Cliente Aparelho", "90000088100", "LOJA TESTE", "Ana Teste", "TROCA DE APARELHO", "TIM BLACK A", IMEI,
         "FONE A 128GB-PRETO", "$R$700.00", "$R$900.00", "$R$1000.00", "$R$1100.00"]], "RELTOTALATIVACOES")
    (folder / "thalles.csv").write_text("ID DO PACOTE|Protocolo|MSISDN|CPF|Operação|Plano|IMEI|Status|Loja|Data da transação\n"
                                       f"770001|1-8801|61900008801|90000088100|Venda de aparelho|TIM Black A|{IMEI}|green|LOJA TESTE|2026-12-24\n", encoding="utf-8")
    _write_xlsx(folder / "tabela.xlsx", [["CANAL:", "REVENDAS", "DATA INÍCIO:", "23/12/2026"], HEAD,
                                         ["Price Oferta", "21X", "9000001", "FONE A", "FONE A 128GB-PRETO", "2000", "1000", "1300", "1200"]], "REV")
    _write_xlsx(folder / "reembolsos.xlsx", [
        ["Filial", "Número PV", "Data Pedido", "Tipo Pedido", "Descrição", "Serial", "Nome Cliente", "TIPO DE REMUNERAÇÃO", "VLR PRICE", "VALOR PRICE BACK"],
        ["LOJA TESTE", "PV-8801", "2026-12-24 10:00:00", "Venda", "FONE A", IMEI, "Nome Que Nao Pode Aparecer", "ADM", "0", "-12.34"]], "REEMBOLSOS")
    return {path.stem: str(path) for path in folder.iterdir()}


async def run() -> None:
    sys.path.insert(0, str(ROOT / "desktop"))
    from static_server import LocalUiHandler

    server = ThreadingHTTPServer(("127.0.0.1", 0), lambda *args, **kwargs: LocalUiHandler(*args, directory=str(ROOT), **kwargs))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    shots = os.environ.get("UI_SHOTS")
    with tempfile.TemporaryDirectory(prefix="telecel-ui-reembolso-") as directory:
        files = write_files(Path(directory))
        try:
            async with async_playwright() as playwright:
                browser = await playwright.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE") or None)
                page = await browser.new_page(viewport={"width": 1360, "height": 900}, reduced_motion="reduce")
                errors: list[str] = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                await page.route("http://127.0.0.1:8765/**", lambda route: route.fulfill(json={"browser": "running", "authenticated": True, "ok": True, "results": [], "saleChecks": [], "summary": {}}))
                await page.route("https://fonts.*/**", lambda route: route.abort())
                text = lambda selector: page.locator(selector).inner_text()
                name, detail = "#reimbursement-file-name", "#sale-detail"
                url = f"http://127.0.0.1:{server.server_port}/index.html"
                await page.goto(url, wait_until="domcontentloaded")
                if shots:
                    for width in (1360, 900, 390):
                        await page.set_viewport_size({"width": width, "height": 900})
                        await page.locator(".import-workspace").screenshot(path=f"{shots}/importar-{width}.png", animations="disabled")
                    await page.set_viewport_size({"width": 1360, "height": 900})
                # Os três arquivos arrastados juntos: cada um vai para o seu lugar.
                payload = [[Path(files[key]).name, base64.b64encode(Path(files[key]).read_bytes()).decode()] for key in ("tabela", "datasys", "thalles")]
                await page.evaluate("""files => { const data = new DataTransfer();
                  files.forEach(([name, body]) => data.items.add(new File([Uint8Array.from(atob(body), c => c.charCodeAt(0))], name)));
                  window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })); }""", payload)
                await page.wait_for_function("() => !document.querySelector('#analyze-files').disabled && document.querySelector('#reimbursement-file-name').textContent.startsWith('Tabela')", timeout=15000)
                assert await text(name) == "Tabela TIM de 23/12/2026" and await text("#datasys-file-name") == "datasys.xlsx"
                # Tabela colocada no cartão errado: avisa em vez de auditar.
                await page.locator("#datasys-file").set_input_files(files["tabela"])
                await page.locator("#analyze-files").click()
                await page.wait_for_function("() => document.querySelector('#import-status').textContent.includes('Tabela TIM ou reembolsos')", timeout=15000)
                await page.locator("#datasys-file").set_input_files(files["datasys"])
                await page.locator("#analyze-files").click()
                await page.wait_for_selector("#sales-rows .sale-item", timeout=15000)
                await page.locator("#sales-rows .sale-item").first.click()
                shown = await text(detail)
                assert "Price Oferta" in shown and "R$ 63,53" in shown and "-R$ 63,53" in shown and "Calculado com a tabela TIM de 23/12/2026" in shown, shown
                result = await text("#sale-detail .result-pill")
                if shots:
                    await page.locator(detail).screenshot(path=f"{shots}/venda.png", animations="disabled")
                # A planilha da loja entra com a auditoria aberta: vale no lugar do cálculo e não muda o resultado.
                await page.locator("#reimbursement-file").set_input_files(files["reembolsos"])
                await page.wait_for_function("() => document.querySelector('#sale-detail').textContent.includes('-R$ 12,34')", timeout=15000)
                assert "ADM" in await text(detail) and await text("#sale-detail .result-pill") == result
                assert await text(name) == "Planilha de reembolsos: 1 item"
                async with page.expect_download() as info:
                    await page.evaluate("() => document.querySelector('#export-full').click()")
                report = Path(directory) / "saida.xlsx"
                await (await info.value).save_as(report)
                with zipfile.ZipFile(report) as book:
                    sheets = _sheet_texts(book)
                assert "Reembolsos" in sheets and IMEI in sheets["Reembolsos"], list(sheets)
                assert "Nome Que Nao Pode Aparecer" not in str(sheets)
                # Documento do financeiro: a regional é digitada uma vez, separa o resumo e pode ser lida do próprio arquivo.
                await page.locator('.side-link[data-view="fontes"]').click()
                # As lojas do grupo já vêm prontas; só a loja nova aparece como faltando.
                assert await text("#store-groups-state") == "Sem regional: LOJA TESTE. Informe abaixo."
                assert not await page.locator("#store-groups-list").is_visible()
                if shots:
                    await page.locator("#store-groups").screenshot(path=f"{shots}/regional-fechada.png", animations="disabled")
                await page.locator("#store-groups summary").click()
                assert await page.locator("#store-groups-list input").count() == 22
                group = page.locator('[data-store-group="LOJA TESTE"]')
                await group.fill("norte")
                await group.press("Tab")
                assert await group.input_value() == "NORTE"
                assert await text("#store-groups-state") == "As 22 lojas já têm regional. Só mexa se alguma mudar."
                if shots:
                    await page.locator("#store-groups").screenshot(path=f"{shots}/regional.png", animations="disabled")
                await page.locator('.side-link[data-view="overview"]').click()
                async with page.expect_download() as info:
                    await page.locator("#export-finance").click()
                finance = Path(directory) / "financeiro.xlsx"
                assert (await info.value).suggested_filename == "documento-financeiro-24-12-26.xlsx"
                await (await info.value).save_as(finance)
                with zipfile.ZipFile(finance) as book:
                    sheets = _sheet_texts(book)
                assert list(sheets) == ["RESUMO NORTE", "RESUMO POR LOJA E CONSULTOR", "BASE DE VENDAS"], list(sheets)
                assert "90000088100" not in str(sheets), "o CPF não vai no documento do financeiro"
                await page.locator('.side-link[data-view="fontes"]').click()
                await group.fill("")
                await group.press("Tab")
                await page.locator("#store-groups-file").set_input_files(str(finance))
                await page.wait_for_function("() => document.querySelector('[data-store-group=\"LOJA TESTE\"]')?.value === 'NORTE'", timeout=15000)
                # Fecha e abre o app: a tabela da semana continua guardada; a auditoria traz a planilha dela.
                await page.wait_for_timeout(300)
                # Auditoria salva por versão anterior, sem a situação no índice: é completada sozinha.
                await page.evaluate("""() => window.TelecelAuditStore.list().then(records => Promise.all(records.map(record =>
                  window.TelecelAuditStore.saveSituation({ ...record, status: "paused" }, null))))""")
                await page.goto(url, wait_until="domcontentloaded")
                await page.wait_for_function("() => document.querySelector('#reimbursement-file-name').textContent.startsWith('Planilha')", timeout=15000)
                assert await page.evaluate("() => window.TelecelAuditStore.priceTables().then(tables => tables.map(table => table.start))") == ["2026-12-23"]
                await page.wait_for_function("() => window.TelecelAuditStore.list().then(records => records.every(record => window.TelecelAuditEngine.situationLabel(record.situation).startsWith('concluída')))", timeout=15000)
                assert not errors, errors
                await browser.close()
        finally:
            server.shutdown()
    print("UI reembolso: tabela da TIM, planilha, histórico e Excel passaram.")


if __name__ == "__main__":
    asyncio.run(run())
