$ErrorActionPreference = "Stop"
$setup = (Resolve-Path "dist/installer/TelecelBothSetup.exe").Path; $exe = "$env:LOCALAPPDATA\Programs\Telecel Both\TelecelBoth.exe"; $log = "$env:LOCALAPPDATA\Telecel\Both\launcher.log"
Start-Process $setup -ArgumentList "/VERYSILENT","/SUPPRESSMSGBOXES","/NORESTART" -Wait
Start-Process $exe; Start-Sleep 25
try { & both-local/.venv/Scripts/python.exe desktop/aviso.py; if ($LASTEXITCODE) { throw "aviso falhou" } }
finally { Get-Content $log -Encoding UTF8 | % { Write-Host "REAL LOG $_" } }
