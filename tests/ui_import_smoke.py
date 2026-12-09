"""Synthetic browser smoke test for local report import (CBCF is deliberately mocked)."""
from __future__ import annotations

import asyncio
import csv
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


def _write_xlsx(path: Path, rows: list[list[str]]) -> None:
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
        workbook.writestr("xl/workbook.xml", '''<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="BASE DE VENDAS" sheetId="1" r:id="rId1"/></sheets></workbook>''')
        workbook.writestr("xl/_rels/workbook.xml.rels", '''<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>''')
        workbook.writestr("xl/worksheets/sheet1.xml", "".join(sheet))


class _QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


async def run() -> None:
    with tempfile.TemporaryDirectory(prefix="telecel-ui-smoke-") as directory:
        test_data = Path(directory)
        _write_xlsx(test_data / "datasys.xlsx", [
            ["GSM", "Nome Cliente", "Loja", "Vendedor", "Número Ordem Siebel", "Data Venda", "Plano", "Status", "Operação"],
            ["61999990000", "Cliente Teste", "Loja Teste", "Ana Teste", "PV-9001", "09/12/2026", "", "Green", "Ativação"],
        ])
        with (test_data / "thalles.csv").open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(["GSM", "Nome Cliente", "Loja", "Vendedor", "Protocolo", "Data Venda", "Plano", "Status", "Operação"])
            writer.writerow(["61999990000", "Cliente Teste", "Loja Teste", "Ana Teste", "PV-9001", "09/12/2026", "", "Green", "Ativação"])

        server = ThreadingHTTPServer(("127.0.0.1", 0), lambda *args, **kwargs: _QuietHandler(*args, directory=str(ROOT), **kwargs))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            async with async_playwright() as playwright:
                browser = await playwright.chromium.launch(headless=True, channel="chromium")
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
                assert await page.evaluate("typeof window.XLSX") == "object", "SheetJS local não carregou"
                await page.locator("#datasys-file").set_input_files(str(test_data / "datasys.xlsx"))
                await page.locator("#thalles-file").set_input_files(str(test_data / "thalles.csv"))
                await page.locator("#analyze-files").click()
                await page.wait_for_function(
                    "() => /Nenhuma venda atende aos critérios|Auditoria concluída|Consultas CBCF encerradas/.test(document.querySelector('#import-status')?.textContent || '')",
                    timeout=15000,
                )
                assert (await page.locator("#category-all-count").inner_text()).strip() == "1"
                assert (await page.locator("#category-released-count").inner_text()).strip() == "1"
                assert "Cliente Teste" in await page.locator("#sales-rows").inner_text()
                assert not page_errors, page_errors
                print("OK: XLSX + CSV importados; 1 transação conciliada e aprovada; leitor Excel local; chamadas CBCF mockadas.")
                await browser.close()
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    asyncio.run(run())
