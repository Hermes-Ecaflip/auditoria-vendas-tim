"""Robô do CBCF num navegador de verdade, contra telas simuladas com a mesma estrutura do site (dados fictícios).

Cobre a lista "Buscar Clientes" (cliente com mais de um cadastro), que os testes com o robô simulado não alcançam.
"""
from __future__ import annotations

import asyncio
import html
import os
import re
import sys
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "both-local"))
import agent  # noqa: E402

BASE = "https://cbcf.timbrasil.com.br/cbcf-online/"
LIVE = ("Benefício", "Taxa Habilitação TIM Live")
CONTROL = ("Benefício", "Multa TIM Controle")
DEVICE = ("Benefício", "Multa Desc Aparelho")
PLAN = ("Fidelização de Plano", "Fidelização de Plano")


def contract(kind: str, code: str, *fidelities: tuple, phone: str = "", status: str = "Ativo", plan: str = "TIM Black A 9 0") -> dict:
    return {"kind": kind, "code": code, "phone": phone, "status": status, "plan": plan, "fidelities": fidelities}


def cpf(n: int) -> str:
    return f"900000{n:03d}00"


def gsm(n: int) -> str:
    return f"6190000{n:04d}"


# cadastro (código do cliente) -> contratos
CLIENTS = {
    "1.100001": [contract("Pós-Pago", "70000001", phone="(61) 90000-9991")],
    "1.100002": [contract("Pós-Pago", "70000002", phone="(61) 90000-9992"), contract("Fiber", "70000003", (*LIVE, "09/12/2026"))],
    "1.200001": [contract("Fiber", "70000021", (*LIVE, "01/02/2025"), status="Cancelado"), contract("Fiber", "70000022", (*LIVE, "11/12/2026"))],
    "1.300001": [contract("Pós-Pago", "70000031", (*PLAN, "03/03/2025"), phone="(61) 90000-9993")],
    "1.300002": [contract("Pós-Pago", "70000032", (*PLAN, "10/12/2026"), phone="(61) 90000-0003")],
    "1.400001": [contract("Pós-Pago", "70000041", (*PLAN, "10/12/2026"), phone="(61) 90000-9994")],
    "1.600001": [contract("Fiber", "70000061", (*LIVE, "10/12/2026")), contract("Fiber", "70000062", (*LIVE, "11/12/2026"))],
    "1.700001": [contract("Fiber", "70000071", (*LIVE, "10/12/2026"))],
    "1.800001": [contract("Pós-Pago", "70000081", phone="(61) 90000-9998")],
    "1.800002": [contract("Pós-Pago", "70000082", (*PLAN, "12/12/2026"), phone="(61) 90000-0088")],
    "1.900001": [contract("Pós-Pago", "70000091", ("Terminada", *CONTROL, "10/12/2026"), phone="(61) 90000-0009", status="Desativado")],
    # Um cadastro só, com quatro linhas móveis e uma Fibra.
    "1.120001": [contract("Pós-Pago", "70000121", (*PLAN, "10/12/2026"), phone="(61) 90000-0121"),
                 contract("Fiber", "70000122", ("Benefício", "Taxa Habilitação TIM Live", "09/12/2026")),
                 contract("Pós-Pago", "70000123", (*PLAN, "11/12/2026"), phone="(61) 90000-0013"),
                 contract("Pós-Pago", "70000124", phone="(61) 90000-0124"), contract("Pós-Pago", "70000125", phone="(61) 90000-0125")],
    "1.140001": [contract("Pós-Pago", "70000141", (*PLAN, "10/12/2026"), phone="(61) 90000-0141"), contract("Pós-Pago", "70000142", phone="(61) 90000-0142")],
    "1.160001": [contract("Pós-Pago", "70000161", (*DEVICE, "10/12/2026"), phone="(61) 90000-0161"), contract("Fiber", "70000162", (*LIVE, "05/03/2026"), (*DEVICE, "12/12/2026"))],
    "1.170001": [contract("Fiber", "70000171", (*LIVE, "10/12/2026"))],
    "1.180001": [contract("Pós-Pago", "70000181", (*PLAN, "10/12/2026"), phone="(61) 90000-0018")],
    "1.190001": [contract("Pós-Pago", "70000191", phone="(61) 90000-0019", plan="TIM Black Dependente")],
    "1.200019": [contract("Pós-Pago", "70000201", (*PLAN, "10/12/2026"), phone="(61) 90000-0020", plan="TIM Black Família Vip")],
    # Mesma linha com contrato antigo encerrado e contrato novo; e cliente que só mostra o número portado.
    "1.210001": [contract("Pós-Pago", "70000211", (*PLAN, "03/03/2025"), phone="(61) 90000-0021", status="Desativado"),
                 contract("Pós-Pago", "70000212", (*PLAN, "11/12/2026"), phone="(61) 90000-0021"), contract("Pós-Pago", "70000213", phone="(61) 90000-0213")],
    "1.220001": [contract("Pós-Pago", "70000221", (*PLAN, "12/12/2026"), phone="(61) 90000-0922"), contract("Pós-Pago", "70000222", phone="(61) 90000-0222")],
    "1.230001": [contract("Pós-Pago", "70000231", phone="(61) 90000-0231"), contract("Pós-Pago", "70000232", phone="(61) 90000-0232")],
    # Dois contratos de Fibra e nenhum fidelizado na venda: o antigo encerrado e o ativo.
    "1.240001": [contract("Fiber", "70000241", (*LIVE, "01/02/2025"), status="Cancelado"), contract("Fiber", "70000242", (*LIVE, "05/03/2026"))],
    "1.100010": [contract("Pós-Pago", "70000101", phone="(61) 90000-0010")],
    "1.100011": [contract("Pós-Pago", "70000111", ("Terminada", *CONTROL, "10/12/2026"), phone="(61) 90000-0011")],
}
BY_CPF = {cpf(1): ["1.100001", "1.100002"], cpf(2): ["1.200001"], cpf(3): ["1.300001", "1.300002"], cpf(4): ["1.400001"],
          cpf(6): ["1.600001"], cpf(7): ["1.700001"], cpf(8): ["1.800001", "1.800002"], cpf(9): ["1.900001"], cpf(10): ["1.100010"], cpf(11): ["1.100011"], cpf(12): ["1.120001"], cpf(13): ["1.120001"], cpf(14): ["1.140001"],
          cpf(16): ["1.160001"], cpf(17): ["1.170001"], cpf(18): ["1.180001"], cpf(19): ["1.190001"], cpf(20): ["1.200019"], cpf(24): ["1.240001"], cpf(25): ["1.240001"]}
