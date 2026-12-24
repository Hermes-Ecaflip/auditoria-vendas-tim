"""Smoke test da interface: importação local de relatórios sintéticos (CBCF simulado, nunca real)."""
from __future__ import annotations

import asyncio
import base64
import csv
import html
import json
import os
import re
import sys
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


def _sheet_texts(report: zipfile.ZipFile) -> dict[str, list[str]]:
    """Textos de cada aba do .xlsx exportado (strings compartilhadas e inline), pelo nome da aba."""
    names = report.namelist()
    shared: list[str] = []
    if "xl/sharedStrings.xml" in names:
        for item in re.findall(r"<si>(.*?)</si>", report.read("xl/sharedStrings.xml").decode("utf-8"), re.S):
            shared.append(html.unescape("".join(re.findall(r"<t[^>]*>(.*?)</t>", item, re.S))))
    rels = dict(re.findall(r'Id="([^"]+)"[^>]*Target="([^"]+)"', report.read("xl/_rels/workbook.xml.rels").decode("utf-8")))
    rels.update({rid: target for target, rid in re.findall(r'Target="([^"]+)"[^>]*Id="([^"]+)"', report.read("xl/_rels/workbook.xml.rels").decode("utf-8"))})
    result: dict[str, list[str]] = {}
    for name, rid in re.findall(r'<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"', report.read("xl/workbook.xml").decode("utf-8")):
        target = rels[rid].lstrip("/")
        xml = report.read(target if target.startswith("xl/") else "xl/" + target).decode("utf-8")
        texts = [shared[int(index)] for index in re.findall(r'<c [^>]*t="s"[^>]*>\s*<v>(\d+)</v>', xml)]
        texts += [html.unescape(value) for value in re.findall(r'<c [^>]*t="str"[^>]*>\s*<v>(.*?)</v>', xml, re.S)]
        texts += [html.unescape("".join(re.findall(r"<t[^>]*>(.*?)</t>", cell, re.S))) for cell in re.findall(r"<is>(.*?)</is>", xml, re.S)]
        result[html.unescape(name)] = texts
    return result


class _QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


