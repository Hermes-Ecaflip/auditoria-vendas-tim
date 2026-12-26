"""Smoke test do acompanhamento: duas auditorias seguidas, correção, comparação e agenda (dados fictícios, CBCF simulado)."""
from __future__ import annotations

import asyncio
import csv
import json
import os
import sys
import tempfile
import threading
import zipfile
from datetime import datetime
from http.server import ThreadingHTTPServer
from pathlib import Path

from playwright.async_api import async_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ui_import_smoke import ROOT, _sheet_texts, _write_xlsx  # noqa: E402

# nome, final do telefone, data da venda, tem pacote no Thalles
FIRST = [("Cliente Aprovado", 1, "09/12/2026", True), ("Cliente Esperando", 2, "09/12/2026", True), ("Cliente Corrigido", 3, "09/12/2026", False),
         ("Cliente Persistente", 4, "09/12/2026", False), ("Cliente Sumido", 5, "09/12/2026", False), ("Cliente Vencido", 6, "01/12/2026", True)]
SECOND = [("Cliente Aprovado", 1, "09/12/2026", True), ("Cliente Esperando", 2, "09/12/2026", True), ("Cliente Corrigido", 3, "09/12/2026", True),
          ("Cliente Persistente", 4, "09/12/2026", False), ("Cliente Novo", 7, "09/12/2026", False)]