BY_GSM = {gsm(3): ["1.300001", "1.300002"], gsm(21): ["1.210001"], gsm(22): ["1.220001"], gsm(23): ["1.230001"]}


def page(name: str, body: str) -> str:
    fields = "".join(f"<input type=hidden id={field} name={field}>" for field in ("codCliente", "migrado", "contrato", "abaExibir"))
    return f"""<!doctype html><meta charset=utf-8><title>TIM Brasil - CBCF</title><div><a href="home.htm">Buscar</a> &gt;{name}</div>
      <form id=f method=post>{fields}</form><script>function submitForm(a){{var f=document.getElementById('f');f.action=a;f.submit()}}
      function set(i,v){{document.getElementById(i).value=v}}</script>{body}"""


def home() -> str:
    radios = "".join(f"<input type=radio name=tipo id=busca{n} value={n}>" for n in range(1, 6))
    return page("", f"""<form method=post action=clientes.htm>{radios}<table><tr><td>Código de Cliente</td></tr><tr><td><input name=cod></td></tr></table>
      <input id=txtCPFCNPJ name=cpf><input id=txtTelefone name=gsm><input type=submit id=btnBuscar name=Buscar value=Buscar></form>""")


def client_page(code: str) -> str:
    rows = "".join(f"""<tr onclick="set('codCliente','{code}');set('contrato','{index}');set('migrado','true');submitForm('contratosCliente.htm');">
      <td>{item['phone'] or '(00) 00000-0000'}</td><td>{'Fiber' if item['kind'] == 'Fiber' else item['code']}</td><td>{item['status']}</td></tr>"""
                   for index, item in enumerate(CLIENTS[code]))
    return page("Dados do Cliente", f"""<div>Dados do Cliente</div><table><tr><td>Código do Cliente</td><td>{code}</td></tr>
      <tr><td>Nome do Cliente</td><td>Cliente Ficticio</td></tr></table>
      <table><tr><th>Telefone</th><th>Código do Contrato</th><th>Status do Contrato</th></tr>{rows}</table>""")


