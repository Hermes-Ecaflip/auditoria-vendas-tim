from __future__ import annotations

import base64
import binascii
import os
import re
import socket
import sys
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import uvicorn
import webview


def show_error(message: str) -> None:
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, message, "Auditoria Telecel", 0x10)
    except Exception:
        pass


def resource_path(relative: str) -> Path:
    root = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1]))
    return root / relative


class DesktopApi:
    """Expose the native Windows Save As dialog to the packaged WebView2 UI."""

    def __init__(self) -> None:
        self.window = None

    def save_file(self, filename: str, base64_content: str) -> dict[str, object]:
        if not isinstance(base64_content, str) or len(base64_content) > 140_000_000:
            raise ValueError("Conteúdo do relatório inválido ou muito grande.")
        safe_name = Path(str(filename or "relatorio.xlsx")).name
        safe_name = re.sub(r"[^A-Za-z0-9_.() -]", "_", safe_name).strip(" .") or "relatorio.xlsx"
        if not safe_name.lower().endswith(".xlsx"):
            safe_name += ".xlsx"
        try:
            content = base64.b64decode(base64_content, validate=True)
        except (ValueError, binascii.Error) as exc:
            raise ValueError("Não foi possível decodificar o relatório Excel.") from exc
        if not content or len(content) > 100 * 1024 * 1024:
            raise ValueError("O relatório está vazio ou excede o limite de 100 MB.")

        window = self.window or webview.active_window()
        if window is None:
            return {"saved": False, "cancelled": True}
        file_dialog_enum = getattr(webview, "FileDialog", None)
        save_dialog_type = file_dialog_enum.SAVE if file_dialog_enum else webview.SAVE_DIALOG
        selected = window.create_file_dialog(
            save_dialog_type,
            save_filename=safe_name,
            file_types=("Planilhas Excel (*.xlsx)",),
        )
        if isinstance(selected, (tuple, list)):
            selected = selected[0] if selected else None
        if not selected:
            return {"saved": False, "cancelled": True}
        target = Path(str(selected)).expanduser()
        if target.suffix.lower() != ".xlsx":
            target = target.with_suffix(".xlsx")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        return {"saved": True, "name": target.name, "path": str(target)}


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
    local_app_data = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData/Local"))
    data_dir = local_app_data / "Telecel" / "Both"
    data_dir.mkdir(parents=True, exist_ok=True)
    profile_dir = data_dir / "cbcf-profile"
    profile_dir.mkdir(parents=True, exist_ok=True)
    os.environ["BOTH_PROFILE_DIR"] = str(profile_dir)
    os.environ["PLAYWRIGHT_BROWSERS_PATH"] = str(bundle / "playwright-browsers")

    agent_dir = bundle / "both-local"
    sys.path.insert(0, str(agent_dir))
    from agent import app as agent_app

    api_config = uvicorn.Config(agent_app, host="127.0.0.1", port=8765, log_level="warning", access_log=False)
    api_server = uvicorn.Server(api_config)
    api_thread = threading.Thread(target=api_server.run, name="both-local-agent", daemon=True)
    api_thread.start()

    web_root = bundle

    class QuietHandler(SimpleHTTPRequestHandler):
        def log_message(self, _format, *_args):
            pass

    static_server = ThreadingHTTPServer(
        ("127.0.0.1", 8000), partial(QuietHandler, directory=str(web_root))
    )
    static_thread = threading.Thread(target=static_server.serve_forever, name="both-ui", daemon=True)
    static_thread.start()

    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if api_server.started:
            break
        time.sleep(0.1)
    if not api_server.started:
        static_server.shutdown()
        return 1

    try:
        desktop_api = DesktopApi()
        app_window = webview.create_window(
            "Auditoria de Vendas TIM · Telecel",
            "http://127.0.0.1:8000/index.html",
            width=1440,
            height=950,
            min_size=(1024, 680),
            text_select=True,
            js_api=desktop_api,
        )
        desktop_api.window = app_window
        webview.start(debug=False)
    except Exception as exc:
        show_error("Não foi possível abrir a janela do Both. Verifique se o WebView2 está instalado.\n\n" + str(exc))
        return 1
    finally:
        api_server.should_exit = True
        static_server.shutdown()
        static_server.server_close()
        api_thread.join(timeout=10)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
