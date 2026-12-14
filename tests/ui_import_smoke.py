"""Smoke test da interface: importação local de relatórios sintéticos (CBCF simulado, nunca real)."""
from __future__ import annotations

import asyncio
import csv
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import tempfile
import threading
import zipfile

from playwright.async_api import async_playwright


ROOT = Path(__file__).resolve().parents[1]


def _column(index: int) -> str:
    result = ""
    while index:
        index, remainder = divmod(index - 1, 26)
        result = chr(65 + remainder) + result
    return result


def _write_xlsx(path: Path, rows: list[list[str]], sheet_name: str) -> None:
    sheet = ['<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>']
    for row_index, row in enumerate(rows, 1):
        sheet.append(f'<row r="{row_index}">')
        for column_index, value in enumerate(row, 1):
            text = str(value).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            sheet.append(f'<c r="{_column(column_index)}{row_index}" t="inlineStr"><is><t>{text}</t></is></c>')
        sheet.append("</row>")
    sheet.append("</sheetData></worksheet>")
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as workbook:
        workbook.writestr("[Content_Types].xml", '''<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>''')
        workbook.writestr("_rels/.rels", '''<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>''')
        workbook.writestr("xl/workbook.xml", f'''<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="{sheet_name}" sheetId="1" r:id="rId1"/></sheets></workbook>''')
        workbook.writestr("xl/_rels/workbook.xml.rels", '''<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>''')
        workbook.writestr("xl/worksheets/sheet1.xml", "".join(sheet))


class _QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


async def run() -> None:
    with tempfile.TemporaryDirectory(prefix="telecel-ui-smoke-") as directory:
        test_data = Path(directory)
        _write_xlsx(test_data / "datasys.xlsx", [
            ["GSM", "Nome Cliente", "Loja", "Vendedor", "Pedido", "Número Ordem Siebel", "Data Venda", "Plano", "Status", "Operação", "Grupo Estoque", "Serial"],
            ["61999990000", "Cliente Teste", "Loja Teste", "Ana Teste", "PV-9001", "PV-9001", "09/12/2026", "", "Green", "Venda de aparelho", "APARELHOS", "356938035643809"],
            ["61999990002", "Cliente Pendente", "Loja Teste", "Ana Teste", "PV-9002", "PV-9002", "09/12/2026", "TIM Black", "Green", "Ativação", "", ""],
        ], "RelTotalAtivacoesExport")
        with (test_data / "thalles.csv").open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(["GSM", "Nome Cliente", "Loja", "Vendedor", "Protocolo", "Data Venda", "Plano", "Status", "Operação", "IMEI"])
            writer.writerow(["61999990000", "Cliente Teste", "Loja Teste", "Ana Teste", "PV-9001", "09/12/2026", "", "Green", "Venda de aparelho", "356938035643809"])
            writer.writerow(["61999990003", "Cliente Thales", "Loja Teste", "Ana Teste", "PV-9003", "09/12/2026", "TIM Black", "Green", "Ativação", ""])
            writer.writerow(["61999990004", "Troca de chip ignorada", "Loja Teste", "Ana Teste", "PV-9004", "09/12/2026", "", "Green", "troca_tit", ""])

        server = ThreadingHTTPServer(("127.0.0.1", 0), lambda *args, **kwargs: _QuietHandler(*args, directory=str(ROOT), **kwargs))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            async with async_playwright() as playwright:
                # Em ambientes com navegador pré-instalado, aponte PLAYWRIGHT_CHROMIUM_EXECUTABLE.
                executable = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE") or None
                browser = await playwright.chromium.launch(headless=True, executable_path=executable)
                page = await browser.new_page()
                page_errors: list[str] = []
                page.on("pageerror", lambda error: page_errors.append(str(error)))

                async def mock_cbcf(route):
                    url = route.request.url
                    if url.endswith("/api/cbcf/status"):
                        return await route.fulfill(status=200, json={"browser": "running", "authenticated": True})
                    if url.endswith("/api/cbcf/start"):
                        return await route.fulfill(status=200, json={"ok": True})
                    return await route.fulfill(status=200, json={"ok": True, "results": [], "saleChecks": [], "summary": {}})

                await page.route("http://127.0.0.1:8765/**", mock_cbcf)
                await page.route("https://fonts.googleapis.com/**", lambda route: route.abort())
                await page.route("https://fonts.gstatic.com/**", lambda route: route.abort())
                await page.goto(f"http://127.0.0.1:{server.server_port}/index.html", wait_until="domcontentloaded")
                assert await page.locator("#doccenter-file").count() == 0, "DOC CENTER ainda aparece como fonte importável"
                await page.locator("#datasys-file").set_input_files(str(test_data / "datasys.xlsx"))
                await page.locator("#thalles-file").set_input_files(str(test_data / "thalles.csv"))
                await page.locator("#analyze-files").click()
                await page.wait_for_function(
                    "() => (document.querySelector('#category-all-count')?.textContent || '').trim() === '3'",
                    timeout=15000,
                )
                await page.wait_for_function(
                    "() => /1 troca.{0,20}titularidade/i.test(document.querySelector('#mapping-hint')?.textContent || '')",
                    timeout=15000,
                )
                assert (await page.locator("#category-all-count").inner_text()).strip() == "3"
                assert (await page.locator("#category-released-count").inner_text()).strip() == "1"
                assert (await page.locator("#category-pending-count").inner_text()).strip() == "2"
                assert (await page.locator("#category-error-count").inner_text()).strip() == "0"
                assert "Cliente Teste" in await page.locator("#sales-rows").inner_text()
                assert "Troca de chip ignorada" not in await page.locator("#sales-rows").inner_text()
                await page.reload(wait_until="domcontentloaded")
                await page.wait_for_function(
                    "() => (document.querySelector('#import-status')?.textContent || '').includes('Auditoria local restaurada')",
                    timeout=15000,
                )
                assert (await page.locator("#category-all-count").inner_text()).strip() == "3"
                await page.locator('button[data-view="overview"]').first.click()
                async with page.expect_download() as download_info:
                    await page.locator("#export-two-source").click()
                download = await download_info.value
                report_path = test_data / "report.xlsx"
                await download.save_as(report_path)
                with zipfile.ZipFile(report_path) as report:
                    workbook_xml = report.read("xl/workbook.xml").decode("utf-8")
                    assert workbook_xml.count("<sheet ") == 8, workbook_xml
                    assert 'name="Instruções"' in workbook_xml, "Guia de uso do relatório não foi incluído"
                    summary_xml = report.read("xl/worksheets/sheet1.xml").decode("utf-8")
                    assert 'r="A1"' in summary_xml, "Resumo não começou com cabeçalhos"
                    assert "DOC CENTER" not in workbook_xml, "O relatório ainda inclui a fonte removida"
                    all_xml = "".join(report.read(name).decode("utf-8", errors="ignore") for name in report.namelist() if name.endswith(".xml"))
                    assert "Troca de chip ignorada" not in all_xml and "troca_tit" not in all_xml, "Troca de chip vazou para o relatório"
                assert not page_errors, page_errors
                print("OK: Datasys e Thales importados; 3 resultados restaurados do histórico; 1 aparelho aprovado e 2 pendentes; 1 troca de titularidade excluída; Resumo + 7 abas de auditoria + Instruções; CBCF simulado.")
                await browser.close()
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    asyncio.run(run())