async def run() -> None:
    with tempfile.TemporaryDirectory(prefix="telecel-ui-smoke-") as directory:
        test_data = Path(directory)
        _write_xlsx(test_data / "datasys.xlsx", [
            ["GSM", "Nome Cliente", "Loja", "Vendedor", "Pedido", "Número Ordem Siebel", "Data Venda", "Plano", "Status", "Operação", "Grupo Estoque", "Serial", "Número do Contrato"],
            ["61999990000", "Cliente Teste", "Loja Teste", "Ana Teste", "PV-9001", "PV-9001", "09/12/2026", "", "Green", "Venda de aparelho", "APARELHOS", "350000035643804", ""],
            ["61999990002", "Cliente Pendente", "Loja Teste", "Ana Teste", "PV-9002", "PV-9002", "09/12/2026", "TIM Black", "Green", "Ativação", "", "", ""],
            ["61999990003", "Cliente Aguardando", "Loja Teste", "Ana Teste", "PV-9003", "PV-9003", "09/12/2026", "TIM Black", "Green", "Ativação", "", "", ""],
            ["61999990005", "Cliente Fidelizado", "Loja Teste", "Ana Teste", "PV-9005", "PV-9005", "09/12/2026", "TIM Black", "Green", "Ativação", "", "", "123456"],
        ] + [
            # Volume para testar a rolagem da lista: vendas sem nenhum pacote no Thalles (erro "Sem pacote no Thalles").
            [f"6198888{index:04d}", f"Cliente Volume {index:02d}", "Loja Teste", "Ana Teste", f"PV-8{index:03d}", f"PV-8{index:03d}",
             "09/12/2026", "TIM Black", "", "Ativação", "", "", ""]
            for index in range(40)
        ], "RelTotalAtivacoesExport")
        with (test_data / "thalles.csv").open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream)
            # Regra 4: pacote aprovado só libera com o envio da documentação registrado no histórico do Thalles.
            released = "alterado por Analista Ficticio em 09/12/2026 10:05 Documento liberado"
            writer.writerow(["GSM", "Nome Cliente", "Loja", "Vendedor", "Protocolo", "Data Venda", "Plano", "Status", "Operação", "IMEI", "Número do Contrato", "Histórico de Alterações"])
            writer.writerow(["61999990000", "Cliente Teste", "Loja Teste", "Ana Teste", "PV-9001", "09/12/2026", "", "Green", "Venda de aparelho", "350000035643804", "", released])
            # Pacotes ainda não aprovados no Thalles (status Pending): as duas vendas ficam pendentes, não vão ao CBCF.
            # (Venda sem pacote que confira e pacote sem venda são erro desde a decisão de 17/12/2026.)
            writer.writerow(["61999990002", "Cliente Pendente", "Loja Teste", "Ana Teste", "PV-9002", "09/12/2026", "TIM Black", "Pending", "Ativação", "", "", ""])
            writer.writerow(["61999990003", "Cliente Aguardando", "Loja Teste", "Ana Teste", "PV-9003", "09/12/2026", "TIM Black", "Pending", "Ativação", "", "", ""])
            writer.writerow(["61999990004", "Troca de chip ignorada", "Loja Teste", "Ana Teste", "PV-9004", "09/12/2026", "", "Green", "troca_tit", "", "", ""])
            writer.writerow(["61999990005", "Cliente Fidelizado", "Loja Teste", "Ana Teste", "PV-9005", "09/12/2026", "TIM Black", "Green", "Ativação", "", "123456", released])

        # Usa o mesmo servidor restrito do aplicativo desktop (lista branca de arquivos).
        sys.path.insert(0, str(ROOT / "desktop"))
        from static_server import LocalUiHandler

        server = ThreadingHTTPServer(("127.0.0.1", 0), lambda *args, **kwargs: LocalUiHandler(*args, directory=str(ROOT), **kwargs))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            async with async_playwright() as playwright:
                # Em ambientes com navegador pré-instalado, aponte PLAYWRIGHT_CHROMIUM_EXECUTABLE.
                executable = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE") or None
                browser = await playwright.chromium.launch(headless=True, executable_path=executable)
                page = await browser.new_page()
                page_errors: list[str] = []
                sent_sales: list[dict] = []
                sent_batches: list[tuple] = []
                page.on("pageerror", lambda error: page_errors.append(str(error)))

                async def mock_cbcf(route):
                    url = route.request.url
                    if url.endswith("/api/cbcf/status"):
                        return await route.fulfill(status=200, json={"browser": "running", "authenticated": True})
                    if url.endswith("/api/cbcf/start"):
                        return await route.fulfill(status=200, json={"ok": True})
                    if url.endswith("/api/cbcf/batch-fidelities"):
                        # CBCF SIMULADO: não é homologação real. Devolve fidelização compatível no dia 1 da janela de 15 dias
                        # e ecoa auditId/batchId, como o agente local faz (respostas de outro lote são descartadas).
                        body = json.loads(route.request.post_data or "{}")
                        sent_sales.extend(body.get("sales", []))
                        sent_batches.append((body.get("auditId"), body.get("batchId")))
                        evidence = {"windowStart": "2026-12-09", "windowEnd": "2026-12-23", "fidelityStart": "2026-12-09", "fidelityDay": 1,
                                    "fidelityReason": "Fidelização de plano (simulada)", "contractType": "mobile", "associationMethod": "exact_contract"}
                        checks = [{"saleId": sale["saleId"], "status": "fidelity_in_window", "evidence": evidence,
                                   "label": "Fidelização simulada no teste (dia 1 de 15)"} for sale in body.get("sales", [])]
                        fidelity = {"Categoria": "Multa", "Motivo": "Multa Desc Aparelho (simulada)", "Criação": "10/12/2026", "Expiração": "10/12/2027"}
                        results = [{"item": index + 1, "sourceIndexes": [index + 1], "status": "completed", "contracts": [
                                       {"contractType": "mobile", "status": "completed", "matchedSaleIds": [sale["saleId"]], "fidelities": {"current": [{"rows": [fidelity]}], "terminated": []}}
                                       for sale in body.get("sales", []) if sale["gsm"] == gsm and sale["saleKind"] == "aparelho"]}
                                   for index, gsm in enumerate(body.get("gsms", []))]
                        return await route.fulfill(status=200, json={"ok": True, "results": results, "saleChecks": checks, "summary": {},
                                                                     "consultedOn": "2026-12-16", "auditId": body.get("auditId"),
                                                                     "batchId": body.get("batchId")})
                    return await route.fulfill(status=200, json={"ok": True, "results": [], "saleChecks": [], "summary": {}})

                await page.route("http://127.0.0.1:8765/**", mock_cbcf)
                await page.route("https://fonts.googleapis.com/**", lambda route: route.abort())
                await page.route("https://fonts.gstatic.com/**", lambda route: route.abort())
                await page.goto(f"http://127.0.0.1:{server.server_port}/index.html", wait_until="domcontentloaded")
                assert await page.locator("#doccenter-file").count() == 0, "DOC CENTER ainda aparece como fonte importável"
                # Zoom do app: Ctrl + roda do mouse aumenta/diminui (10% por passo), Ctrl + 0 volta a 100%.
                await page.mouse.move(400, 300)
                await page.keyboard.down("Control")
                await page.mouse.wheel(0, -120)
                await page.mouse.wheel(0, -120)
                await page.keyboard.up("Control")
                await page.wait_for_function("() => document.documentElement.dataset.zoom === '120'", timeout=5000)
                assert "120%" in await page.locator("#zoom-hint").inner_text()
                await page.keyboard.down("Control")
                await page.mouse.wheel(0, 120)
                await page.keyboard.up("Control")
                await page.wait_for_function("() => document.documentElement.dataset.zoom === '110'", timeout=5000)
                await page.keyboard.press("Control+0")
                await page.wait_for_function("() => document.documentElement.dataset.zoom === '100' && !document.documentElement.style.zoom", timeout=5000)
                assert await page.evaluate("() => localStorage.getItem('telecel-zoom')") == "100"
                # Arrastar para a janela: arquivo estranho é recusado; os dois relatórios, em qualquer ordem, são reconhecidos.
                drop = """files => { const data = new DataTransfer();
                    files.forEach(([name, text]) => data.items.add(new File([Uint8Array.from(atob(text), c => c.charCodeAt(0))], name)));
                    const fire = type => document.body.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
                    fire('dragover'); const shown = !document.querySelector('#drop-overlay').hidden;
                    return [shown, !fire('drop'), document.querySelector('#drop-overlay').hidden]; }"""
                encoded = lambda name: base64.b64encode((test_data / name).read_bytes()).decode()
                assert await page.evaluate(drop, [["lista.csv", base64.b64encode(b"Coluna A;Coluna B\n1;2\n").decode()]]) == [True, True, True]
                await page.wait_for_function("() => document.querySelector('#toast').textContent.startsWith('Não reconheci lista.csv')", timeout=15000)
                assert await page.locator("#analyze-files").is_disabled()
                await page.evaluate(drop, [["b.csv", encoded("thalles.csv")], ["a.xlsx", encoded("datasys.xlsx")]])
                await page.wait_for_function("() => !document.querySelector('#analyze-files').disabled", timeout=15000)
                assert await page.locator("#datasys-file-name").inner_text() == "a.xlsx" and await page.locator("#thalles-file-name").inner_text() == "b.csv"
                await page.locator("#datasys-file").set_input_files(str(test_data / "datasys.xlsx"))
                await page.locator("#thalles-file").set_input_files(str(test_data / "thalles.csv"))
                # O foco que o Windows põe no logo, ao abrir ou ao voltar para o app, não desenha moldura; o Tab desenha.
                other = await browser.new_page()
                await other.goto(page.url, wait_until="load")
                outline = "() => { document.querySelector('a.brand').focus(); return getComputedStyle(document.activeElement).outlineStyle; }"
                assert await other.evaluate(outline) == "none"
                await other.keyboard.press("Tab")
                assert await other.evaluate("() => getComputedStyle(document.activeElement).outlineStyle") != "none"
                await other.evaluate("() => window.dispatchEvent(new Event('blur'))")
                assert await other.evaluate(outline) == "none"
                # Cartões do topo: nunca espremidos, nem com o zoom do app.
                for width, zoom in ((1330, 1), (1330, 1.3), (1920, 1), (1920, 1.5), (960, 1), (400, 1)):
                    await other.set_viewport_size({"width": width, "height": 860})
                    sizes = await other.evaluate("""zoom => { document.documentElement.style.zoom = zoom;
                        return [...document.querySelectorAll('.metric')].map(card => [card.offsetWidth, card.querySelector('small').scrollWidth - card.querySelector('small').clientWidth, card.querySelector('.metric-icon').offsetWidth, card.offsetTop]); }""", zoom)
                    rows = {size[3] for size in sizes}
                    assert all(size[1] <= 0 and size[2] >= 26 for size in sizes) and len(rows) in (1, 2, 3), (width, zoom, sizes)
                await other.close()
                # Sem trabalho o Both dorme; ao terminar, o app pede o aviso do Windows uma vez, só com totais.
                assert await page.locator("#cbc-bot [data-both-avatar]").get_attribute("data-state") == "sleeping"
                await page.evaluate("""() => { window.notices = []; window.pywebview = { api: { notify: async (...args) => { window.notices.push(args); return true; } } }; }""")
                await page.locator("#analyze-files").click()
                await page.wait_for_function(
                    "() => (document.querySelector('#category-released-count')?.textContent || '').trim() === '2'",
                    timeout=15000,
                )
                await page.wait_for_function(
                    "() => /1 troca.{0,20}titularidade/i.test(document.querySelector('#mapping-hint')?.textContent || '')",
                    timeout=15000,
                )
                # Espera o fim da consulta: as contagens aparecem antes do estado final.
                await page.wait_for_function("() => document.querySelector('#cbc-bot [data-both-avatar]').dataset.state === 'done' && !document.querySelector('#analyze-files').disabled", timeout=15000)
                assert (await page.locator("#category-all-count").inner_text()).strip() == "44"
                assert (await page.locator("#category-released-count").inner_text()).strip() == "2"
                assert (await page.locator("#category-pending-count").inner_text()).strip() == "2"
                assert (await page.locator("#category-error-count").inner_text()).strip() == "40"
                # Só a ativação vinculada e Green vai ao CBCF (simulado) para decidir. O aparelho vendido na base exige só o
                # contrato no Thalles: vai por último, em outro lote, só pela data da fidelização. Sem vínculo, não vai.
                assert [(sale["gsm"], sale["saleKind"]) for sale in sent_sales] == [("61999990005", "plano"), ("61999990000", "aparelho")], sent_sales
                # Cada lote leva a auditoria e um identificador próprio (proteção contra respostas atrasadas).
                assert len(sent_batches) == 2 and all(sent_batches[0]) and all(sent_batches[1]), sent_batches
                assert not await page.locator("#resume-audit").is_visible()
                await page.locator("#sales-rows .sale-item", has_text="Cliente Teste").click()
                detail = await page.locator("#sale-detail").inner_text()
                assert "FIDELIZAÇÃO DO APARELHO" in detail and "10/12/2026" in detail and "Aprovada na auditoria" in detail.replace("APROVADA NA AUDITORIA", "Aprovada na auditoria"), detail
                if os.environ.get("UI_SHOTS"):
                    await page.locator("#sale-detail").screenshot(path=os.environ["UI_SHOTS"] + "/aparelho.png")
                progress_text = await page.locator("#audit-percent").inner_text()
                assert "CBCF" in progress_text and "registros analisados" not in progress_text, progress_text
                # Só a venda consultável conta na barra: chega a 100% quando ela foi consultada.
                assert progress_text.startswith("100%"), progress_text
                assert "1 de 1 vendas consultáveis consultadas" in await page.locator("#progress-processed").inner_text()
                # Painel: contagens, ignoradas fora dos totais e conclusão real (42 de 44 com decisão = 95%, nunca 100% com pendências).
                metrics = {key: (await page.locator(f"#metric-{key}").inner_text()).strip()
                           for key in ("total", "release", "errors", "pending", "ignored", "progress")}
                assert metrics == {"total": "44", "release": "2", "errors": "40", "pending": "2", "ignored": "1", "progress": "95%"}, metrics
                assert "2 pendente(s) impedem 100%" in await page.locator("#metric-progress-note").inner_text()
                # Both: avatar com estado "concluído" e texto acessível; o painel não volta para "não conectado".
                avatar = page.locator("#cbc-bot [data-both-avatar]")
                assert await avatar.get_attribute("data-state") == "done", await avatar.get_attribute("data-state")
                assert "concluiu" in (await avatar.get_attribute("aria-label") or ""), await avatar.get_attribute("aria-label")
                assert await page.locator(".progress-title [data-both-avatar]").get_attribute("data-state") == "done"
                await page.wait_for_function("() => window.notices.length > 0", timeout=5000)
                assert await page.evaluate("window.notices") == [["Auditoria concluída", "44 venda(s) conferida(s): 40 com erro e 2 pendente(s)."]], await page.evaluate("window.notices")
                await page.evaluate("() => { delete window.pywebview; }")
                assert "PENDÊNCIA" in await page.locator("#bot-status").inner_text()
                context_text = await page.locator("#audit-context").inner_text()
                assert context_text.startswith("Auditoria atual"), context_text
                # Filtro por cliente (nome ou parte do CPF/CNPJ) e limpeza dos filtros.
                # Depois de conferir, a lista de vendas é a tela aberta e a importação encolhe.
                assert await page.locator("#sales-rows").is_visible() and not await page.locator(".upload-grid").is_visible()
                assert await page.locator("#import-files").inner_text() == "datasys.xlsx + thalles.csv"
                await page.locator("#import-toggle").click()
                assert await page.locator(".upload-grid").is_visible()
                await page.locator("#import-toggle").click()
                await page.wait_for_function("() => document.querySelector('#table-state').textContent === 'CONCLUÍDA, COM PENDENTES'", timeout=5000)
                # Filtros junto da lista: os números das categorias acompanham e cada filtro sai com um clique.
                count_text = lambda key: page.locator(f"#category-{key}-count").inner_text()
                await page.locator("#filter-panel summary").click()
                await page.locator("#filter-customer").fill("cliente teste")
                assert (await page.locator("#filter-count").inner_text()).startswith("Mostrando 1 de 44"), await page.locator("#filter-count").inner_text()
                assert await count_text("all") == "1" and await count_text("error") == "0"
                await page.locator('[data-clear-filter="customer"]').click()
                assert (await page.locator("#filter-customer").input_value()) == ""
                await page.locator("#filter-from").fill("2026-12-10")
                assert await count_text("all") == "0" and "10/12/2026" in await page.locator("#filter-chips").inner_text()
                await page.locator("#filter-from").fill("2026-12-09")
                await page.locator("#filter-to").fill("2026-12-09")
                assert await count_text("all") == "44"
                await page.locator("#clear-filters").click()
                assert (await page.locator("#filter-count").inner_text()).startswith("Mostrando 44 de 44"), await page.locator("#filter-count").inner_text()
                assert not await page.locator("#filter-chips").is_visible()
                # Motivos, cartões e legenda abrem as vendas correspondentes.
                await page.locator('.side-link[data-view="divergencias"]').click()
                assert "40 vendas" in await page.locator("#issue-list button").first.inner_text()
                await page.locator('#pending-list button', has_text="Pacote não aprovado no Thalles").click()
                assert await page.locator("#sales-visible-count").inner_text() == "2 vendas"
                assert "Motivo: Pacote não aprovado no Thalles" in await page.locator("#filter-chips").inner_text()
                await page.locator('.metric[data-open-category="released"]').click()
                assert await page.locator("#sales-visible-count").inner_text() == "2 vendas" and not await page.locator("#filter-chips").is_visible()
                # Atalhos do teclado; dentro de um campo de texto os números continuam sendo texto.
                await page.keyboard.press("4")
                assert await page.locator("#sales-visible-count").inner_text() == "40 vendas"
                selected = lambda: page.locator("#sales-rows .sale-item.selected b").inner_text()
                assert await selected() == "Cliente Volume 00"
                for _ in range(12):
                    await page.keyboard.press("ArrowDown")
                await page.keyboard.press("ArrowUp")
                assert await selected() == "Cliente Volume 11", await selected()
                assert await page.evaluate("""() => { const list = document.querySelector('#sales-rows').getBoundingClientRect(),
                    item = document.querySelector('.sale-item.selected').getBoundingClientRect(); return item.top >= list.top - 1 && item.bottom <= list.bottom + 1; }""")
                await page.keyboard.press("Control+f")
                assert await page.evaluate("() => document.activeElement.id") == "sales-search"
                await page.keyboard.type("volume 1")
                assert await page.locator("#sales-visible-count").inner_text() == "10 vendas"
                await page.locator("#sales-search").fill("")
                await page.keyboard.press("F1")
                assert await page.locator("#shortcuts").is_visible()
                await page.keyboard.press("Escape")
                assert not await page.locator("#shortcuts").is_visible()
                await page.locator("#sales-toolbar, .sales-toolbar > span").first.click()
                await page.keyboard.press("1")
                assert await page.locator("#sales-visible-count").inner_text() == "44 vendas"
                # Clicar no número copia.
                await page.context.grant_permissions(["clipboard-read", "clipboard-write"])
                await page.locator('#sale-detail [data-copy-label="GSM"]').click()
                await page.wait_for_function("() => document.querySelector('#toast').textContent.startsWith('GSM copiado')", timeout=5000)
                assert await page.evaluate("() => navigator.clipboard.readText()") == await page.locator('#sale-detail [data-copy-label="GSM"]').inner_text()
                await page.locator('button[data-view="conferencia"]').first.click()
                await page.set_viewport_size({"width": 1280, "height": 800})
                # Durante uma animação (entrada da tela, scroll-behavior:smooth) o Playwright considera o item
                # "instável" e repete o clique forçando outro alinhamento (block end/center), o que mudaria a
                # rolagem da lista por causa do teste, não do aplicativo. Espera as animações finitas e rola sem animação.
                await page.evaluate("""() => Promise.all(document.getAnimations()
                  .filter(animation => animation.effect && animation.effect.getTiming().iterations !== Infinity)
                  .map(animation => animation.finished.catch(() => null)))""")
                await page.evaluate("document.querySelector('#sales-rows').scrollIntoView({block: 'start', behavior: 'instant'})")
                await page.evaluate("document.querySelector('#sales-rows').scrollTop = 400")
                before = await page.evaluate("document.querySelector('#sales-rows').scrollTop")
                assert before > 0, "lista sem rolagem suficiente para o teste"
                target = await page.evaluate("""() => {
                  const list = document.querySelector('#sales-rows');
                  const box = list.getBoundingClientRect();
                  const item = [...list.querySelectorAll('.sale-item')].find(node => {
                    const rect = node.getBoundingClientRect();
                    return rect.top >= Math.max(box.top, 0) && rect.bottom <= Math.min(box.bottom, window.innerHeight);
                  });
                  return item ? item.dataset.saleId : null;
                }""")
                await page.locator(f'#sales-rows [data-sale-id="{target}"]').click()
                after = await page.evaluate("document.querySelector('#sales-rows').scrollTop")
                assert after == before, (before, after)
                assert await page.locator(f'#sales-rows [data-sale-id="{target}"]').get_attribute("aria-selected") == "true"
                assert "MOTIVO / EVIDÊNCIA" in await page.locator("#sale-detail").inner_text()
                # Celular: sem rolagem horizontal e nomes completos (sem reticências).
                await page.set_viewport_size({"width": 390, "height": 844})
                overflow = await page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
                assert overflow <= 1, f"rolagem horizontal no celular: {overflow}px"
                white_space = await page.evaluate("getComputedStyle(document.querySelector('.sale-item-copy b')).whiteSpace")
                assert white_space == "normal", white_space
                await page.set_viewport_size({"width": 1280, "height": 800})
                assert "Cliente Teste" in await page.locator("#sales-rows").inner_text()
                assert "Troca de chip ignorada" not in await page.locator("#sales-rows").inner_text()
                await page.reload(wait_until="domcontentloaded")
                await page.wait_for_function(
                    "() => (document.querySelector('#import-status')?.textContent || '').includes('Auditoria local restaurada')",
                    timeout=15000,
                )
                assert (await page.locator("#category-all-count").inner_text()).strip() == "44"
                assert (await page.locator("#category-released-count").inner_text()).strip() == "2"
                # Auditoria reaberta do histórico nunca aparece como a atual.
                context_text = await page.locator("#audit-context").inner_text()
                assert context_text.startswith("Histórico: auditoria salva em"), context_text
                assert await page.locator("#audit-history option").first.inner_text() == "Auditoria aberta do histórico"
                await page.locator('button[data-view="overview"]').first.click()
                # Exportação só de erros: uma aba de vendas com as 40 vendas com erro (+ cabeçalho) e as instruções.
                async with page.expect_download() as errors_info:
                    await page.locator("#export-errors").click()
                errors_path = test_data / "errors.xlsx"
                await (await errors_info.value).save_as(errors_path)
                with zipfile.ZipFile(errors_path) as errors_report:
                    sheet_xml = errors_report.read("xl/worksheets/sheet1.xml").decode("utf-8")
                    assert sheet_xml.count("<row ") == 41, sheet_xml.count("<row ")
                    assert 'name="Instruções"' in errors_report.read("xl/workbook.xml").decode("utf-8")
                async with page.expect_download() as download_info:
                    await page.locator("#export-two-source").click()
                download = await download_info.value
                report_path = test_data / "report.xlsx"
                await download.save_as(report_path)
                with zipfile.ZipFile(report_path) as report:
                    workbook_xml = report.read("xl/workbook.xml").decode("utf-8")
                    assert workbook_xml.count("<sheet ") == 9, workbook_xml
                    assert 'name="Instruções"' in workbook_xml, "Guia de uso do relatório não foi incluído"
                    assert 'name="Ignorados"' in workbook_xml, "Aba de linhas ignoradas ausente"
                    summary_xml = report.read("xl/worksheets/sheet1.xml").decode("utf-8")
                    assert 'r="A1"' in summary_xml, "Resumo não começou com cabeçalhos"
                    assert "DOC CENTER" not in workbook_xml, "O relatório ainda inclui a fonte removida"
                    all_xml = "".join(report.read(name).decode("utf-8", errors="ignore") for name in report.namelist() if name.endswith(".xml"))
                    # A troca de chip isolada fica fora das vendas e dos totais: aparece só na aba Ignorados, sem nome do cliente.
                    assert "Troca de chip ignorada" not in all_xml, "Nome de linha ignorada vazou para o relatório"
                    texts_by_sheet = _sheet_texts(report)
                    assert any("troca_tit" in text for text in texts_by_sheet["Ignorados"]), "Troca de chip não listada em Ignorados"
                    leaked = [name for name, texts in texts_by_sheet.items() if name != "Ignorados" and any("troca_tit" in text for text in texts)]
                    assert not leaked, f"Troca de chip vazou para: {leaked}"
                    shared = report.read("xl/sharedStrings.xml").decode("utf-8") if "xl/sharedStrings.xml" in report.namelist() else all_xml
                    for text in ("Aprovadas", "Pendentes (não é reprovação)", "Linhas Datasys de origem", "Cliente Fidelizado", "Ação na planilha"):
                        assert text in shared, text
                    assert "168454" in all_xml and "C47A12" in all_xml, "Cores de situação ausentes"
                    assert "autoFilter" in all_xml, "Filtro automático ausente"
                # Exportação no app desktop: se a janela "Salvar como" do pywebview falhar, o relatório
                # sai pelo download do navegador e a mensagem aparece junto dos botões de exportar.
                await page.evaluate("""() => { window.pywebview = { api: { save_file: async () => { throw new Error('ponte indisponível'); } } }; }""")
                async with page.expect_download() as fallback_info:
                    await page.locator("#export-full").click()
                await (await fallback_info.value).save_as(test_data / "fallback.xlsx")
                export_status = await page.locator("#export-status").inner_text()
                assert "ponte indisponível" in export_status and "Download do relatório iniciado" in export_status, export_status
                assert await page.locator("#export-status").is_visible(), "mensagem da exportação não está visível"
                # Aviso de versão nova: não atualiza durante a consulta ao CBCF nem insiste depois de "Depois".
                version_text = await page.locator("#app-version").inner_text()
                assert (ROOT / "VERSION").read_text(encoding="utf-8").strip() in version_text, version_text
                assert not await page.locator("#update-notice").is_visible()
                await page.evaluate("""() => { window.installs = 0; window.pywebview = { api: {
                  update_ready: async () => '9.9.9', install_update: async () => { window.installs += 1; return true; } } }; }""")
                await page.locator("#update-notice").wait_for(state="visible", timeout=25000)
                assert "9.9.9" in await page.locator("#update-notice-text").inner_text()
                await page.locator("#update-now").click()
                assert await page.evaluate("window.installs") == 1
                await page.locator("#update-later").click()
                assert not await page.locator("#update-notice").is_visible()
                await page.evaluate("() => { delete window.pywebview; }")
                assert not page_errors, page_errors
                print("OK: 44 vendas importadas e restauradas do histórico; aparelho da base aprovado sem CBCF; ativação aprovada com CBCF SIMULADO "
                      "(fidelização no dia 1 de 15, lote com auditId/batchId); 2 pendentes com pacote não aprovado; 40 sem par concluídas como erro; "
                      "troca de titularidade só na aba Ignorados; seleção preserva rolagem; celular sem rolagem horizontal; "
                      "Resumo + 7 abas + Ignorados + Instruções com cores e filtros; exportação alternativa quando o Salvar como falha; zoom com Ctrl + roda do mouse.")
                await browser.close()
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    asyncio.run(run())
