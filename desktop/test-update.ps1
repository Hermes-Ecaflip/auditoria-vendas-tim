$ErrorActionPreference = "Stop"
$setup = (Resolve-Path "dist/installer/TelecelBothSetup.exe").Path
$exe = "$env:LOCALAPPDATA\Programs\Telecel Both\TelecelBoth.exe"; $data = "$env:LOCALAPPDATA\Telecel\Both"; $log = "$data\launcher.log"
function Texto { if (Test-Path $log) { Get-Content $log -Raw -Encoding UTF8 } else { "" } }
function Espera($t, $s) { $i = Get-Date; while (((Get-Date) - $i).TotalSeconds -lt $s) { if ((Texto).Contains($t)) { Write-Host "REAL OK $t ($([int]((Get-Date)-$i).TotalSeconds)s)"; return }; Start-Sleep -Milliseconds 300 }; throw "nao apareceu: $t" }
function Tela { @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | ? { $_.CommandLine -like "*atualizando.html*" -and $_.CommandLine -notlike "*--type=*" }) }
function Instala { Start-Process $setup -ArgumentList "/VERYSILENT","/SUPPRESSMSGBOXES","/NORESTART" -Wait; Write-Host "REAL instalada 1.2.10 de teste" }
function Limpa { Get-Process TelecelBoth -EA SilentlyContinue | Stop-Process -Force; Start-Sleep 4; Remove-Item $data -Recurse -Force -EA SilentlyContinue }
try {
  Instala
  Write-Host "REAL --- 1: abre e atualiza direto"
  $t = Get-Date; Start-Process $exe
  Espera "Baixando a versão 1.2.12 antes de abrir" 60
  Start-Sleep 2; Write-Host "REAL telas: $((Tela).Count) progresso: $(Get-Content $data\updates\progresso.js -EA SilentlyContinue)"
  Start-Process $exe; Espera "Outra abertura do app já está em andamento" 30
  Espera "Instalando a versão 1.2.12 (tentativa 1)" 400
  Espera "Aplicativo atualizado: versão 1.2.12" 240
  Write-Host "REAL do clique ao app aberto: $([int]((Get-Date)-$t).TotalSeconds)s"; Start-Sleep 5
  Write-Host "REAL telas restantes: $((Tela).Count); abertos: $(@(Get-Process TelecelBoth -EA SilentlyContinue).Count)"
  Get-Content $log -Encoding UTF8 | % { Write-Host "REAL LOG1 $_" }
  Limpa; Instala
  Write-Host "REAL --- 2: fecha a tela, o app abre, avisa e atualiza pelo botao"
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9222"
  Start-Process $exe
  Espera "Baixando a versão 1.2.12 antes de abrir" 60
  $lim = (Get-Date).AddSeconds(20); while ((Tela).Count -eq 0 -and (Get-Date) -lt $lim) { Start-Sleep -Milliseconds 100 }
  $p = Get-Process -Id (Tela)[0].ProcessId; while ($p.MainWindowHandle -eq 0 -and (Get-Date) -lt $lim) { Start-Sleep -Milliseconds 100; $p.Refresh() }
  Start-Sleep 4
  Write-Host "REAL fechou a janela: $($p.CloseMainWindow())"
  Espera "Atualização adiada: tela fechada" 30
  Espera "DOM inicial carregado" 60
  Espera "1.2.12 baixada" 300
  & both-local/.venv/Scripts/python.exe desktop/clica.py; if ($LASTEXITCODE) { throw "clique falhou" }
  Espera "Instalando a versão 1.2.12 (tentativa 1)" 30
  Espera "Aplicativo atualizado: versão 1.2.12" 240
  Start-Sleep 5; Write-Host "REAL telas restantes: $((Tela).Count); abertos: $(@(Get-Process TelecelBoth -EA SilentlyContinue).Count)"
} finally { Get-Content $log -Encoding UTF8 -EA SilentlyContinue | % { Write-Host "REAL LOG $_" } }
