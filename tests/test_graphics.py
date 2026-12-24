"""Modo de desenho da tela: placa de vídeo por padrão, com volta automática ao modo estável."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "desktop"))
import graphics  # noqa: E402


class GraphicsTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)

    def test_usa_a_placa_de_video_enquanto_a_tela_e_confirmada(self):
        for _ in range(5):
            self.assertTrue(graphics.use_gpu([], self.data))
            graphics.confirm(self.data)

    def test_duas_aberturas_sem_tela_voltam_ao_modo_estavel(self):
        self.assertEqual([graphics.use_gpu([], self.data) for _ in range(4)], [True, True, False, False])
        self.assertTrue(graphics.use_gpu(["--hardware-renderer"], self.data), "o atalho liga de novo")
        graphics.confirm(self.data)
        self.assertTrue(graphics.use_gpu([], self.data))

    def test_atalho_do_modo_estavel_vale_para_as_proximas_aberturas(self):
        self.assertFalse(graphics.use_gpu(["--software-renderer"], self.data))
        self.assertFalse(graphics.use_gpu([], self.data))

    def test_pasta_sem_permissao_abre_no_modo_estavel(self):
        self.assertFalse(graphics.use_gpu([], self.data / "nao-existe"))

    def test_argumentos_herdados_da_versao_anterior(self):
        self.assertEqual(graphics.browser_arguments("--lang=pt-BR --disable-gpu", True), "--lang=pt-BR")
        self.assertEqual(graphics.browser_arguments("--disable-gpu", False), "--disable-gpu")
        self.assertEqual(graphics.browser_arguments("", False), "--disable-gpu")


if __name__ == "__main__":
    unittest.main()