def write_reports(folder: Path, sales: list[tuple]) -> tuple[str, str]:
    folder.mkdir()
    order = lambda n: f"PV-770{n}"
    _write_xlsx(folder / "datasys.xlsx", [
        ["GSM", "Nome Cliente", "Loja", "Vendedor", "Pedido", "Número Ordem Siebel", "Data Venda", "Plano", "Status", "Operação", "Grupo Estoque", "Serial", "Número do Contrato"],
    ] + [[f"6190000770{n}", name, "Loja Teste", "Ana Teste", order(n), order(n), day, "TIM Black", "Green", "Ativação", "", "", f"7000770{n}"] for name, n, day, _ in sales], "RelTotalAtivacoesExport")
    with (folder / "thalles.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["GSM", "Nome Cliente", "Loja", "Vendedor", "Protocolo", "Data Venda", "Plano", "Status", "Operação", "IMEI", "Número do Contrato", "Histórico de Alterações"])
        for name, n, day, has_package in sales:
            if has_package:
                writer.writerow([f"6190000770{n}", name, "Loja Teste", "Ana Teste", order(n), day, "TIM Black", "Green", "Ativação", "", f"7000770{n}",
                                 f"alterado por Analista Ficticio em {day} 10:05 Documento liberado"])
    return str(folder / "datasys.xlsx"), str(folder / "thalles.csv")


def write_fiber_reports(folder: Path) -> tuple[str, str]:
    """Um plano e uma Fibra, os dois com telefone: a Fibra só pode ser procurada pelo CPF."""
    folder.mkdir()
    rows = [("61900007711", "90000071100", "Cliente Movel", "PV-7711", "TIM Black", "Ativação"),
            ("61900007713", "90000071200", "Cliente Fibra", "PV-7712", "TIM Fibra 600M", "VENDA_FIBRA")]
    _write_xlsx(folder / "datasys.xlsx", [["GSM", "CPF", "Nome Cliente", "Loja", "Vendedor", "Pedido", "Número Ordem Siebel", "Data Venda", "Plano", "Status", "Operação"]] + [
        [gsm, document, name, "Loja Teste", "Ana Teste", order, order, "09/12/2026", plan, "Green", operation] for gsm, document, name, order, plan, operation in rows], "RelTotalAtivacoesExport")
    with (folder / "thalles.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["GSM", "CPF", "Nome Cliente", "Loja", "Vendedor", "Protocolo", "Data Venda", "Plano", "Status", "Operação", "Histórico de Alterações"])
        for gsm, document, name, order, plan, operation in rows:
            writer.writerow([gsm, document, name, "Loja Teste", "Ana Teste", order, "09/12/2026", plan, "Green", operation, "alterado por Analista Ficticio em 09/12/2026 10:05 Documento liberado"])
    return str(folder / "datasys.xlsx"), str(folder / "thalles.csv")


async def run() -> None:
    sys.path.insert(0, str(ROOT / "desktop"))
    from static_server import LocalUiHandler

    server = ThreadingHTTPServer(("127.0.0.1", 0), lambda *args, **kwargs: LocalUiHandler(*args, directory=str(ROOT), **kwargs))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    shots = os.environ.get("UI_SHOTS")
    with tempfile.TemporaryDirectory(prefix="telecel-ui-followup-") as directory:
        reports = [write_reports(Path(directory) / "um", FIRST), write_reports(Path(directory) / "dois", SECOND)]
        try:
            async with async_playwright() as playwright:
                browser = await playwright.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE") or None)
                page = await browser.new_page(viewport={"width": 1360, "height": 900}, reduced_motion="reduce")
                errors: list[str] = []
                sent: list[str] = []
                lookups: list[tuple] = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.on("dialog", lambda dialog: asyncio.ensure_future(dialog.accept()))

                async def cbcf(route):
                    url = route.request.url
                    if url.endswith("/api/cbcf/status"):
                        return await route.fulfill(json={"browser": "running", "authenticated": True})
                    if not url.endswith("/api/cbcf/batch-fidelities"):
                        return await route.fulfill(json={"ok": True, "results": [], "saleChecks": [], "summary": {}})
                    body = json.loads(route.request.post_data or "{}")
                    checks = []
                    lookups.append((body["gsms"], [sale["saleKind"] for sale in body["sales"]]))
                    for sale in body["sales"]:
                        sent.append(sale["gsm"][-1])
                        if sale["gsm"][-1] in "26":
                            checks.append({"saleId": sale["saleId"], "status": "fidelity_window_open", "label": "Nenhuma fidelização ainda"})
                        else:
                            checks.append({"saleId": sale["saleId"], "status": "fidelity_in_window", "label": "Fidelização simulada", "evidence": {
                                "windowStart": "2026-12-09", "windowEnd": "2026-12-23", "fidelityStart": "2026-12-10", "fidelityDay": 2, "fidelityReason": "Fidelização de plano (simulada)"}})
                    results = [{"item": i + 1, "sourceIndexes": [i + 1], "status": "completed", "contracts": []} for i, _ in enumerate(body["gsms"])]
                    return await route.fulfill(json={"ok": True, "results": results, "saleChecks": checks, "summary": {}, "auditId": body["auditId"], "batchId": body["batchId"]})

                await page.route("http://127.0.0.1:8765/**", cbcf)
                await page.route("https://fonts.*/**", lambda route: route.abort())
                text = lambda selector: page.locator(selector).inner_text()
                tag = lambda name: page.locator("#sales-rows .sale-item", has_text=name).locator(".sale-tags").evaluate("e => [...e.children].map(x => x.textContent).join('\\n')")

                async def audit(files, day):
                    await page.clock.set_fixed_time(datetime(2026, 12, day, 12, 0))
                    await page.locator("#datasys-file").set_input_files(files[0])
                    await page.locator("#thalles-file").set_input_files(files[1])
                    await page.locator("#analyze-files").click()
                    await page.wait_for_function("() => document.querySelector('#cbc-bot [data-both-avatar]').dataset.state === 'done' && !document.querySelector('#analyze-files').disabled", timeout=15000)

                await page.goto(f"http://127.0.0.1:{server.server_port}/index.html", wait_until="domcontentloaded")
                await audit(reports[0], 12)
                # A checagem periódica do CBCF não apaga o resultado escrito ao lado do Both.
                assert "PENDÊNCIA" in await text("#bot-status"), await text("#bot-status")
                async with page.expect_response(lambda response: response.url.endswith("/api/cbcf/status"), timeout=15000):
                    pass
                await page.wait_for_timeout(200)
                assert "PENDÊNCIA" in await text("#bot-status"), "a checagem do CBCF apagou o resultado: " + await text("#bot-status")
                assert sorted(sent) == ["1", "2", "6"], sent
                # Fibra com telefone vai ao CBCF só pelo CPF, em lote próprio; o plano continua pela linha.
                fiber_page, main_page = await browser.new_page(), page
                await fiber_page.route("http://127.0.0.1:8765/**", cbcf)
                await fiber_page.route("https://fonts.*/**", lambda route: route.abort())
                await fiber_page.goto(main_page.url, wait_until="domcontentloaded")
                lookups.clear()
                page = fiber_page
                await audit(write_fiber_reports(Path(directory) / "fibra"), 12)
                assert lookups == [(["61900007711"], ["plano"]), ([], ["fibra"])], lookups
                assert await text("#category-released-count") == "2", await text("#category-released-count")
                page = main_page
                await fiber_page.close()
                # Primeira auditoria: não há com o que comparar.
                await page.locator('.side-link[data-view="overview"]').click()
                assert await page.locator("#followup-panel").is_visible() and not await page.locator("#comparison-block").is_visible()
                assert await text("#followup-summary") == "3 A corrigir", await text("#followup-summary")
                # Marca uma venda como corrigida, com responsável e observação.
                await page.locator("[data-open-followup=a_corrigir]").click()
                assert await text("#sales-visible-count") == "3 vendas" and "Correção: A corrigir" in await text("#filter-chips")
                await page.locator("#sales-rows .sale-item", has_text="Cliente Persistente").click()
                await page.locator("[data-followup=corrigido]").click()
                await page.locator('[data-followup-field="owner"]').fill("Responsável Teste")
                await page.locator('[data-followup-field="note"]').press_sequentially("Refazer 12", delay=5)
                # Um redesenho no meio da digitação (ex.: chegou resultado do CBCF) não perde o texto nem o cursor.
                await page.evaluate("() => document.querySelector('#sales-rows .sale-item.selected').click()")
                await page.locator('[data-followup-field="note"]').press("End")
                await page.keyboard.type("34")
                assert await page.locator('[data-followup-field="note"]').input_value() == "Refazer 1234"
                assert await tag("Cliente Persistente") == "Corrigido"
                await page.wait_for_timeout(700)

                # Segunda auditoria: compara, reaproveita a aprovação e leva a marcação adiante.
                sent.clear()
                await audit(reports[1], 21)
                # A auditoria anterior terminou (duas vendas só esperam os 15 dias): aparece concluída no histórico.
                assert "concluída · " in await text("#audit-history option:nth-child(2)"), await text("#audit-history")
                assert sorted(sent) == ["2", "3"], f"a venda já aprovada foi consultada de novo: {sent}"
                assert "1 já aprovada em auditoria anterior, sem nova consulta" in await text("#progress-processed"), await text("#progress-processed")
                await page.locator('.side-link[data-view="overview"]').click()
                summary = await text("#comparison-summary")
                assert all(item in summary for item in ("1 Corrigida", "1 Continua com erro", "1 Erro novo")), summary
                assert "1 erro da auditoria anterior não aparece mais" in await text("#comparison-note")
                assert "1 Marcado corrigido, mas o erro continua" in await text("#followup-summary")
                if shots:
                    await page.screenshot(path=shots + "/geral.png", full_page=True, animations="disabled")
                await page.locator("[data-open-change=nova]").click()
                assert await text("#sales-visible-count") == "1 venda" and await tag("Cliente Novo") == "Erro novo"
                await page.locator("#clear-filters").click()
                assert await tag("Cliente Corrigido") == "Corrigida" and await tag("Cliente Persistente") == "Correção não confirmada"
                await page.locator("#sales-rows .sale-item", has_text="Cliente Persistente").click()
                assert "mas o erro continua nesta auditoria" in await text("#sale-detail") and "desde a auditoria de 12/12/2026" in await text("#sale-detail")
                assert await page.locator('[data-followup-field="note"]').input_value() == "Refazer 1234"
                if shots:
                    await page.screenshot(path=shots + "/lista.png", full_page=True, animations="disabled")
                await page.locator("#sales-rows .sale-item", has_text="Cliente Aprovado").click()
                assert "sem nova consulta" in await text("#sale-detail")
                # Marca a lista de uma vez: só as vendas com erro.
                await page.locator("#bulk-followup").select_option("cobrado")
                assert await tag("Cliente Novo") == "Cobrado\nErro novo" and await tag("Cliente Esperando") == ""

                # Agenda: a venda perto do prazo desta auditoria e a vencida que só está na anterior.
                assert await text("#sidebar-agenda-count") == "2"
                await page.locator('.side-link[data-view="agenda"]').click()
                agenda = await text("#agenda-list")
                assert agenda.index("Cliente Vencido") < agenda.index("Cliente Esperando"), agenda
                assert "15/12/2026" in agenda and "terminou há 6 dias" in agenda and "faltam 2 dias" in agenda and "auditoria de 12/12/2026" in agenda, agenda
                assert await page.locator("#agenda-query").is_visible()
                if shots:
                    await page.screenshot(path=shots + "/agenda.png", full_page=True, animations="disabled")
                    await page.locator("#theme-toggle").click()
                    await page.screenshot(path=shots + "/agenda-escuro.png", full_page=True, animations="disabled")
                    await page.locator('.side-link[data-view="conferencia"]').click()
                    await page.screenshot(path=shots + "/lista-escuro.png", full_page=True, animations="disabled")
                    await page.locator('.side-link[data-view="overview"]').click()
                    await page.screenshot(path=shots + "/geral-escuro.png", full_page=True, animations="disabled")
                    await page.locator("#theme-toggle").click()
                    await page.set_viewport_size({"width": 390, "height": 844})
                    await page.locator('.mobile-view-nav [data-view="conferencia"]').click()
                    await page.screenshot(path=shots + "/lista-celular.png", full_page=True, animations="disabled")
                    await page.locator('.mobile-view-nav [data-view="agenda"]').click()
                    await page.screenshot(path=shots + "/agenda-celular.png", full_page=True, animations="disabled")
                await page.set_viewport_size({"width": 390, "height": 844})
                assert await page.evaluate("() => document.documentElement.scrollWidth - innerWidth") <= 1
                await page.set_viewport_size({"width": 1360, "height": 900})
                if shots:
                    await page.locator('.side-link[data-view="agenda"]').click()
                # Ranking, cobrança e PDF: a tela inteira, da lista ao texto copiado.
                await page.locator('.side-link[data-view="ranking"]').click()
                line = await text(".rank-line")
                assert "Loja Teste" in line and "2 erros" in line and "40% de 5 vendas" in line and "Documentação não enviada (2)" in line, line
                await page.locator('[data-ranking-field="person"]').click()
                assert (await text(".rank-line")).startswith("Ana Teste"), await text(".rank-line")
                await page.locator("#ranking-scope").select_option("2026-12")
                assert "40% de" not in await text(".rank-line") and "Soma de 2 auditorias" in await text("#ranking-note") and not await page.locator("[data-rank-charge]").count()
                assert "3 erros" in await text(".rank-line") and "42% de 7 vendas" in await text(".rank-line"), await text(".rank-line")
                await page.locator("#ranking-scope").select_option("")
                if shots:
                    await page.screenshot(path=shots + "/ranking.png", full_page=True, animations="disabled")
                await page.evaluate("() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } }, configurable: true }); }")
                await page.locator("[data-rank-charge]").click()
                message = await page.locator("#charge-text").input_value()
                assert "Vendedor: Ana Teste" in message and "Cliente N." in message and "pedido PV-7707" in message, message
                assert "Cliente Novo" not in message and "61900007707" not in message and "70007707" not in message, message
                assert not await page.locator("#charge-mark").is_visible(), "todas já estavam marcadas como cobradas"
                if shots:
                    await page.screenshot(path=shots + "/cobranca.png", animations="disabled")
                await page.locator("#charge-text").press("1")  # digitar no texto não aciona os atalhos da tela
                assert await page.locator("#charge").is_visible() and await page.locator('[data-view-panel="ranking"]').is_visible()
                await page.locator("#charge-copy").click()
                await page.wait_for_function("() => window.copied")
                assert "WhatsApp" in await text("#toast") and not await page.locator("#charge").is_visible()
                async with page.expect_download() as info:
                    await page.locator("#ranking-pdf").click()
                pdf = await info.value
                content = Path(await pdf.path()).read_bytes()
                assert pdf.suggested_filename == "resumo-auditoria-2026-12-21.pdf" and content.startswith(b"%PDF-1.4"), pdf.suggested_filename
                assert b"Ana Teste" in content and b"Cliente" not in content and b"6190000770" not in content
                # Pela ponte do aplicativo Windows, o mesmo PDF vai para a janela "Salvar como".
                await page.evaluate("() => { window.pywebview = { api: { save_file: async (name, data) => { window.sent = [name, atob(data).slice(0, 8)]; return { saved: true, path: name }; } } }; }")
                await page.locator("#ranking-pdf").click()
                await page.wait_for_function("() => window.sent")
                assert await page.evaluate("() => window.sent") == ["resumo-auditoria-2026-12-21.pdf", "%PDF-1.4"]
                await page.evaluate("() => { delete window.pywebview; }")
                await page.locator("[data-rank-open]").click()
                assert await text("#sales-visible-count") == "2 vendas" and "Vendedor: Ana Teste" in await text("#filter-chips")
                # "Copiar e marcar": desfaz uma marcação e cobra de novo pela loja.
                await page.locator("#sales-rows .sale-item", has_text="Cliente Novo").click()
                await page.locator("[data-followup=a_corrigir]").click()
                await page.locator('.side-link[data-view="ranking"]').click()
                await page.locator('[data-ranking-field="store"]').click()
                await page.locator("[data-rank-charge]").click()
                assert await text("#charge-mark") == "Copiar e marcar 1 como cobrada", await text("#charge-mark")
                await page.locator("#charge-mark").click()
                await page.wait_for_function("() => window.copied.includes('Loja: Loja Teste')")
                await page.locator('.side-link[data-view="conferencia"]').click()
                assert "Cobrado" in await tag("Cliente Novo")
                if shots:
                    await page.locator('.side-link[data-view="ranking"]').click()
                    await page.locator("#theme-toggle").click()
                    await page.screenshot(path=shots + "/ranking-escuro.png", full_page=True, animations="disabled")
                    await page.locator("[data-rank-charge]").click()
                    await page.screenshot(path=shots + "/cobranca-escuro.png", animations="disabled")
                    await page.locator("#charge-close").click()
                    await page.locator("#theme-toggle").click()
                await page.set_viewport_size({"width": 390, "height": 844})
                await page.locator('.mobile-view-nav [data-view="ranking"]').click()
                assert await page.evaluate("() => document.documentElement.scrollWidth - innerWidth") <= 1
                if shots:
                    await page.screenshot(path=shots + "/ranking-celular.png", full_page=True, animations="disabled")
                await page.set_viewport_size({"width": 1360, "height": 900})
                # Troca de tema animada: abre em círculo, termina limpa e aceita clique repetido no meio.
                await page.emulate_media(reduced_motion="no-preference")
                theme = lambda: page.evaluate("() => document.documentElement.dataset.theme")
                settled = "() => !document.documentElement.classList.contains('theme-switching')"
                assert await theme() == "light"
                await page.evaluate("() => document.querySelector('#theme-toggle').click()")
                await page.wait_for_function("() => document.getAnimations().some(item => item.effect.pseudoElement === '::view-transition-new(root)')", timeout=5000)
                await page.wait_for_function(settled)
                assert await theme() == "dark" and await text(".theme-toggle-label") == "Claro"
                await page.evaluate("() => { const button = document.querySelector('#theme-toggle'); button.click(); button.click(); button.click(); }")
                await page.wait_for_function(settled)
                assert await theme() == "light" and await page.evaluate("() => localStorage.getItem('telecel-theme')") == "light"
                await page.emulate_media(reduced_motion="reduce")
                # O Excel leva as marcações.
                await page.locator('.side-link[data-view="overview"]').click()
                async with page.expect_download() as info:
                    await page.locator("#export-full").click()
                with zipfile.ZipFile(await (await info.value).path()) as workbook:
                    cells = "\n".join(_sheet_texts(workbook)["Auditoria completa"])
                for value in ("Responsável Teste", "Refazer 1234", "Cobrado", "Continua com erro", "Situação da correção"):
                    assert value in cells, value
                # Clicar na agenda abre a venda, mesmo em outra auditoria.
                await page.locator('.side-link[data-view="agenda"]').click()
                await page.locator(".agenda-item", has_text="Cliente Vencido").click()
                await page.wait_for_function("() => document.querySelector('#sale-detail h5')?.textContent === 'Cliente Vencido'")
                assert (await text("#audit-context")).startswith("Histórico")
                # Digitar e clicar em seguida: nem o texto nem a situação se perdem ao fechar o app logo depois.
                await page.locator('[data-followup-field="note"]').fill("Aguardar CBCF")
                await page.locator("[data-followup=corrigido]").click()
                await page.wait_for_timeout(700)
                stored = await page.evaluate("async () => (await window.TelecelAuditStore.listFollowups()).filter(item => item.note === 'Aguardar CBCF').map(item => item.status)")
                assert stored == ["corrigido"], stored
                await page.locator('[data-followup-field="note"]').fill("Texto final")
                await page.locator('[data-followup-field="note"]').blur()
                # Reabrir o app: as marcações continuam.
                await page.reload(wait_until="domcontentloaded")
                await page.wait_for_function("() => document.querySelector('#followup-summary')?.textContent.includes('Cobrado')", timeout=15000)
                stored = await page.evaluate("async () => (await window.TelecelAuditStore.listFollowups()).map(item => item.note)")
                assert "Texto final" in stored, stored
                assert not errors, errors
                print("OK: comparação entre duas auditorias, correção com responsável e observação, marcação em lista, aprovação do CBCF reaproveitada, agenda, ranking, cobrança, PDF e Excel.")
                await browser.close()
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    asyncio.run(run())
