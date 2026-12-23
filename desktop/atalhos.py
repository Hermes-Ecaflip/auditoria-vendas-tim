# Interno: atalhos, copiar e arrastar na janela real (WebView2), sem dados.
import base64, ctypes, io, os, subprocess, sys, threading, time
from ctypes import wintypes
from http.server import ThreadingHTTPServer
from pathlib import Path
sys.path.insert(0, "desktop")
import faulthandler; faulthandler.dump_traceback_later(75, exit=True)
import logging; logging.basicConfig(level=logging.DEBUG)
import webview
from static_server import LocalUiHandler
u = ctypes.windll.user32
srv = ThreadingHTTPServer(("127.0.0.1", 0), lambda *a, **k: LocalUiHandler(*a, directory=str(Path(".").resolve()), **k))
threading.Thread(target=srv.serve_forever, daemon=True).start()
w = webview.create_window("Auditoria de Vendas TIM", f"http://127.0.0.1:{srv.server_port}/index.html", width=1300, height=800)
ruim = []
def ok(nome, valor): print("REAL", nome, valor, flush=True); valor or ruim.append(nome)
def tecla(*vks):
    for v in vks: u.keybd_event(v, 0, 0, 0); time.sleep(.05)
    for v in reversed(vks): u.keybd_event(v, 0, 2, 0); time.sleep(.05)
    time.sleep(.7)
def clique():
    r = wintypes.RECT(); u.GetWindowRect(h, ctypes.byref(r)); u.SetCursorPos((r.left + r.right) // 2, (r.top + r.bottom) // 2); time.sleep(.3)
    u.mouse_event(2, 0, 0, 0, 0); u.mouse_event(4, 0, 0, 0, 0); time.sleep(1)
def foto(nome):
    from PIL import ImageGrab
    b = io.BytesIO(); ImageGrab.grab().convert("RGB").save(b, "JPEG", quality=70); t = base64.b64encode(b.getvalue()).decode()
    for i in range(0, len(t), 4000): print("IMG", nome, t[i:i + 4000])
h = 0
def teste():
    global h
    try:
        t=time.time(); print("REAL carregou", w.events.loaded.wait(90), round(time.time()-t), flush=True); time.sleep(3); js = w.evaluate_js; h = u.FindWindowW(None, "Auditoria de Vendas TIM")
        u.keybd_event(0x12, 0, 0, 0); u.SetForegroundWindow(h); u.keybd_event(0x12, 0, 2, 0); time.sleep(1)
        js("""document.querySelector('#sale-detail').innerHTML='<button data-copy="61900001234" data-copy-label="GSM" style="position:fixed;inset:0;z-index:9999">x</button>';window.scrollTo(0,0);
              document.querySelector('[data-view="conferencia"]').click(); window.k=[]; document.addEventListener('keydown',e=>k.push((e.ctrlKey?'C-':'')+e.key),true)""")
        clique(); ok("clique copia: " + str(js("document.querySelector('#toast').textContent")), subprocess.run(["powershell", "-NoProfile", "-Command", "Get-Clipboard"], capture_output=True, text=True).stdout.strip() == "61900001234")
        js("document.querySelector('#sale-detail').innerHTML=''")
        tecla(0x70); ok("F1 abre", js("document.querySelector('#shortcuts').open")); foto("f1")
        tecla(0x70); ok("F1 fecha", not js("document.querySelector('#shortcuts').open"))
        tecla(0x11, 0x46); ok("Ctrl+F", js("document.activeElement.id") == "sales-search")
        tecla(0x11, 0x45); ok("Ctrl+E: " + str(js("document.querySelector('#toast').textContent")), "exportar" in js("document.querySelector('#toast').textContent"))
        js("document.activeElement.blur()"); tecla(0x34); tecla(0x28)
        print("REAL teclas vistas", js("JSON.stringify(k)"))
        try: ok("aceita arrastar arquivos", bool(w.native.webview.AllowExternalDrop))
        except Exception as e: print("REAL arrastar: não deu para ler", type(e).__name__, str(e)[:100])
        foto("fim")
    except Exception as e: ruim.append(repr(e)); print("REAL falha", repr(e)[:300], flush=True)
    finally: print("REAL ruim:", ruim, flush=True); os._exit(1 if ruim else 0)
webview.start(teste, gui="edgechromium", debug=False, private_mode=False, storage_path=str(Path("perfil").resolve()))
