# APLICATIVO WINDOWS: inicialização da janela desktop e integração com arquivos locais.
from __future__ import annotations

import base64
import binascii
import logging
import os
import re
import socket
import sys
import threading
import time
from urllib.request import urlopen
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path

import uvicorn
import webview

import graphics
import notifier
import store_mail
import updater


# Exibe uma mensagem nativa quando a inicialização do aplicativo falha.
def show_error(message: str) -> None:
    updater.close_opening(app_data_dir())
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, message, "Auditoria Telecel", 0x10)
    except Exception:
        pass


def app_data_dir() -> Path:
    return Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData/Local")) / "Telecel" / "Both"


def window_handle(window) -> int:
    return int(window.native.Handle.ToInt64())


# Resolve recursos tanto no projeto aberto quanto no executável empacotado.
def resource_path(relative: str) -> Path:
    root = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1]))
    return root / relative


# Ponte entre a interface web e as operações locais permitidas no Windows.
class DesktopApi:
    """Expose the native Windows Save As dialog to the packaged WebView2 UI."""

    def __init__(self) -> None:
        # Atributo com "_": o pywebview expõe ao JavaScript todo atributo público do js_api,
        # inclusive objetos aninhados. Expor a própria janela pode travar a ponte e o save_file.
        self._window = None

        self._update_ready = None
        self._install_update = None
        self._screen_ready = None

    def set_window(self, window) -> None:
        self._window = window

    # Liga a atualização automática à interface (só no aplicativo instalado).
    def set_updater(self, ready, install) -> None:
        self._update_ready, self._install_update = ready, install

    # A interface avisa que a tela está sendo desenhada, com a taxa medida (quadros por segundo).
    def set_screen_ready(self, callback) -> None:
        self._screen_ready = callback

    def screen_ready(self, rate: float = 0) -> bool:
        if self._screen_ready:
            self._screen_ready(rate if isinstance(rate, (int, float)) else 0)
        return True

    # Versão nova já baixada, para o aviso na interface; vazio quando não há.
    def update_ready(self) -> str:
        return str(self._update_ready() or "") if self._update_ready else ""

    # Auditoria concluída ou parada com o app em segundo plano: pisca na barra de tarefas e mostra a notificação.
    def notify(self, title: str, message: str) -> bool:
        try:
            handle = window_handle(self._window)
            return notifier.notify(handle, title, message, lambda: notifier.bring_to_front(handle))
        except Exception as exc:  # noqa: BLE001 - o aviso é um extra; a auditoria segue
            logging.getLogger("telecel-both").warning("Aviso do Windows não mostrado: %s", type(exc).__name__)
            return False

    # Envia as planilhas de erros das lojas pelo Outlook deste computador (ver store_mail).
    def send_store_emails(self, messages: list) -> dict[str, object]:
        return store_mail.send(messages)

    # Botão "Atualizar agora": inicia a instalação e fecha o app, que o instalador reabre.
    def install_update(self) -> bool:
        started = bool(self._install_update and self._install_update())
        if started and self._window is not None:
            threading.Timer(0.5, self._window.destroy).start()
        return started

    # Recebe um arquivo gerado pela interface e grava-o no computador.
    def save_file(self, filename: str, base64_content: str) -> dict[str, object]:
        if not isinstance(base64_content, str) or len(base64_content) > 140_000_000:
            raise ValueError("Conteúdo do relatório inválido ou muito grande.")
        safe_name = Path(str(filename or "relatorio.xlsx")).name
        safe_name = re.sub(r"[^A-Za-z0-9_.() -]", "_", safe_name).strip(" .") or "relatorio.xlsx"
        extension = ".pdf" if safe_name.lower().endswith(".pdf") else ".xlsx"
        if not safe_name.lower().endswith(extension):
            safe_name += extension
        try:
            content = base64.b64decode(base64_content, validate=True)
        except (ValueError, binascii.Error) as exc:
            raise ValueError("Não foi possível decodificar o relatório.") from exc
        if not content or len(content) > 100 * 1024 * 1024:
            raise ValueError("O relatório está vazio ou excede o limite de 100 MB.")

        window = self._window or webview.active_window()
        if window is None:
            return {"saved": False, "cancelled": True}
        file_dialog_enum = getattr(webview, "FileDialog", None)
        save_dialog_type = file_dialog_enum.SAVE if file_dialog_enum else webview.SAVE_DIALOG
        try:
            selected = window.create_file_dialog(
                save_dialog_type,
                save_filename=safe_name,
                file_types=("Documento PDF (*.pdf)" if extension == ".pdf" else "Planilhas Excel (*.xlsx)",),
            )
            if isinstance(selected, (tuple, list)):
                selected = selected[0] if selected else None
            if not selected:
                return {"saved": False, "cancelled": True}
            target = Path(str(selected)).expanduser()
            if target.suffix.lower() != extension:
                target = target.with_suffix(extension)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
        except Exception as exc:  # noqa: BLE001 - a interface recebe a mensagem e oferece o download alternativo.
            # Só o tipo do erro vai para o log: o caminho escolhido pode conter o nome do usuário.
            logging.getLogger("telecel-both").error("Falha ao salvar relatório: %s", type(exc).__name__)
            return {"saved": False, "cancelled": False, "message": "O Windows não conseguiu salvar o arquivo (" + type(exc).__name__ + ")."}
        return {"saved": True, "name": target.name, "path": str(target)}