def contract_page(code: str, index: int, tab: str) -> str:
    item, title = CLIENTS[code][index], "Dados do Cliente " + CLIENTS[code][index]["kind"]
    tabs = "".join(f"""<a href="javascript:set('codCliente','{code}');set('contrato','{index}');set('abaExibir','{key}');submitForm('contratosCliente.htm');">{label}</a> """
                   for key, label in (("ativas", "Fidelizações Correntes"), ("terminadas", "Fidelizações Terminadas")))
    ended = [row[1:] for row in item["fidelities"] if row[0] == "Terminada"]
    rows = ended if tab == "terminadas" else [row for row in item["fidelities"] if row[0] != "Terminada"]
    table = "<table><tr><th>Categoria</th><th>Motivo</th><th>Criação</th><th>Expiração</th><th>Valor</th></tr>" + "".join(
        f"<tr><td>{category}</td><td>{reason}</td><td>{start}</td><td>09/11/2027</td><td>R$ 440,00</td></tr>" for category, reason, start in rows) + "</table>"
    return page("Dados do Cliente > " + title, f"""<div>{html.escape(title)}</div><table><tr><td>Código do Cliente</td><td>{code}</td></tr>
      <tr><td>Telefone</td><td>{item['phone'] or '(00) 0000-0000'}</td></tr><tr><td>Código do Contrato</td><td>{item['code']}</td></tr>
      <tr><td>Status do Contrato</td><td>{item['status']}</td></tr><tr><td>Plano Tarifário</td><td>{item['plan']}</td></tr>
      <tr><td>Serviços</td><td>Lista de Serviços</td></tr></table>
      {tabs}{table}<button type=button>Criar Fidelização</button>""")


def search_page(codes: list[str]) -> str:
    if len(codes) == 1:
        return client_page(codes[0])
    rows = "".join(f"""<tr onclick="set('codCliente','{code}');set('migrado','true');submitForm('detalheCliente.htm');"><td>{code}</td><td>Cliente Ficticio</td><td>Sim</td></tr>"""
                   for code in codes)
    head = "<tr><th>Código do Cliente</th><th>Nome</th><th>Resp. Pagamento</th></tr>" if codes else ""
    return page("Buscar Clientes", f"<table>{head}{rows}</table>")


async def site(route) -> None:
    name = route.request.url.split("/")[-1].split("?")[0]
    data = {key: values[0] for key, values in parse_qs(route.request.post_data or "").items()}
    if name == "clientes.htm":
        found = BY_GSM.get(data.get("gsm", ""), []) if data.get("tipo") == "4" else BY_CPF.get(re.sub(r"\D", "", data.get("cpf", "")), [])
        body = search_page(found)
    elif name == "detalheCliente.htm":
        body = client_page(data["codCliente"])
    elif name == "contratosCliente.htm":
        body = contract_page(data["codCliente"], int(data["contrato"]), data.get("abaExibir", ""))
    else:
        body = home()
    await route.fulfill(content_type="text/html; charset=utf-8", body=body)


def sale(n: int, kind: str, day: str = "2026-12-10", **extra) -> dict:
    return {"saleId": f"v{n}", "gsm": gsm(n), "contract": f"79999{n:03d}", "saleKind": kind, "cpfCnpj": cpf(n), "transactionMatched": True,
            "greenConfirmed": True, "saleDate": day, **extra}


