"""Confere se todas as referências de versão do projeto coincidem com o arquivo VERSION.

Uso:
  python scripts/check_version.py                 # consistência interna
  python scripts/check_version.py --tag v1.1.0    # também exige tag == v + VERSION
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCAL_ASSET = re.compile(r'(?:src|href)="(?!https?:)([^"?#]+\.(?:js|css))\?v=([^"]+)"')


def read(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def check(tag: str | None = None) -> list[str]:
    version = read("VERSION").strip()
    problems: list[str] = []
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        problems.append(f"VERSION inválido: {version!r}")
    readme = re.search(r"\*\*Versão do instalador: ([0-9.]+)\.\*\*", read("README.md"))
    if not readme or readme.group(1) != version:
        problems.append(f"README.md informa {readme.group(1) if readme else 'nenhuma versão'}; esperado {version}")
    iss = re.search(r'#define AppVersion "([^"]+)"', read("desktop/TelecelBoth.iss"))
    if not iss or iss.group(1) != version:
        problems.append(f"TelecelBoth.iss AppVersion={iss.group(1) if iss else '?'}; esperado {version}")
    assets = LOCAL_ASSET.findall(read("index.html"))
    if not assets:
        problems.append("index.html sem parâmetros de versão nos scripts/estilos")
    for asset, value in assets:
        if value != version:
            problems.append(f"index.html: {asset}?v={value}; esperado ?v={version}")
    lazy = re.search(r'xlsx-js-style\.bundle\.js\?v=([^"]+)"', read("src/script.js"))
    if not lazy or lazy.group(1) != version:
        problems.append(f"src/script.js carrega xlsx-js-style com v={lazy.group(1) if lazy else '?'}; esperado {version}")
    for path in ("server/app.py", "both-local/agent.py"):
        match = re.search(r'FastAPI\([^)]*version="([^"]+)"', read(path))
        if not match or match.group(1) != version:
            problems.append(f"{path}: versão da API {match.group(1) if match else '?'}; esperado {version}")
    if tag is not None and tag != "v" + version:
        problems.append(f"tag {tag} não corresponde à versão do instalador v{version}")
    return problems


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tag")
    args = parser.parse_args()
    problems = check(args.tag)
    if problems:
        print("Versões inconsistentes:\n- " + "\n- ".join(problems))
        return 1
    print("Versão consistente: " + read("VERSION").strip())
    return 0


if __name__ == "__main__":
    sys.exit(main())
