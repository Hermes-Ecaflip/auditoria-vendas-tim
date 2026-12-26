"""Atualização automática do aplicativo Windows pelas Releases públicas do GitHub.

1. Toda abertura mostra a tela do Both "Verificando atualizações". Se houver versão nova, a mesma tela mostra o
   download, confere o SHA-256 e instala em silêncio; o instalador reabre o app. Se não houver, a tela fica até a janela
   do app aparecer. O app só abre depois de atualizar, se o usuário fechar a tela ou se o download falhar; nesses dois
   casos ele abre na versão atual e o download continua em segundo plano, de onde parou.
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

# Repositório público só com o instalador: o do código pode ser privado sem parar as atualizações.
REPOSITORY = "Hermes-Ecaflip/auditoria-vendas-Telecel"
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
SCREEN_WAIT_SECONDS = 30  # tela que não aparece nesse tempo não segura a abertura do app
SCREEN_TITLE = "Auditoria Telecel"  # <title> de atualizando.html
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


# Tela de atualização aberta por este processo.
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

    O perfil 0 é o da abertura (guardado, para a tela aparecer mais rápido); cada tentativa de instalar usa outro. Um Edge
    que sobrou de uma tela anterior é encerrado antes, para não receber a janela nova."""
    global _splash
    edge = _find_edge()
    if not edge or not page.is_file():
        return 0
    close_screens(data_dir)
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


def _is_screen(command_line: str, data_dir: Path) -> bool:
    """O Edge usa a pasta da tela? Ao reabrir a si mesmo, ele muda as aspas de lugar: --user-data-dir="C:\\..."."""
    plain = lambda text: text.replace('"', "").replace("/", "\\").lower()  # noqa: E731
    return plain("--user-data-dir=" + str(updates_dir(data_dir) / "tela-")) in plain(command_line)