SALES = [
    sale(1, "fibra", packageDate="2026-12-04"),  # dois cadastros; Fibra no segundo; fidelização antes da baixa no Datasys
    sale(2, "fibra"),  # Fibra antiga cancelada e Fibra nova: vale a que tem a fidelização da venda
    sale(3, "plano"),  # a busca do GSM cai na lista de cadastros
    sale(4, "plano"),  # o cliente existe, mas com outra linha: conferir, não é "linha não localizada"
    sale(5, "plano"),  # não existe em nenhuma busca
    sale(6, "fibra"),  # duas Fibras com fidelização no prazo: não dá para saber qual
    sale(7, "fibra", gsm=""),  # sem GSM, cadastro único
    sale(8, "plano", portability=True, portedGsm=gsm(88)),  # número provisório; a linha está com o número portado
    sale(9, "plano"),  # só acha pelo CPF e a linha foi desativada: mostra isso, sem aprovar nem dar erro
    sale(10, "plano", "2026-11-10"),  # sem fidelização: o CBCF mostra a tabela só com o cabeçalho, nas duas abas
    sale(11, "plano"),  # fidelização já na aba Terminadas
    sale(12, "fibra", packageDate="2026-12-04"),  # cliente com várias linhas: vale a Fibra, não as linhas móveis
    sale(14, "fibra"),  # cliente só com linhas móveis: a Fibra não existe no CBCF
    sale(15, "fibra", gsm=""),  # nenhum cadastro pelo CPF
    sale(16, "aparelho", gsm="", fiberLine=True),  # aparelho vendido pela Fibra: vale o contrato da Fibra, não o do celular
    sale(17, "acessorio_tim", gsm="", fiberLine=True),  # só a fidelização da Fibra: produto sem fidelidade
    sale(18, "aparelho"),  # só a fidelização do plano: produto sem fidelidade
    sale(19, "aparelho", "2026-11-10"),  # lançado como Dependente e a linha é Dependente
    sale(20, "aparelho"),  # lançado como Dependente, mas a linha é titular do Família
    sale(21, "plano", contract=""),  # linha com contrato antigo encerrado: vale o ativo
    sale(22, "plano", contract="", portability=True, portedGsm=gsm(922)),  # a lista mostra o número portado
    sale(23, "plano", contract=""),  # nenhuma linha da lista é a da venda: conferir
    sale(24, "fibra", "2026-11-10"),  # todas as Fibras lidas e nenhuma fidelizada: erro
    sale(25, "fibra", "2099-12-10"),  # igual, com o prazo aberto
    sale(13, "plano"),  # mesmo cliente: vale a linha vendida, entre as quatro
]
EXPECTED = {"v1": ("fidelity_in_window", "2026-12-09"), "v2": ("fidelity_in_window", "2026-12-11"), "v3": ("fidelity_in_window", "2026-12-10"),
            "v4": ("contract_not_found_in_client_pages", None), "v5": ("line_not_found", None), "v6": ("person_records_unlinked", None),
            "v7": ("fidelity_in_window", "2026-12-10"), "v8": ("fidelity_in_window", "2026-12-12"),
            "v9": ("contract_cancelled", None), "v10": ("no_fidelity_rows", None), "v11": ("fidelity_in_window", "2026-12-10"),
            "v12": ("fidelity_in_window", "2026-12-09"), "v13": ("fidelity_in_window", "2026-12-11"),
            "v14": ("no_contract_found", None), "v15": ("line_not_found", None),
            "v16": ("fidelity_in_window", "2026-12-12"), "v17": ("fidelity_reason_incompatible", "2026-12-10"), "v18": ("fidelity_reason_incompatible", "2026-12-10"),
            "v19": ("no_fidelity_rows", None), "v20": ("fidelity_reason_incompatible", "2026-12-10"),
            "v21": ("fidelity_in_window", "2026-12-11"), "v22": ("fidelity_in_window", "2026-12-12"), "v23": ("sale_contract_missing", None),
            "v24": ("no_fidelity_in_window", None), "v25": ("fidelity_window_open", None)}


async def run() -> None:
    async def logged() -> bool:
        return True

    async with async_playwright() as playwright:
        # Proxy inexistente: nada sai para a rede, nem a pré-conexão do navegador. As páginas vêm só de site().
        browser = await playwright.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE") or None,
                                                   proxy={"server": "http://127.0.0.1:9"})
        # As esperas fixas do robô são encurtadas no teste.
        tab = await browser.new_page()
        wait = tab.wait_for_timeout
        tab.wait_for_timeout = lambda ms: wait(min(ms, 30))
        await tab.route("**/*", site)
        await tab.goto(BASE + "home.htm")
        with mock.patch.object(agent, "_page", tab), mock.patch.object(agent, "_ensure_user_login", logged), \
                mock.patch.object(agent, "_has_authenticated_session", logged), mock.patch.object(agent, "_person_search_cache", {}):
            response = await agent._batch_fidelities_impl({"gsms": [item["gsm"] for item in SALES if item["saleKind"] != "fibra" and not item.get("fiberLine")], "sales": SALES})
        await browser.close()
    checks = {check["saleId"]: check for check in response["saleChecks"]}
    found = {key: (check["status"], (check.get("evidence") or {}).get("fidelityStart")) for key, check in checks.items()}
    assert found == EXPECTED, "\n".join(f"{key}: {found.get(key)} esperado {EXPECTED[key]} · {checks.get(key, {}).get('label')}" for key in EXPECTED if found.get(key) != EXPECTED[key])
    assert checks["v2"]["evidence"]["associationMethod"] == "unique_fiber_fidelity_in_window", checks["v2"]
    plans = {sale_id: item.get("tariffPlan") for result in response["results"] for item in result.get("contracts", []) for sale_id in item["matchedSaleIds"]}
    assert (plans["v18"], plans["v19"], plans["v20"]) == ("TIM Black A 9 0", "TIM Black Dependente", "TIM Black Família Vip"), plans
    assert "2 contratos no cadastro; nenhum mostra o telefone da venda" in checks["v23"]["label"], checks["v23"]
    assert "Multa TIM Controle de 10/12/2026" in checks["v9"]["label"], checks["v9"]
    print("Robô do CBCF: lista de cadastros, Fibra, número portado e cliente sem a linha passaram.")


if __name__ == "__main__":
    asyncio.run(run())
