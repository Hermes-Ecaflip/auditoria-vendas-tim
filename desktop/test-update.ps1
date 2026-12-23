$ErrorActionPreference = "Stop"
$setup = (Resolve-Path "dist/installer/TelecelBothSetup.exe").Path; $exe = "$env:LOCALAPPDATA\Programs\Telecel Both\TelecelBoth.exe"; $log = "$env:LOCALAPPDATA\Telecel\Both\launcher.log"
Start-Process $setup -ArgumentList "/VERYSILENT","/SUPPRESSMSGBOXES","/NORESTART" -Wait
Start-Process $exe; Start-Sleep 25
try { & both-local/.venv/Scripts/python.exe desktop/aviso.py; if ($LASTEXITCODE) { throw "aviso falhou" }
  Add-Type 'using System; using System.Runtime.InteropServices; public static class J { [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i); [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr h); }'
  Get-Process notepad -EA SilentlyContinue | Stop-Process -Force; $ruins = 0
  foreach ($n in 1..12) {
    Get-Process TelecelBoth -EA SilentlyContinue | % { taskkill /F /T /PID $_.Id | Out-Null }; Start-Sleep 2
    $c = ([regex]::Matches((Get-Content $log -Raw -Encoding UTF8), "Exibindo janela")).Count; Start-Process $exe
    foreach ($i in 1..60) { if (([regex]::Matches((Get-Content $log -Raw -Encoding UTF8), "Exibindo janela")).Count -gt $c) { break }; Start-Sleep -Milliseconds 500 }
    Start-Sleep 7; $w = Get-Process TelecelBoth | ? { $_.MainWindowHandle -ne 0 } | Select -First 1
    $topo = ([J]::GetWindowLong($w.MainWindowHandle, -20) -band 8) -ne 0; $presa = [J]::IsHungAppWindow($w.MainWindowHandle)
    Write-Host "REAL abertura ${n}: no topo=$topo travada=$presa"; if ($topo -or $presa -or -not $w) { $ruins++ }
  }
  if ($ruins) { throw "aberturas com problema: $ruins" } }
finally { Get-Content $log -Encoding UTF8 | % { Write-Host "REAL LOG $_" } }