def _edge_command_line(kernel, ntdll, handle: int) -> str:
    """Linha de comando do processo, se ele for do Edge; senão, vazio."""
    import ctypes
    from ctypes import wintypes
    name, size = ctypes.create_unicode_buffer(1024), wintypes.DWORD(1024)
    if not kernel.QueryFullProcessImageNameW(handle, 0, name, ctypes.byref(size)) or not name.value.lower().endswith("\\msedge.exe"):
        return ""

    class UnicodeString(ctypes.Structure):
        _fields_ = [("length", ctypes.c_ushort), ("maximum", ctypes.c_ushort), ("text", ctypes.c_void_p)]

    data = ctypes.create_string_buffer(70000)
    if ntdll.NtQueryInformationProcess(handle, 60, data, len(data), None):  # ProcessCommandLineInformation
        return ""
    value = UnicodeString.from_buffer(data)
    return ctypes.wstring_at(value.text, value.length // 2) if value.text else ""


def _find_screens(data_dir: Path, close: bool = False) -> bool:
    """Há alguma tela de atualização visível (minimizada também conta)? Com `close`, encerra todas.

    A tela é reconhecida pelo perfil do Edge que ela usa, e não pelo número do processo aberto: o Edge pode entregar a
    janela a outro processo e sair na hora, e isso não quer dizer que o usuário a fechou."""
    import ctypes
    from ctypes import wintypes
    kernel, ntdll, user32 = ctypes.WinDLL("kernel32"), ctypes.WinDLL("ntdll"), ctypes.WinDLL("user32")
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
    kernel.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    ntdll.NtQueryInformationProcess.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.ULONG, ctypes.c_void_p]
    user32.IsWindowVisible.argtypes = [wintypes.HWND]
    user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user32.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]

    # O título é exato: a janela comum do Edge termina com "- Microsoft Edge" e nunca é confundida com a tela.
    windows = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def visit(window, _):
        title, kind = ctypes.create_unicode_buffer(80), ctypes.create_unicode_buffer(80)
        if user32.IsWindowVisible(window):
            user32.GetWindowTextW(window, title, 80)
            user32.GetClassNameW(window, kind, 80)
            if title.value == SCREEN_TITLE and kind.value.startswith("Chrome_WidgetWin"):
                windows.append(window)
        return True

    user32.EnumWindows(visit, 0)
    if not close:
        return bool(windows)
    for window in windows:
        user32.PostMessageW(window, 0x10, 0, 0)  # WM_CLOSE
    # Encerra também o Edge que ficou sem janela, só o que usa a pasta desta tela.
    pids, used = (wintypes.DWORD * 8192)(), wintypes.DWORD()
    kernel.K32EnumProcesses(pids, ctypes.sizeof(pids), ctypes.byref(used))
    for pid in pids[:used.value // ctypes.sizeof(wintypes.DWORD)]:
        handle = kernel.OpenProcess(0x101001, False, pid) if pid else None  # consultar, encerrar e esperar
        if not handle:
            continue
        try:
            if _is_screen(_edge_command_line(kernel, ntdll, handle), data_dir) and kernel.TerminateProcess(handle, 0):
                kernel.WaitForSingleObject(handle, 2000)
        finally:
            kernel.CloseHandle(handle)
    return bool(windows)


class SplashWatch:
    """Percebe que o usuário fechou a tela."""

    def __init__(self, data_dir: Path) -> None:
        self.data_dir, self.seen, self.started = data_dir, False, time.monotonic()

    def start(self) -> None:
        """Anota assim que a tela aparece: quem a fecha logo no começo, ainda na verificação, também é percebido."""
        def wait() -> None:
            while _splash is not None and not self.seen:
                self.seen = self.visible() or self.seen
                time.sleep(0.1)

        threading.Thread(target=wait, name="both-tela", daemon=True).start()

    def visible(self) -> bool:
        try:
            return _find_screens(self.data_dir)
        except Exception as exc:  # noqa: BLE001 - na dúvida, a tela continua aberta: o app não abre por cima dela
            logger.warning("Tela de atualização não consultada: %s.", type(exc).__name__)
            return True

    def closed(self) -> bool:
        if _splash is None:
            return False
        if self.visible():
            self.seen = True
            return False
        if not self.seen:
            return time.monotonic() - self.started > SCREEN_WAIT_SECONDS
        time.sleep(0.5)  # confirma: a janela pode só estar trocando de processo
        return not self.visible()


def close_screens(data_dir: Path) -> None:
    """Fecha qualquer tela de atualização, inclusive a que sobrou de outra abertura."""
    if sys.platform != "win32":
        return
    try:
        _find_screens(data_dir, close=True)
    except Exception as exc:  # noqa: BLE001 - a tela é só visual
        logger.warning("Tela de atualização não fechada: %s.", type(exc).__name__)


def close_opening(data_dir: Path) -> bool:
    """Fecha a tela aberta por este processo, se ainda houver. A tela de uma instalação em andamento não é fechada aqui."""
    global _splash
    if _splash is None:
        return False
    close_screens(data_dir)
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
    started, watch, splash = time.monotonic(), SplashWatch(data_dir), 0
    previous = read_state(data_dir)
    if "splash" not in previous:  # reaberto pelo instalador: a tela dele ainda está aberta
        write_progress(data_dir, fase="verificando")
        splash = _try_splash(page, data_dir)
        watch.start()
    info, notice, postponed = None, "", False
    try:
        info = latest_release(current, data_dir, opener, OPEN_CHECK_TIMEOUT)
        logger.info("Atualização verificada ao abrir em %.1f s: %s.", time.monotonic() - started, info["version"] if info else "sem versão nova")
    except Exception as exc:  # noqa: BLE001 - sem internet: ainda pode haver uma versão já baixada
        logger.warning("Versão nova não verificada ao abrir: %s.", type(exc).__name__)
        notice = "Não deu para verificar atualizações agora."
    if info and not installation_failed(data_dir, info["version"]) and ready_version(current, data_dir) != info["version"]:
        if not splash and "splash" in previous:
            splash = _try_splash(page, data_dir)
            watch.start()
        if splash:  # sem tela não se faz o usuário esperar o download
            postponed = not _download_on_open(info, data_dir, opener, watch)
            if postponed:
                notice = "A versão " + info["version"] + " termina de baixar com o app aberto."
    if splash and watch.closed():  # com pressa: abre o app e deixa a instalação para depois
        close_opening(data_dir)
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
    shown = 0.0

    def progress(done: int, total: int) -> None:
        nonlocal shown
        now = time.monotonic()
        if now - shown > 0.4 or done == total:
            shown = now
            if watch.closed():
                raise UpdatePostponed("tela fechada pelo usuário")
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
    write_progress(data_dir, fase="instalando", versao=version)
    if not splash:  # fecha a da tentativa anterior, se ficou aberta
        splash = _try_splash(page, data_dir, attempts + 1)
    state["splash"] = splash
    write_state(data_dir, state)
    try:
        # Sem a tela animada, o próprio instalador mostra a barra de progresso (/SILENT).
        _spawn([str(installer), "/VERYSILENT" if splash else "/SILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/AUTOUPDATE=1"])
    except Exception as exc:  # noqa: BLE001
        logger.error("Não foi possível iniciar a atualização: %s", type(exc).__name__)
        close_screens(data_dir)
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
        close_screens(data_dir)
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
