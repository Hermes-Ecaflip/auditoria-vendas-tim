"""Envio às lojas pelo Outlook. Nenhum e-mail sai: fora do Windows o envio é simulado; no Windows, o Outlook é de mentira."""
from __future__ import annotations

import base64
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "desktop"))

import store_mail  # noqa: E402

SHEET = base64.b64encode(b"PK\x03\x04 planilha").decode()


def item(**over):
    return {"to": "loja.um@example.com", "subject": "Erros\r\nBcc: x", "html": "<p>Olá, equipe</p>", "filename": "../erros-loja um.xlsx", "content": SHEET, **over}


class StoreMailTests(unittest.TestCase):
    def send(self, items, answer=None, raises=None):
        seen = {}

        def powershell(folder, script):
            seen["folder"], seen["messages"] = folder, json.loads((folder / "messages.json").read_text(encoding="utf-8"))
            seen["files"] = [Path(message["path"]).read_bytes() for message in seen["messages"]]
            if answer is not None:
                (folder / "result.json").write_text(json.dumps(answer), encoding="utf-8")
            if raises:
                raise raises

        with mock.patch.object(store_mail.sys, "platform", "win32"), mock.patch.object(store_mail, "_powershell", powershell):
            return store_mail.send(items), seen

    def test_each_store_gets_its_own_sheet_and_nothing_stays_on_disk(self):
        result, seen = self.send([item(), item(to="loja.dois@example.com")], {"sent": [True, True]})
        self.assertEqual(result, {"sent": [True, True], "message": ""})
        first, second = seen["messages"]
        self.assertEqual((first["to"], second["to"]), ("loja.um@example.com", "loja.dois@example.com"))
        self.assertNotEqual(first["path"], second["path"])
        self.assertEqual(Path(first["path"]).name, "erros-loja um.xlsx")
        self.assertNotIn("\n", first["subject"])
        self.assertTrue(all(content.startswith(b"PK") for content in seen["files"]))
        self.assertFalse(seen["folder"].exists())

    def test_one_store_failing_does_not_hide_the_others(self):
        result, _ = self.send([item(), item(), item()], {"sent": [True, False, True]})
        self.assertEqual(result["sent"], [True, False, True])
        self.assertTrue(result["message"])

    def test_problems_come_back_in_plain_words(self):
        for answer, raises, expected in (({"error": "no_outlook"}, None, "novo Outlook"), ({"error": "no_account"}, None, "conta de e-mail"),
                                         (None, subprocess.TimeoutExpired("x", 1), "Itens Enviados"), (None, None, "não aceitou")):
            result, _ = self.send([item()], answer, raises)
            self.assertEqual(result["sent"], [False])
            self.assertIn(expected, result["message"])

    def test_timeout_keeps_what_was_already_delivered(self):
        result, _ = self.send([item(), item()], {"sent": [True]}, subprocess.TimeoutExpired("x", 1))
        self.assertEqual(result["sent"], [True, False])

    def test_invalid_requests_are_refused_before_outlook(self):
        for wrong in ([], "x", [item(to="")], [item(to="a@b.com; c@d.com")], [item(to="sem arroba")], [item(content="AAAA")], [item(html="")], [item()] * 61):
            with self.assertRaises(ValueError):
                self.send(wrong, {"sent": [True]})
        self.assertFalse(store_mail._lock.locked())

    def test_only_a_test_message_may_go_without_address(self):
        _, seen = self.send([item(to="", test=True)], {"sent": [True]})
        self.assertEqual(seen["messages"][0]["to"], "")

    @unittest.skipIf(sys.platform == "win32", "só fora do Windows")
    def test_outside_windows_nothing_is_sent(self):
        self.assertEqual(store_mail.send([item()])["sent"], [False])


# Outlook de mentira: anota cada mensagem em um arquivo e recusa a loja "recusa".
FAKE = r"""
function New-Object {
  $account = [pscustomobject]@{ SmtpAddress = 'propria@example.com' }
  $accounts = [pscustomobject]@{ Count = 1 }
  $accounts | Add-Member ScriptMethod Item { param($n) [pscustomobject]@{ SmtpAddress = 'propria@example.com' } }
  $session = [pscustomobject]@{ Accounts = $accounts }
  $session | Add-Member ScriptMethod Logon { }
  $session | Add-Member ScriptMethod SendAndReceive { }
  $outlook = [pscustomobject]@{ Session = $session; Explorers = [pscustomobject]@{ Count = 1 } }
  $outlook | Add-Member ScriptMethod GetNamespace { $this.Session }
  $outlook | Add-Member ScriptMethod CreateItem {
    $files = [pscustomobject]@{ Path = '' }
    $files | Add-Member ScriptMethod Add { param($p) $this.Path = $p }
    $mail = [pscustomobject]@{ To = ''; Subject = ''; HTMLBody = ''; Attachments = $files }
    $mail | Add-Member ScriptMethod Send {
      if ($this.To -like 'recusa*') { throw 'recusado' }
      $line = ConvertTo-Json -Compress @{ to = $this.To; subject = $this.Subject; body = $this.HTMLBody; file = [IO.Path]::GetFileName($this.Attachments.Path); size = (Get-Item -LiteralPath $this.Attachments.Path).Length }
      [IO.File]::AppendAllText('OUTBOX', $line + "`n")
    }
    $mail
  }
  $outlook
}
"""


@unittest.skipUnless(sys.platform == "win32", "PowerShell do Windows")
class WindowsPowerShellTests(unittest.TestCase):
    def test_script_delivers_to_a_simulated_outlook(self):
        with tempfile.TemporaryDirectory() as directory:
            outbox = Path(directory) / "outbox.txt"
            script = FAKE.replace("OUTBOX", str(outbox)) + store_mail.SCRIPT
            result = store_mail.send([item(), item(to="recusa@example.com"), item(to="", test=True)], script)
            self.assertEqual(result["sent"], [True, False, True])
            mails = [json.loads(line) for line in outbox.read_text(encoding="utf-8").splitlines()]
        self.assertEqual([mail["to"] for mail in mails], ["loja.um@example.com", "propria@example.com"])
        self.assertEqual((mails[0]["body"], mails[0]["file"]), ("<p>Olá, equipe</p>", "erros-loja um.xlsx"))
        self.assertGreater(mails[0]["size"], 4)

    def test_single_message_works(self):
        with tempfile.TemporaryDirectory() as directory:
            script = FAKE.replace("OUTBOX", str(Path(directory) / "outbox.txt")) + store_mail.SCRIPT
            self.assertEqual(store_mail.send([item()], script), {"sent": [True], "message": ""})

    def test_computer_without_outlook_says_so(self):
        result = store_mail.send([item()])
        self.assertEqual(result["sent"], [False])
        self.assertIn("Outlook", result["message"])


if __name__ == "__main__":
    unittest.main()
