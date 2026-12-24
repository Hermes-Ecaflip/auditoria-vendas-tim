"""Aceleração gráfica do WebView2: com a placa de vídeo, a tela acompanha a taxa do monitor (60, 120, 144 Hz).

Ligada por padrão. Se o app não confirmar duas aberturas seguidas que a tela está sendo desenhada, volta sozinho ao
modo estável (desenho pelo processador). Os atalhos do Menu Iniciar escolhem o modo na mão.
"""
from __future__ import annotations

from pathlib import Path

SOFTWARE_FLAG = "--disable-gpu"
MAX_FAILED_OPENINGS = 2


def _off_file(data_dir: Path) -> Path:
    return data_dir / "graphics-off"


def _trial_file(data_dir: Path) -> Path:
    return data_dir / "graphics-trial"


def use_gpu(arguments: list[str], data_dir: Path) -> bool:
    """Decide o modo desta abertura. Falha ao gravar o controle nunca impede o app de abrir."""
    off, trial = _off_file(data_dir), _trial_file(data_dir)
    try:
        if "--software-renderer" in arguments:
            off.write_text("escolhido", encoding="utf-8")
            return False
        if "--hardware-renderer" in arguments:
            off.unlink(missing_ok=True)
            trial.unlink(missing_ok=True)
        if off.exists():
            return False
        text = trial.read_text(encoding="utf-8").strip() if trial.exists() else ""
        failed = int(text) if text.isdigit() else 0
        if failed >= MAX_FAILED_OPENINGS:
            off.write_text("falha", encoding="utf-8")
            trial.unlink(missing_ok=True)
            return False
        trial.write_text(str(failed + 1), encoding="utf-8")
        return True
    except OSError:
        return False


def confirm(data_dir: Path) -> None:
    """A tela foi desenhada: a próxima abertura começa do zero."""
    try:
        _trial_file(data_dir).unlink(missing_ok=True)
    except OSError:
        pass


def browser_arguments(existing: str, gpu: bool) -> str:
    """Argumentos do WebView2. O app reaberto por uma atualização herda os da versão anterior: tira o que não vale mais."""
    parts = [part for part in existing.split() if part != SOFTWARE_FLAG]
    return " ".join(parts if gpu else [*parts, SOFTWARE_FLAG])
