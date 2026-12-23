import base64, ctypes, io, subprocess, sys, time
from playwright.sync_api import sync_playwright
u = ctypes.windll.user32; u.GetTopWindow.restype = ctypes.c_void_p; u.FindWindowExW.restype = ctypes.c_void_p; u.GetForegroundWindow.restype = ctypes.c_void_p
def titulo():
    b = ctypes.create_unicode_buffer(200); u.GetWindowTextW(ctypes.c_void_p(u.GetForegroundWindow()), b, 200); return b.value.encode("ascii", "replace").decode()
def tela(nome):
    subprocess.run(["pwsh", "-NoProfile", "-Command", f"""
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$a=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object System.Drawing.Bitmap $a.Width,$a.Height
[System.Drawing.Graphics]::FromImage($b).CopyFromScreen($a.Location,[System.Drawing.Point]::Empty,$a.Size)
$m=New-Object System.IO.MemoryStream; $b.Save($m,[System.Drawing.Imaging.ImageFormat]::Jpeg); $t=[Convert]::ToBase64String($m.ToArray())
for($i=0;$i -lt $t.Length;$i+=4000){{ Write-Host ('IMG {nome} '+$t.Substring($i,[Math]::Min(4000,$t.Length-$i))) }}"""])
def aviso():
    # janela escondida do aviso (classe TelecelBothAviso<thread>)
    achadas = []
    @ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    def v(h, _):
        b = ctypes.create_unicode_buffer(100); u.GetClassNameW(ctypes.c_void_p(h), b, 100)
        if b.value.startswith("TelecelBothAviso"): achadas.append(h)
        return True
    u.EnumWindows(v, None); return achadas
with sync_playwright() as p:
    for _ in range(30):
        try: b = p.chromium.connect_over_cdp("http://127.0.0.1:9222"); break
        except Exception: time.sleep(2)
    page = [x for c in b.contexts for x in c.pages if "index.html" in x.url][0]
    page.wait_for_function("() => typeof window.pywebview?.api?.notify === 'function'")
    chama = lambda: page.evaluate("() => window.pywebview.api.notify('Auditoria concluída', '128 venda(s) conferida(s): 4 com erro e 7 pendente(s).')")
    print("REAL frente:", titulo()); print("REAL com o app na frente, avisou:", chama(), flush=True)
    subprocess.Popen(["notepad.exe"]); time.sleep(5)
    print("REAL frente agora:", titulo()); r = chama(); print("REAL em segundo plano, avisou:", r, flush=True)
    time.sleep(2); tela("aviso"); print("REAL janelas do aviso:", len(aviso()), flush=True)
    k = lambda *t: ([u.keybd_event(x, 0, 0, 0) for x in t], [u.keybd_event(x, 0, 2, 0) for x in reversed(t)])
    k(0x5B, 0x4E); time.sleep(4); u.SetCursorPos(983, 389); u.mouse_event(2, 0, 0, 0, 0); u.mouse_event(4, 0, 0, 0, 0); time.sleep(2); tela("central"); k(0x1B); time.sleep(1)
    subprocess.Popen(["notepad.exe"]); time.sleep(3)
    r2 = chama(); time.sleep(1.5); tela("aviso2"); time.sleep(1); n = len(aviso()); print("REAL segundo aviso:", r2, "janelas:", n, flush=True)
    u.PostMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_ssize_t]
    u.PostMessageW(aviso()[0], 0x8001, 1, 0x405); time.sleep(3)
    print("REAL depois do clique, frente:", titulo(), "| janelas do aviso:", len(aviso()), flush=True); tela("clique")
    ordem = []
    @ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    def z(h, _):
        b = ctypes.create_unicode_buffer(100); u.GetWindowTextW(ctypes.c_void_p(h), b, 100)
        if u.IsWindowVisible(ctypes.c_void_p(h)) and ("Notepad" in b.value or "Auditoria de Vendas" in b.value): ordem.append("app" if "Auditoria" in b.value else "notepad")
        return True
    u.EnumWindows(z, None); print("REAL ordem das janelas:", ordem, flush=True)
    presas = []
    @ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    def t(h, _):
        b = ctypes.create_unicode_buffer(100); u.GetWindowTextW(ctypes.c_void_p(h), b, 100)
        if "Auditoria de Vendas" in b.value and u.IsWindowVisible(ctypes.c_void_p(h)): presas.append((bool(u.GetWindowLongW(ctypes.c_void_p(h), -20) & 8), bool(u.IsHungAppWindow(ctypes.c_void_p(h)))))
        return True
    u.EnumWindows(t, None); print("REAL (presa no topo, travada):", presas, flush=True)
    ok = presas == [(False, False)] and ordem[0] == "app" and r is True and r2 is True and n == 1 and len(aviso()) == 0
    sys.exit(0 if ok else 1)
