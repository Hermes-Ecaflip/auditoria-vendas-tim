"""Backup do banco PostgreSQL utilizado pela API central."""
"""Create a binary-safe PostgreSQL backup through the configured Compose service."""
from __future__ import annotations

import argparse
from datetime import datetime
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = ROOT / "server" / "backups"


# Executa a rotina de cópia de segurança do banco PostgreSQL.
def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="Arquivo de saída; por padrão cria server/backups/both-<data>.dump")
    args = parser.parse_args()
    output = args.output or DEFAULT_OUTPUT / f"both-{datetime.now().strftime('%Y%m%d-%H%M%S')}.dump"
    output = output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    command = [
        "docker", "compose", "--env-file", "server/.env", "-f", "server/docker-compose.yml",
        "exec", "-T", "database", "pg_dump", "-U", "both", "-d", "both", "--format=custom",
    ]
    try:
        with output.open("wb") as backup:
            result = subprocess.run(command, cwd=ROOT, stdout=backup, check=False)
        if result.returncode:
            output.unlink(missing_ok=True)
            print(f"pg_dump terminou com código {result.returncode}.", file=sys.stderr)
            return result.returncode
    except FileNotFoundError:
        output.unlink(missing_ok=True)
        print("Docker CLI não encontrado. Instale Docker Desktop e inicie o servidor.", file=sys.stderr)
        return 2
    print(f"Backup PostgreSQL criado: {output} ({output.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
