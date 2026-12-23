"""Atualização automática do aplicativo Windows pelas Releases públicas do GitHub.

1. Toda abertura mostra a tela do Both "Verificando atualizações". Se houver versão nova, a mesma tela mostra o
   download, confere o SHA-256 e instala em silêncio; o instalador reabre o app. Se não houver, a tela fica até a janela
   do app aparecer. Fechar a tela (ou internet lenta) abre o app na versão atual, e o download continua em segundo
   plano, de onde parou.
2. Com o app aberto, procura de novo a cada 30 minutos, baixa em segundo plano e avisa na interface. A instalação só
   acontece se o usuário tocar em "Atualizar agora" ou na próxima abertura.

Nenhum dado de auditoria, cliente ou usuário é enviado: são só downloads HTTPS do repositório do projeto.
Qualquer falha (sem internet, disco cheio, arquivo corrompido) mantém a versão instalada e o app abre normalmente.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

REPOSITORY = "Hermes-Ecaflip/auditoria-vendas-tim"
LATEST_PAGE = f"https://github.com/{REPOSITORY}/releases/latest"
LATEST_URL = f"https://api.github.com/repos/{REPOSITORY}/releases/latest"
DOWNLOAD_PREFIX = f"https://github.com/{REPOSITORY}/releases/download/"
INSTALLER_NAME = "TelecelBothSetup.exe"
STATE_NAME = "estado.json"
SPLASH_NAME = "atualizando.html"
PROGRESS_NAME = "progresso.js"
MAX_ATTEMPTS = 2  # instalação que falha duas vezes não é repetida: o app abre na versão atual
MAX_INSTALLER_BYTES = 2 * 1024 ** 3
FIRST_CHECK_SECONDS = 20
CHECK_INTERVAL_SECONDS = 30 * 60
OPEN_CHECK_TIMEOUT = 6  # sem resposta do GitHub nesse tempo, o app abre sem esperar
SPEED_SAMPLE_SECONDS = 20
MAX_WAIT_SECONDS = 6 * 60  # download que levaria mais que isso não segura a abertura do app
CHUNK = 256 * 1024

logger = logging.getLogger("telecel-both")


def parse_version(value: Any) -> tuple[int, int, int] | None:
    match = re.fullmatch(r"v?(\d{1,5})\.(\d{1,5})\.(\d{1,5})", str(value or "").strip())
    return (int(match[1]), int(match[2]), int(match[3])) if match else None


def is_newer(candidate: Any, current: Any) -> bool:
    """Só versão maior e bem formada atualiza; nunca volta para uma versão anterior."""
    new, old = parse_version(candidate), parse_version(current)
    return bool(new and old and new > old)


class _HttpsOnly(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urlsplit(newurl).scheme != "https":
            raise ValueError("Redirecionamento sem HTTPS recusado.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _open(url: str, headers: dict[str, str] | None = None, timeout: int = 30):
    if urlsplit(url).scheme != "https":
        raise ValueError("Endereço sem HTTPS recusado.")
    request = Request(url, headers={"User-Agent": "TelecelBoth-Updater", **(headers or {})})
    return build_opener(_HttpsOnly()).open(request, timeout=timeout)


def updates_dir(data_dir: Path) -> Path:
    return Path(data_dir) / "updates"


def read_state(data_dir: Path) -> dict[str, Any]:
    try:
        state = json.loads((updates_dir(data_dir) / STATE_NAME).read_text(encoding="utf-8"))
        return state if isinstance(state, dict) else {}
    except (OSError, ValueError):
        return {}


def write_state(data_dir: Path, state: dict[str, Any]) -> None:
    folder = updates_dir(data_dir)
    folder.mkdir(parents=True, exist_ok=True)
    temporary = folder / (STATE_NAME + ".tmp")
    temporary.write_text(json.dumps(state), encoding="utf-8")
    os.replace(temporary, folder / STATE_NAME)


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        while block := stream.read(CHUNK):
            digest.update(block)
    return digest.hexdigest()


def installer_path(data_dir: Path, version: str) -> Path:
    return updates_dir(data_dir) / f"TelecelBothSetup-{version}.exe"


def remove_installers(data_dir: Path, keep: str = "") -> None:
    """Apaga só os instaladores baixados por este módulo (completos ou parciais)."""
    for path in updates_dir(data_dir).glob("TelecelBothSetup-*.exe*"):
        if not keep or not path.name.startswith(f"TelecelBothSetup-{keep}.exe"):
            try:
                path.unlink()
            except OSError:
                pass


def select_release(release: dict[str, Any], current: str) -> dict[str, Any] | None:
    """Instalador da Release, se for mais nova, publicada e com SHA-256 informado pelo GitHub."""
    if not isinstance(release, dict) or release.get("draft") or release.get("prerelease"):
        return None
    parsed = parse_version(release.get("tag_name"))
    if not parsed or not is_newer(release.get("tag_name"), current):
        return None
    for asset in release.get("assets") or []:
        if asset.get("name") != INSTALLER_NAME or asset.get("state") != "uploaded":
            continue
        digest = re.fullmatch(r"sha256:([0-9a-f]{64})", str(asset.get("digest") or "").lower())
        url, size = str(asset.get("browser_download_url") or ""), asset.get("size")
        if digest and url.startswith(DOWNLOAD_PREFIX) and isinstance(size, int) and 0 < size <= MAX_INSTALLER_BYTES:
            return {"version": ".".join(map(str, parsed)), "url": url, "size": size, "sha256": digest[1]}
    return None


def latest_release(current: str, data_dir: Path, opener=_open, timeout: int = 30) -> dict[str, Any] | None:
    """Versão mais nova para instalar, ou None. A página /releases/latest só redireciona para a versão e não tem limite
    de consultas; a API do GitHub (60 por hora para a internet inteira da loja) só é usada quando há versão nova."""
    with opener(LATEST_PAGE, timeout=timeout) as response:
        tag = urlsplit(response.geturl()).path.rsplit("/", 1)[-1]
    if not is_newer(tag, current):
        return None
    state = read_state(data_dir)
    if parse_version(state.get("version")) == parse_version(tag) and (
            installation_failed(data_dir, state["version"]) or installer_path(data_dir, state["version"]).is_file()):
        return {"version": state["version"], "sha256": state.get("sha256")}
    with opener(LATEST_URL, {"Accept": "application/vnd.github+json"}, timeout) as response:
        return select_release(json.loads(response.read(4 * 1024 * 1024)), current)


class UpdatePostponed(Exception):
    """O app deve abrir agora, na versão atual; o download continua depois, de onde parou."""


# Só um download por vez: ao abrir e em segundo plano usam o mesmo arquivo parcial.
_download_lock = threading.Lock()


def download(info: dict[str, Any], data_dir: Path, opener=_open, progress=None) -> Path:
    with _download_lock:
        return _download(info, data_dir, opener, progress)


def _download(info: dict[str, Any], data_dir: Path, opener, progress) -> Path:
    """Baixa o instalador, continuando de onde parou, e só o entrega com tamanho e SHA-256 corretos."""
    target = installer_path(data_dir, info["version"])
    partial = target.with_name(target.name + ".part")
    target.parent.mkdir(parents=True, exist_ok=True)
    done = partial.stat().st_size if partial.exists() else 0
    if done > info["size"]:
        partial.unlink()
        done = 0
    if done < info["size"]:
        # Espaço para o resto do download e para a instalação descompactada.
        if shutil.disk_usage(target.parent).free < (info["size"] - done) + 3 * info["size"]:
            raise OSError("Espaço em disco insuficiente para a atualização.")
        with opener(info["url"], {"Range": f"bytes={done}-"} if done else {}) as response:
            resumed = done > 0 and getattr(response, "status", 200) == 206
            written = done if resumed else 0
            with open(partial, "ab" if resumed else "wb") as stream:
                while block := response.read(CHUNK):
                    written += len(block)
                    if written > info["size"]:
                        raise ValueError("Download maior que o informado.")
                    stream.write(block)
                    time.sleep(0.03)  # só neste ramo de teste
                    if progress:
                        progress(written, info["size"])
    if partial.stat().st_size != info["size"]:
        raise OSError("Download incompleto; continua na próxima vez.")
    if file_sha256(partial) != info["sha256"]:
        partial.unlink()
        raise ValueError("SHA-256 do instalador não confere.")
    os.replace(partial, target)
    return target


def installation_failed(data_dir: Path, version: str) -> bool:
    state = read_state(data_dir)
    return state.get("version") == version and int(state.get("attempts") or 0) >= MAX_ATTEMPTS


def _download_new(info: dict[str, Any], data_dir: Path, opener, progress=None) -> None:
    remove_installers(data_dir, keep=info["version"])
    download(info, data_dir, opener, progress)
    write_state(data_dir, {"version": info["version"], "sha256": info["sha256"], "attempts": 0})


def check_and_download(current: str, data_dir: Path, opener=_open) -> str:
    """Procura versão nova e deixa o instalador pronto. Devolve o que aconteceu (para o log)."""
    info = latest_release(current, data_dir, opener)
    if not info:
        return "sem versão nova"
    if installation_failed(data_dir, info["version"]):
        return "versão nova já falhou na instalação; aguardando a próxima"
    if ready_version(current, data_dir) == info["version"]:
        return "versão nova já baixada"
    _download_new(info, data_dir, opener)
    return "versão " + info["version"] + " baixada; será instalada na próxima abertura"


def ready_version(current: str, data_dir: Path) -> str:
    """Versão nova já baixada e pronta para instalar, ou vazio."""
    version = str(read_state(data_dir).get("version") or "")
    ready = is_newer(version, current) and not installation_failed(data_dir, version) and installer_path(data_dir, version).is_file()
    return version if ready else ""


def _clean_environment() -> dict[str, str]:
    # Sem as variáveis internas do PyInstaller: o app reaberto pelo instalador não pode se achar filho deste.
    environment = {key: value for key, value in os.environ.items() if not key.upper().startswith(("_PYI", "_MEI"))}
    environment["PYINSTALLER_RESET_ENVIRONMENT"] = "1"
    return environment


def _spawn(arguments: list[str]) -> subprocess.Popen:
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    return subprocess.Popen(arguments, env=_clean_environment(), cwd=str(Path(arguments[0]).parent), close_fds=True,
                            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            creationflags=flags)


def _find_edge() -> str:
    for variable in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
        root = os.environ.get(variable)
        candidate = Path(root or ".") / "Microsoft/Edge/Application/msedge.exe"
        if root and candidate.is_file():
            return str(candidate)
    return ""


# Janela da tela de atualização aberta por este processo (para saber se o usuário a fechou).
_splash: subprocess.Popen | None = None


def write_progress(data_dir: Path, **values: Any) -> None:
    """A tela lê este arquivo; sem ele, mostra só a animação da instalação."""
    folder = updates_dir(data_dir)
    try:
        folder.mkdir(parents=True, exist_ok=True)
        temporary = folder / (PROGRESS_NAME + ".tmp")
        temporary.write_text("window.progresso(" + json.dumps(values) + ");", encoding="utf-8")
        os.replace(temporary, folder / PROGRESS_NAME)
    except OSError:  # a tela pode estar lendo o arquivo neste instante; o próximo aviso corrige
        pass


def show_splash(page: Path, data_dir: Path, attempt: int = 0) -> int:
    """Abre a tela animada numa janela própria do Edge. A página é copiada: a pasta do app será substituída.

    O perfil 0 é o da abertura (guardado, para a tela aparecer mais rápido). Cada tentativa de instalar usa outro: com o mesmo perfil, o Edge entrega a janela ao processo anterior e o número
    guardado para fechar a tela deixa de valer."""
    global _splash
    edge = _find_edge()
    if not edge or not page.is_file():
        return 0
    updates_dir(data_dir).mkdir(parents=True, exist_ok=True)
    local_page = updates_dir(data_dir) / SPLASH_NAME
    shutil.copyfile(page, local_page)
    width, height, position = 520, 600, []
    try:
        import ctypes
        metrics = ctypes.windll.user32.GetSystemMetrics
        position = [f"--window-position={max(0, (metrics(0) - width) // 2)},{max(0, (metrics(1) - height) // 2)}"]
    except Exception:  # noqa: BLE001 - sem a medida da tela, o Edge escolhe a posição
        pass
    _splash = _spawn([edge, f"--app={local_page.as_uri()}", f"--window-size={width},{height}", *position,
                   f"--user-data-dir={updates_dir(data_dir) / f'tela-{attempt}'}", "--no-first-run", "--no-default-browser-check",
                   "--disable-extensions", "--disable-sync", "--disable-background-mode",
                   "--lang=pt-BR", "--disable-features=Translate,msEdgeTranslate"])  # sem o aviso "Traduzir página?"
    return _splash.pid


def _has_window(pid: int) -> bool:
    """O processo tem alguma janela visível (minimizada também conta)?"""
    import ctypes
    from ctypes import wintypes
    user32, found = ctypes.WinDLL("user32"), []
    user32.IsWindowVisible.argtypes = [wintypes.HWND]
    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def visit(window, _):
        owner = wintypes.DWORD()
        user32.GetWindowThreadProcessId(window, ctypes.byref(owner))
        if owner.value == pid and user32.IsWindowVisible(window):
            found.append(window)
        return not found

    user32.EnumWindows(visit, 0)
    return bool(found)


class SplashWatch:
    """Percebe que o usuário fechou a tela. O Edge pode continuar rodando sem janela: olhar só o processo não basta."""

    def __init__(self) -> None:
        self.seen = False

    def closed(self) -> bool:
        if _splash is None:
            return False
        if _splash.poll() is not None:
            return True
        try:
            visible = _has_window(_splash.pid)
        except Exception:  # noqa: BLE001 - sem essa consulta, vale só o fim do processo
            return False
        self.seen = self.seen or visible
        return self.seen and not visible


def close_splash(pid: Any) -> None:
    if not isinstance(pid, int) or pid <= 0 or sys.platform != "win32":
        return
    # Só fecha se o número ainda for de uma janela do Edge.
    subprocess.run(["taskkill", "/F", "/T", "/FI", f"PID eq {pid}", "/FI", "IMAGENAME eq msedge.exe"], check=False,
                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                   creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def close_opening() -> bool:
    """Fecha a tela aberta por este processo, se ainda houver. A tela de uma instalação em andamento não é fechada aqui."""
    global _splash
    if _splash is None:
        return False
    close_splash(_splash.pid)
    _splash = None
    return True


def claim_opening() -> Any:
    """Evita duas aberturas ao mesmo tempo (ícone clicado de novo durante o download). None = já há uma atualizando.

    O Windows libera a trava sozinho quando o processo termina."""
    try:
        import ctypes
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.CreateMutexW.restype = ctypes.c_void_p
        handle = kernel.CreateMutexW(None, False, "Local\\TelecelBothAtualizacao")
        exists = ctypes.get_last_error() == 183  # ERROR_ALREADY_EXISTS
        release = lambda: kernel.CloseHandle(ctypes.c_void_p(handle))  # noqa: E731
        if exists:
            release()
            return None
        return release
    except Exception:  # noqa: BLE001 - sem a trava, segue como antes
        return lambda: None


def update_on_open(current: str, data_dir: Path, page: Path, opener=_open) -> bool:
    """Toda abertura: mostra a tela, procura, baixa e instala a versão nova. True = o app deve sair (o instalador o reabre).

    Com False, a tela continua até close_opening(), quando a janela do app aparece."""
    started, watch, splash = time.monotonic(), SplashWatch(), 0
    previous = read_state(data_dir)
    if "splash" not in previous:  # reaberto pelo instalador: a tela dele ainda está aberta
        write_progress(data_dir, fase="verificando")
        splash = _try_splash(page, data_dir)
    info, notice, postponed = None, "", False
    try:
        info = latest_release(current, data_dir, opener, OPEN_CHECK_TIMEOUT)
        logger.info("Atualização verificada ao abrir em %.1f s: %s.", time.monotonic() - started, info["version"] if info else "sem versão nova")
    except Exception as exc:  # noqa: BLE001 - sem internet: ainda pode haver uma versão já baixada
        logger.warning("Versão nova não verificada ao abrir: %s.", type(exc).__name__)
        notice = "Não deu para verificar atualizações agora."
    if info and not installation_failed(data_dir, info["version"]) and ready_version(current, data_dir) != info["version"]:
        if not splash and "splash" in previous:
            close_splash(previous["splash"])
            splash = _try_splash(page, data_dir)
        if splash:  # sem tela não se faz o usuário esperar o download
            postponed = not _download_on_open(info, data_dir, opener, watch)
            if postponed:
                notice = "A versão " + info["version"] + " termina de baixar com o app aberto."
    if splash and watch.closed():  # com pressa: abre o app e deixa a instalação para depois
        close_opening()
        return False
    if not postponed and install_pending(current, data_dir, page, splash):
        return True
    write_progress(data_dir, fase="abrindo", versao=current, aviso=notice)
    return False


def _try_splash(page: Path, data_dir: Path, attempt: int = 0) -> int:
    try:
        return show_splash(page, data_dir, attempt)
    except Exception as exc:  # noqa: BLE001 - a tela é só visual
        logger.warning("Tela de atualização indisponível: %s", type(exc).__name__)
        return 0


def _download_on_open(info: dict[str, Any], data_dir: Path, opener, watch: SplashWatch) -> bool:
    """Baixa mostrando o progresso. False = o app deve abrir agora, sem instalar."""
    version = info["version"]
    write_progress(data_dir, fase="baixando", versao=version, feito=0, total=info["size"])
    logger.info("Baixando a versão %s antes de abrir.", version)
    started, first, shown = time.monotonic(), None, 0.0

    def progress(done: int, total: int) -> None:
        nonlocal first, shown
        now = time.monotonic()
        first = done if first is None else first
        if watch.closed():
            raise UpdatePostponed("tela fechada pelo usuário")
        if now - started > SPEED_SAMPLE_SECONDS and (total - done) * (now - started) > max(done - first, 1) * MAX_WAIT_SECONDS:
            raise UpdatePostponed("internet lenta")
        if now - shown > 0.4 or done == total:
            shown = now
            write_progress(data_dir, fase="baixando", versao=version, feito=done, total=total)

    try:
        _download_new(info, data_dir, lambda url, headers=None: opener(url, headers, 15), progress)
        if watch.closed():  # fechada no fim do download: nunca instala sem a tela, o app pareceria não abrir
            raise UpdatePostponed("tela fechada pelo usuário")
    except Exception as exc:  # noqa: BLE001 - qualquer falha abre o app; o segundo plano continua o download
        logger.warning("Atualização adiada: %s.", exc if isinstance(exc, UpdatePostponed) else type(exc).__name__)
        return False
    return True


def install_pending(current: str, data_dir: Path, page: Path, splash: int = 0) -> bool:
    """Inicia a instalação já baixada. True = o app deve sair agora (o instalador o reabre).

    `splash` é a tela já aberta por este processo, se houver."""
    global _splash
    state = read_state(data_dir)
    version = str(state.get("version") or "")
    if not is_newer(version, current):
        return False
    installer = installer_path(data_dir, version)
    attempts = int(state.get("attempts") or 0)
    if attempts >= MAX_ATTEMPTS:
        remove_installers(data_dir)
        logger.error("A atualização para %s não foi concluída; o app segue na versão atual.", version)
        return False
    if not installer.is_file():
        return False
    if file_sha256(installer) != state.get("sha256"):
        logger.error("O instalador baixado não confere e foi descartado.")
        remove_installers(data_dir)
        return False
    # A tentativa é gravada antes: se a instalação falhar, o app nunca fica preso tentando atualizar.
    state["attempts"] = attempts + 1
    write_state(data_dir, state)
    close_splash(state.get("splash"))  # tela da tentativa anterior, se ficou aberta
    write_progress(data_dir, fase="instalando", versao=version)
    if not splash:
        splash = _try_splash(page, data_dir, attempts + 1)
    state["splash"] = splash
    write_state(data_dir, state)
    try:
        # Sem a tela animada, o próprio instalador mostra a barra de progresso (/SILENT).
        _spawn([str(installer), "/VERYSILENT" if splash else "/SILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/AUTOUPDATE=1"])
    except Exception as exc:  # noqa: BLE001
        logger.error("Não foi possível iniciar a atualização: %s", type(exc).__name__)
        close_splash(splash)
        return False
    _splash = None  # a tela agora é da instalação: o app reaberto a fecha (finish_update)
    logger.info("Instalando a versão %s (tentativa %s).", version, attempts + 1)
    return True


def finish_update(current: str, data_dir: Path) -> bool:
    """Com a janela do app na tela: fecha a tela de atualização e apaga o instalador usado.

    True = o app acabou de ser reaberto pelo instalador (concluindo ou não a atualização)."""
    state = read_state(data_dir)
    if not state:
        # O instalador ainda podia estar em uso na abertura anterior; aqui já pode ser apagado (o .part continua).
        for leftover in updates_dir(data_dir).glob("TelecelBothSetup-*.exe"):
            leftover.unlink(missing_ok=True)
        for profile in updates_dir(data_dir).glob("tela-[1-9]*"):
            shutil.rmtree(profile, ignore_errors=True)
        return False
    reopened = "splash" in state
    splash = state.pop("splash", 0)
    if splash:
        close_splash(splash)
    if reopened:
        write_state(data_dir, state)
    if not is_newer(state.get("version"), current):
        remove_installers(data_dir)
        (updates_dir(data_dir) / STATE_NAME).unlink(missing_ok=True)
        logger.info("Aplicativo atualizado: versão %s.", current)
    return reopened


def start_background(current: str, data_dir: Path) -> threading.Thread:
    """Procura e baixa versões novas enquanto o app está aberto, sem interromper o uso."""
    def loop() -> None:
        time.sleep(FIRST_CHECK_SECONDS)
        while True:
            try:
                logger.info("Atualização: %s.", check_and_download(current, data_dir))
            except Exception as exc:  # noqa: BLE001 - sem internet ou GitHub fora do ar: tenta mais tarde
                detail = f" {exc.code}" if isinstance(exc, HTTPError) else ""
                logger.warning("Atualização não verificada agora: %s%s.", type(exc).__name__, detail)
            time.sleep(CHECK_INTERVAL_SECONDS)

    thread = threading.Thread(target=loop, name="both-updater", daemon=True)
    thread.start()
    return thread


def enabled() -> bool:
    """Só no aplicativo instalado no Windows; `--no-update` desliga."""
    return sys.platform == "win32" and bool(getattr(sys, "frozen", False)) and "--no-update" not in sys.argv
