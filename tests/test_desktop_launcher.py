"""Verificações estáticas do launcher desktop (sem abrir janela nem importar o pywebview)."""
from __future__ import annotations

import ast
import unittest
from pathlib import Path

LAUNCHER = Path(__file__).resolve().parents[1] / "desktop" / "launcher.py"


def _desktop_api() -> ast.ClassDef:
    tree = ast.parse(LAUNCHER.read_text(encoding="utf-8"))
    return next(node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == "DesktopApi")


class DesktopApiTests(unittest.TestCase):
    def test_js_api_has_no_public_attributes(self) -> None:
        # O pywebview expõe ao JavaScript todo atributo público do js_api (inclusive objetos aninhados).
        # A janela guardada como atributo público pode travar a ponte e impedir a exportação do Excel.
        public = []
        for node in ast.walk(_desktop_api()):
            if isinstance(node, ast.Attribute) and isinstance(node.ctx, ast.Store) \
                    and isinstance(node.value, ast.Name) and node.value.id == "self" and not node.attr.startswith("_"):
                public.append(node.attr)
        self.assertEqual(public, [], f"atributos públicos no js_api: {public}")

    def test_save_file_reports_failures_instead_of_raising(self) -> None:
        save_file = next(node for node in _desktop_api().body if isinstance(node, ast.FunctionDef) and node.name == "save_file")
        handlers = [node for node in ast.walk(save_file) if isinstance(node, ast.ExceptHandler)]
        self.assertTrue(any(isinstance(h.type, ast.Name) and h.type.id == "Exception" for h in handlers),
                        "falha da janela Salvar como deve voltar como mensagem para a interface")
        source = ast.get_source_segment(LAUNCHER.read_text(encoding="utf-8"), save_file) or ""
        self.assertIn('"saved": False, "cancelled": False', source)


if __name__ == "__main__":
    unittest.main()
