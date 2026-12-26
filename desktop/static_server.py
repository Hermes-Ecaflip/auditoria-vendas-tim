"""Servidor HTTP local da interface: somente arquivos da interface, somente para este PC."""
from __future__ import annotations

from http.server import SimpleHTTPRequestHandler
from urllib.parse import unquote, urlsplit

# Somente estes arquivos são servidos. Perfis de navegador, o agente CBCF, bibliotecas
# Python e navegadores empacotados nunca ficam acessíveis por HTTP.
# Caminhos relativos à raiz do projeto, exatamente como o navegador os pede.
ALLOWED_FILES = frozenset({
    "index.html", "apresentacao.html", "favicon.ico",
    "src/script.js", "src/styles.css",
    "src/audit-store.js", "src/audit-products.js", "src/audit-match.js", "src/audit-thales.js", "src/audit-engine.js", "src/audit-report.js", "src/audit-followup.js",
    "src/audit-ranking.js", "src/audit-pdf.js", "src/audit-reimbursement.js", "src/audit-finance.js", "src/audit-mail.js",
    "assets/telecel-logo.jpg", "assets/telecel-logo.png", "assets/telecel-logo.svg", "assets/both.svg",
    "vendor/xlsx-js-style.bundle.js", "vendor/SHEETJS-LICENSE.txt", "vendor/XLSX-JS-STYLE-LICENSE.txt",
})
ALLOWED_HOSTS = frozenset({"127.0.0.1", "localhost"})


def is_local_host(header: str | None) -> bool:
    """Proteção contra DNS rebinding: o Host precisa ser 127.0.0.1 ou localhost (qualquer porta)."""
    host = (header or "").strip().lower()
    name, _, port = host.rpartition(":") if host.count(":") == 1 else (host, "", "")
    return (name or host) in ALLOWED_HOSTS and (not port or port.isdigit())


def is_allowed_path(raw_path: str) -> bool:
    path = unquote(urlsplit(raw_path).path)
    if path in ("", "/"):
        return True
    name = path.lstrip("/")
    return "\\" not in name and name in ALLOWED_FILES


class LocalUiHandler(SimpleHTTPRequestHandler):
    """Serve a interface com lista branca de arquivos e conferência do cabeçalho Host."""

    def _reject(self, status: int) -> None:
        self.send_error(status)

    def do_GET(self):  # noqa: N802 - API do http.server
        if not is_local_host(self.headers.get("Host")):
            return self._reject(403)
        if not is_allowed_path(self.path):
            return self._reject(404)
        if urlsplit(self.path).path in ("", "/"):
            self.path = "/index.html"
        return super().do_GET()

    def do_HEAD(self):  # noqa: N802
        if not is_local_host(self.headers.get("Host")) or not is_allowed_path(self.path):
            return self._reject(404)
        return super().do_HEAD()

    def list_directory(self, path):  # nunca lista diretórios
        self.send_error(404)
        return None

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        super().end_headers()

    def log_message(self, _format, *_args):
        pass


def serve(directory: str, port: int = 8000) -> None:
    """Servidor de desenvolvimento (INICIAR.bat): sempre em 127.0.0.1, nunca na rede."""
    from functools import partial
    from http.server import ThreadingHTTPServer

    server = ThreadingHTTPServer(("127.0.0.1", port), partial(LocalUiHandler, directory=directory))
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == "__main__":
    import sys
    from pathlib import Path

    serve(sys.argv[1] if len(sys.argv) > 1 else str(Path(__file__).resolve().parents[1]))