# Inicia o servidor local, abre a janela desktop e coordena o encerramento.
def main() -> int:
    for port in (8000, 8765):
        try:
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", port))
        except OSError:
            show_error(
                f"A porta local {port} já está sendo usada. Feche outra instância da Auditoria Telecel e tente novamente."
            )
            return 1

    bundle = resource_path(".")
    data_dir = app_data_dir()
    data_dir.mkdir(parents=True, exist_ok=True)
    log_path = data_dir / "launcher.log"
    logger = logging.getLogger("telecel-both")
    logger.setLevel(logging.INFO)
    if not logger.handlers:
        handler = logging.FileHandler(log_path, encoding="utf-8")
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        logger.addHandler(handler)
        # Avisos do pywebview (WebView2 ausente ou que não iniciou): sem isso, uma janela em branco não deixa pista.
        webview_log = logging.FileHandler(log_path, encoding="utf-8")
        webview_log.setLevel(logging.WARNING)
        webview_log.setFormatter(handler.formatter)
        logging.getLogger("pywebview").addHandler(webview_log)
    logger.info("Iniciando aplicativo Telecel Both.")
    # Versão nova: baixa e instala antes de abrir. O instalador reabre o app. Falha aqui nunca impede a abertura.
    auto_update, app_version, release_opening = False, "", lambda: None
    try:
        app_version = (bundle / "VERSION").read_text(encoding="utf-8").strip()
        auto_update = updater.enabled()
        logger.info("Versão instalada: %s.", app_version)
        if auto_update:
            release_opening = updater.claim_opening()
            if release_opening is None:
                logger.info("Outra abertura do app já está em andamento.")
                return 0
            if updater.update_on_open(app_version, data_dir, bundle / "desktop" / "atualizando.html"):
                return 0
    except Exception:
        logger.exception("Falha na atualização automática; o app abre na versão atual.")
    gpu = graphics.use_gpu(sys.argv[1:], data_dir)
    os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = graphics.browser_arguments(
        os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", ""), gpu)
    logger.info("Desenho da tela: %s.", "placa de vídeo" if gpu else "modo estável (processador)")

    profile_dir = data_dir / "cbcf-profile"
    profile_dir.mkdir(parents=True, exist_ok=True)
    webview_profile_dir = data_dir / "webview-profile"
    webview_profile_dir.mkdir(parents=True, exist_ok=True)
    os.environ["BOTH_PROFILE_DIR"] = str(profile_dir)
    os.environ["PLAYWRIGHT_BROWSERS_PATH"] = str(bundle / "playwright-browsers")

    agent_dir = bundle / "both-local"
    sys.path.insert(0, str(agent_dir))
    from agent import app as agent_app

    api_config = uvicorn.Config(agent_app, host="127.0.0.1", port=8765, log_level="warning", access_log=False)
    api_server = uvicorn.Server(api_config)
    api_thread = threading.Thread(target=api_server.run, name="both-local-agent", daemon=True)
    api_thread.start()
    logger.info("Agente CBCF iniciado em thread separada.")

    web_root = bundle

    # Interface servida somente com lista branca de arquivos e Host local (static_server.py).
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from static_server import LocalUiHandler as QuietHandler

    static_server = ThreadingHTTPServer(
        ("127.0.0.1", 8000), partial(QuietHandler, directory=str(web_root))
    )
    static_thread = threading.Thread(target=static_server.serve_forever, name="both-ui", daemon=True)
    static_thread.start()
    logger.info("Servidor da interface iniciado.")

    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if api_server.started:
            break
        time.sleep(0.1)
    if not api_server.started:
        logger.error("O agente CBCF não iniciou dentro de 30 segundos.")
        api_server.should_exit = True
        static_server.shutdown()
        return 1

    readiness = {
        "http://127.0.0.1:8000/index.html": "interface",
        "http://127.0.0.1:8765/health": "agente CBCF"
    }
    for url, label in readiness.items():
        deadline = time.monotonic() + 20
        ready = False
        while time.monotonic() < deadline:
            try:
                with urlopen(url, timeout=1) as response:
                    if response.status == 200:
                        ready = True
                        break
            except Exception:
                time.sleep(0.2)
        if not ready:
            logger.error("O serviço local %s não respondeu: %s", label, url)
            api_server.should_exit = True
            static_server.shutdown()
            show_error("O componente local da interface não respondeu. Consulte o log em:\\n" + str(log_path))
            return 1
    logger.info("Interface e agente CBCF confirmados; preparando WebView2.")

    try:
        desktop_api = DesktopApi()
        app_window = webview.create_window(
            "Auditoria de Vendas TIM · Telecel",
            "http://127.0.0.1:8000/index.html",
            width=1360,
            height=860,
            min_size=(960, 640),
            resizable=True,
            hidden=True,
            text_select=True,
            background_color="#F7F8FA",
            js_api=desktop_api,
        )
        desktop_api.set_window(app_window)

        def on_screen_ready(rate: float) -> None:
            graphics.confirm(data_dir)
            logger.info("Tela desenhada a %d quadros por segundo.", round(rate))

        desktop_api.set_screen_ready(on_screen_ready)
        if auto_update:
            desktop_api.set_updater(
                lambda: updater.ready_version(app_version, data_dir),
                lambda: updater.install_pending(app_version, data_dir, bundle / "desktop" / "atualizando.html"),
            )
        shown_once = threading.Event()
        fallback_timer = None

        # Traz a janela do aplicativo para a frente quando necessário.
        def reveal_window(window, reason: str) -> None:
            if shown_once.is_set():
                return
            shown_once.set()
            logger.info("Exibindo janela após: %s.", reason)
            try:
                window.show()
            except Exception:
                logger.exception("Falha ao exibir a janela do aplicativo.")
            if auto_update:
                try:
                    had_splash = updater.close_opening(data_dir)
                    release_opening()
                    if updater.finish_update(app_version, data_dir) or had_splash:
                        # Depois da tela do Both, o Windows poderia deixar a janela atrás das outras.
                        notifier.bring_to_front(window_handle(window))
                    updater.start_background(app_version, data_dir)
                except Exception:
                    logger.exception("Falha ao concluir a atualização automática.")

        # Aplica ajustes da janela depois que a página termina de carregar.
        def on_page_loaded(window) -> None:
            if fallback_timer:
                fallback_timer.cancel()
            logger.info("DOM inicial carregado no WebView2.")
            reveal_window(window, "DOM carregado")

        # Trata a primeira exibição da janela do aplicativo.
        def on_window_shown() -> None:
            logger.info("Janela Telecel Both exibida.")

        # Trata o estado maximizado da janela.
        def on_window_maximized() -> None:
            logger.info("Janela Telecel Both maximizada.")

        app_window.events.loaded += on_page_loaded
        app_window.events.shown += on_window_shown
        app_window.events.maximized += on_window_maximized
        fallback_timer = threading.Timer(12, lambda: reveal_window(app_window, "limite de segurança de 12 segundos"))
        fallback_timer.daemon = True
        fallback_timer.start()

        logger.info("Janela oculta criada; aguardando DOM antes de mostrá-la.")
        webview.start(
            gui="edgechromium",
            debug=False,
            private_mode=False,
            storage_path=str(webview_profile_dir),
        )
        if fallback_timer:
            fallback_timer.cancel()
        logger.info("Loop nativo do WebView2 encerrado normalmente.")
    except Exception as exc:
        logger.exception("Falha na janela/renderer do WebView2.")
        show_error("Não foi possível abrir a janela do Both. Verifique se o WebView2 está instalado.\n\n" + str(exc) + "\n\nLog: " + str(log_path))
        return 1
    finally:
        logger.info("Encerrando servidores locais.")
        notifier.dismiss()
        api_server.should_exit = True
        static_server.shutdown()
        static_server.server_close()
        api_thread.join(timeout=10)
    return 0


if __name__ == "__main__":
    try:
        code = main()
    finally:
        updater.close_opening(app_data_dir())  # se o app não chegou a abrir, a tela não fica para trás
    raise SystemExit(code)
