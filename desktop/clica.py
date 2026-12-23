import sys, time
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    for _ in range(30):
        try:
            b = p.chromium.connect_over_cdp("http://127.0.0.1:9222"); break
        except Exception: time.sleep(2)
    else: sys.exit("REAL sem CDP")
    page = [x for c in b.contexts for x in c.pages if "index.html" in x.url][0]
    page.wait_for_selector("#update-notice:not([hidden])", timeout=240000)
    print("REAL aviso:", page.inner_text("#update-notice-text"), "| rodape:", page.inner_text("#app-version"), flush=True)
    page.click("#update-now")
    print("REAL clicou em Atualizar agora", flush=True)
    time.sleep(1)
