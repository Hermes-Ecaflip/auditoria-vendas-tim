import subprocess, sys, tempfile, time
from pathlib import Path
sys.path.insert(0, "desktop"); import updater
d = Path(tempfile.mkdtemp()) / "Com Espaço"; page = Path("desktop/atualizando.html").resolve()
def ate(f, s=20):
    t = time.time()
    while time.time() - t < s:
        if f(): return True
        time.sleep(.2)
    return False
updater.show_splash(page, d); w = updater.SplashWatch(d); a = ate(w.visible)
real, updater.close_screens = updater.close_screens, lambda _: None
updater.show_splash(page, d); trocou = ate(lambda: updater._splash.poll() is not None); time.sleep(2); w = updater.SplashWatch(d); fechou = w.closed()
updater.close_screens = real; real(d); time.sleep(1); fim = w.closed()
resto = subprocess.run(["pwsh", "-NoProfile", "-Command", "@(Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | ? { $_.CommandLine -like '*Com Espa*tela-*' }).Count"], capture_output=True, text=True).stdout.strip()
print("REAL tela: apareceu", a, "| Edge entregou a janela a outro processo", trocou, "| achou que fechou", fechou, "| depois de fechar", fim, "| processos que sobraram", resto, flush=True)
sys.exit(0 if a and trocou and not fechou and fim and resto == "0" else 1)
