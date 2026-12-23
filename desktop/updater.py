"""Atualização automática do aplicativo Windows pelas Releases públicas do GitHub.

1. Com o app aberto, baixa em segundo plano o instalador da versão mais nova e confere o SHA-256.
2. Na próxima abertura, antes de mostrar o app, roda o instalador em silêncio com a tela "Atualizando o app".
3. O instalador reabre o app, que fecha a tela.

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
LATEST_URL = f"https://api.github.com/repos/{REPOSITORY}/releases/latest"
DOWNLOAD_PREFIX = f"https://github.com/{REPOSITORY}/releases/download/"
INSTALLER_NAME = "TelecelBothSetup.exe"
STATE_NAME = "estado.json"
SPLASH_NAME = "atualizando.html"
MAX_ATTEMPTS = 2  # instalação que falha duas vezes não é repetida: o app abre na versão atual
MAX_INSTALLER_BYTES = 2 * 1024 ** 3
FIRST_CHECK_SECONDS = 20
CHECK_INTERVAL_SECONDS = 6 * 60 * 60
CHUNK = 1024 * 1024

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


def download(info: dict[str, Any], data_dir: Path, opener=_open) -> Path:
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
    if partial.stat().st_size != info["size"]:
        raise OSError("Download incompleto; continua na próxima vez.")
    if file_sha256(partial) != info["sha256"]:
        partial.unlink()
        raise ValueError("SHA-256 do instalador não confere.")
    os.replace(partial, target)
    return target


def check_and_download(current: str, data_dir: Path, opener=_open) -> str:
    """Procura versão nova e deixa o instalador pronto para a próxima abertura. Devolve o que aconteceu (para o log)."""
    with opener(LATEST_URL, {"Accept": "application/vnd.github+json"}) as response:
        release = json.loads(response.read(CHUNK * 4))
    info = select_release(release, current)
    if not info:
        return "sem versão nova"
    state = read_state(data_dir)
    if state.get("version") == info["version"] and state.get("sha256") == info["sha256"]:
        if int(state.get("attempts") or 0) >= MAX_ATTEMPTS:
            return "versão nova já falhou na instalação; aguardando a próxima"
        if installer_path(data_dir, info["version"]).exists():
            return "versão nova já baixada"
    remove_installers(data_dir, keep=info["version"])
    download(info, data_dir, opener)
    write_state(data_dir, {"version": info["version"], "sha256": info["sha256"], "attempts": 0})
    return "versão " + info["version"] + " baixada; será instalada na próxima abertura"


def _clean_environment() -> dict[str, str]:
    # Sem as variáveis internas do PyInstaller: o app reaberto pelo instalador não pode se achar filho deste.
    environment = {key: value for key, value in os.environ.items() if not key.upper().startswith(("_PYI", "_MEI"))}
    environment["PYINSTALLER_RESET_ENVIRONMENT"] = "1"
    return environment


def _spawn(arguments: list[str]) -> int:
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    return subprocess.Popen(arguments, env=_clean_environment(), cwd=str(Path(arguments[0]).parent), close_fds=True,
                            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            creationflags=flags).pid


def _find_edge() -> str:
    for variable in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
        root = os.environ.get(variable)
        candidate = Path(root or ".") / "Microsoft/Edge/Application/msedge.exe"
        if root and candidate.is_file():
            return str(candidate)
    return ""


def show_splash(version: str, page: Path, data_dir: Path, attempt: int = 1) -> int:
    """Abre a tela animada numa janela própria do Edge. A página é copiada: a pasta do app será substituída.

    Cada tentativa usa um perfil próprio: com o mesmo perfil, o Edge entrega a janela ao processo anterior e o número
    guardado para fechar a tela deixa de valer."""
    edge = _find_edge()
    if not edge or not page.is_file():
        return 0
    local_page = updates_dir(data_dir) / SPLASH_NAME
    shutil.copyfile(page, local_page)
    width, height, position = 520, 600, []
    try:
        import ctypes
        metrics = ctypes.windll.user32.GetSystemMetrics
        position = [f"--window-position={max(0, (metrics(0) - width) // 2)},{max(0, (metrics(1) - height) // 2)}"]
    except Exception:  # noqa: BLE001 - sem a medida da tela, o Edge escolhe a posição
        pass
    return _spawn([edge, f"--app={local_page.as_uri()}#v{version}", f"--window-size={width},{height}", *position,
                   f"--user-data-dir={updates_dir(data_dir) / f'tela-{attempt}'}", "--no-first-run", "--no-default-browser-check",
                   "--disable-extensions", "--disable-sync",
                   "--lang=pt-BR", "--disable-features=Translate,msEdgeTranslate"])  # sem o aviso "Traduzir página?"


def close_splash(pid: Any) -> None:
    if not isinstance(pid, int) or pid <= 0 or sys.platform != "win32":
        return
    # Só fecha se o número ainda for de uma janela do Edge.
    subprocess.run(["taskkill", "/F", "/T", "/FI", f"PID eq {pid}", "/FI", "IMAGENAME eq msedge.exe"], check=False,
                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                   creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def install_pending(current: str, data_dir: Path, page: Path) -> bool:
    """Inicia a instalação já baixada. True = o app deve sair agora (o instalador o reabre)."""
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
    splash = 0
    try:
        splash = show_splash(version, page, data_dir, attempts + 1)
    except Exception as exc:  # noqa: BLE001 - a tela é só visual
        logger.warning("Tela de atualização indisponível: %s", type(exc).__name__)
    state["splash"] = splash
    write_state(data_dir, state)
    try:
        # Sem a tela animada, o próprio instalador mostra a barra de progresso (/SILENT).
        _spawn([str(installer), "/VERYSILENT" if splash else "/SILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/AUTOUPDATE=1"])
    except Exception as exc:  # noqa: BLE001
        logger.error("Não foi possível iniciar a atualização: %s", type(exc).__name__)
        close_splash(splash)
        return False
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
        for profile in updates_dir(data_dir).glob("tela-*"):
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
