"""Envia o e-mail de erros de cada loja, com a planilha anexa, pelo Outlook clássico já conectado neste computador.

Não guarda nem pede senha: o e-mail sai pela conta do Outlook. Os anexos ficam em uma pasta temporária só durante o envio.
Nada de cliente, loja ou endereço vai para o log.
"""
from __future__ import annotations

import base64
import binascii
import json
import logging
import os
import re
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from typing import Any

logger = logging.getLogger("telecel-both")

MAX_MESSAGES, MAX_ATTACHMENT, MAX_HTML, TIMEOUT = 60, 20 * 1024 * 1024, 2 * 1024 * 1024, 600
EMAIL = re.compile(r"[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+")
FAILURES = {
    "no_outlook": "Este computador não tem o Outlook clássico do Windows. O \"novo Outlook\" e o Outlook do navegador não permitem envio por outro aplicativo.",
    "no_account": "O Outlook está sem nenhuma conta de e-mail conectada. Abra o Outlook, entre na conta e tente de novo.",
    "timeout": "O Outlook demorou demais para responder. Abra o Outlook, veja se há alguma janela pedindo permissão e confira a pasta Itens Enviados antes de tentar de novo.",
    "failed": "O Outlook não aceitou o envio. Abra o Outlook, confira se ele está funcionando e tente de novo.",
}
_lock = threading.Lock()

# Os dados vão em um arquivo, nunca dentro do comando. Uma falha em uma loja não impede as outras.
SCRIPT = r"""
$ErrorActionPreference = 'Stop'
$folder = $env:TELECEL_MAIL_FOLDER
$answer = Join-Path $folder 'result.json'
function Write-Answer($value) { [IO.File]::WriteAllText($answer, (ConvertTo-Json -InputObject $value -Compress -Depth 4)) }
$messages = ConvertFrom-Json ([IO.File]::ReadAllText((Join-Path $folder 'messages.json')))
try { $outlook = New-Object -ComObject Outlook.Application } catch {
  # Instalado, mas sem responder (por exemplo, aplicativo aberto como administrador), é outro problema.
  $installed = Test-Path 'Registry::HKEY_CLASSES_ROOT\Outlook.Application\CLSID'
  Write-Answer @{ error = $(if ($installed) { 'failed' } else { 'no_outlook' }) }; exit 0
}
try {
  $session = $outlook.GetNamespace('MAPI')
  $session.Logon('', '', $false, $false)
  if ($session.Accounts.Count -lt 1) { Write-Answer @{ error = 'no_account' }; exit 0 }
  $own = [string]$session.Accounts.Item(1).SmtpAddress
  # Outlook aberto só pelo aplicativo fecha sozinho e deixa e-mails na Caixa de Saída: abre a janela, minimizada.
  if ($outlook.Explorers.Count -lt 1) {
    $explorer = $session.GetDefaultFolder(6).GetExplorer()
    $explorer.Display()
    $explorer.WindowState = 1
  }
} catch { Write-Answer @{ error = 'failed' }; exit 0 }
$sent = @()
foreach ($message in $messages) {
  try {
    $mail = $outlook.CreateItem(0)
    if ($message.to) { $mail.To = [string]$message.to } else { $mail.To = $own }
    $mail.Subject = [string]$message.subject
    $mail.HTMLBody = [string]$message.html
    [void]$mail.Attachments.Add([string]$message.path)
    $mail.Send()
    $sent += $true
  } catch { $sent += $false }
  Write-Answer @{ sent = @($sent) }
}
try { $session.SendAndReceive($false) } catch { }
"""


def _message(item: Any, index: int, folder: Path) -> dict[str, str]:
    """Confere uma mensagem vinda da tela e grava o anexo. Destinatário vazio: teste para a própria conta."""
    if not isinstance(item, dict):
        raise ValueError("Mensagem inválida.")
    to = str(item.get("to") or "").strip()
    if to and not EMAIL.fullmatch(to):
        raise ValueError("Endereço de e-mail inválido.")
    if not to and item.get("test") is not True:
        raise ValueError("Loja sem endereço de e-mail.")
    try:
        content = base64.b64decode(str(item.get("content") or ""), validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError("Planilha inválida.") from exc
    if not content.startswith(b"PK") or len(content) > MAX_ATTACHMENT:
        raise ValueError("Planilha vazia ou grande demais.")
    html = str(item.get("html") or "")
    if not html or len(html) > MAX_HTML:
        raise ValueError("Texto do e-mail vazio ou grande demais.")
    name = re.sub(r"[^A-Za-z0-9_.() -]", "_", Path(str(item.get("filename") or "erros.xlsx")).name).strip(" .") or "erros.xlsx"
    if not name.lower().endswith(".xlsx"):
        name += ".xlsx"
    path = folder / str(index) / name
    path.parent.mkdir()
    path.write_bytes(content)
    return {"to": to, "subject": " ".join(str(item.get("subject") or "").split())[:200], "html": html, "path": str(path)}


def _powershell(folder: Path, script: str) -> None:
    command = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"
    encoded = base64.b64encode(script.encode("utf-16-le")).decode()
    subprocess.run([str(command), "-NoProfile", "-NonInteractive", "-Sta", "-EncodedCommand", encoded],
                   env={**os.environ, "TELECEL_MAIL_FOLDER": str(folder)}, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, timeout=TIMEOUT, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), check=False)


def send(items: Any, script: str = SCRIPT) -> dict[str, Any]:
    """{"sent": [True, False…], "message": ""}: True = o Outlook recebeu a mensagem para enviar."""
    if not isinstance(items, list) or not items or len(items) > MAX_MESSAGES:
        raise ValueError("Nenhuma loja para enviar.")
    none = [False] * len(items)
    if sys.platform != "win32":
        return {"sent": none, "message": FAILURES["no_outlook"]}
    if not _lock.acquire(blocking=False):
        return {"sent": none, "message": "Já existe um envio em andamento."}
    try:
        with tempfile.TemporaryDirectory(prefix="telecel-lojas-", ignore_cleanup_errors=True) as directory:
            folder = Path(directory)
            messages = [_message(item, index, folder) for index, item in enumerate(items)]
            (folder / "messages.json").write_text(json.dumps(messages), encoding="utf-8")
            failure = "failed"
            try:
                _powershell(folder, script)
            except subprocess.TimeoutExpired:
                failure = "timeout"
            answer = folder / "result.json"
            result = json.loads(answer.read_text(encoding="utf-8-sig")) if answer.is_file() else {"error": failure}
            sent = [value is True for value in result.get("sent") or []][:len(items)]
            sent += [False] * (len(items) - len(sent))
            error = result.get("error") or ("" if all(sent) else failure)
            if error:
                logger.warning("Envio às lojas: %s de %s entregues ao Outlook (%s).", sum(sent), len(items), error)
            return {"sent": sent, "message": FAILURES.get(error, FAILURES["failed"]) if error else ""}
    except (OSError, json.JSONDecodeError) as exc:
        logger.warning("Envio às lojas falhou: %s", type(exc).__name__)
        # Sem resposta não dá para saber o que saiu: a tela pede para conferir os Itens Enviados.
        return {"sent": none, "message": FAILURES["timeout"]}
    finally:
        _lock.release()
