# TESTE NO WINDOWS (CI): instala, simula uma versão nova já baixada e confere que o app se atualiza e reabre sozinho.
# Usa o próprio instalador recém-gerado como "versão 99.0.0". Como a versão instalada nunca chega a 99.0.0, o teste
# também prova que a atualização que não conclui para depois de duas tentativas e o app abre normalmente.
$ErrorActionPreference = "Stop"
if (-not $env:CI) { throw "Só para a CI: instala o app e mexe em %LOCALAPPDATA%\Telecel\Both deste usuário." }
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$setup = Join-Path $repo "dist/installer/TelecelBothSetup.exe"
$evidence = Join-Path $repo "dist/update-test"
$app = Join-Path $env:LOCALAPPDATA "Programs/Telecel Both/TelecelBoth.exe"
$data = Join-Path $env:LOCALAPPDATA "Telecel/Both"
$updates = Join-Path $data "updates"
$log = Join-Path $data "launcher.log"
New-Item -ItemType Directory -Force -Path $evidence, $updates | Out-Null

function Save-Screen([string]$name) {
  try {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bitmap = New-Object System.Drawing.Bitmap $area.Width, $area.Height
    [System.Drawing.Graphics]::FromImage($bitmap).CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)
    $bitmap.Save((Join-Path $evidence "$name.png"))
    $jpg = Join-Path $evidence "$name.jpg"
    $small = New-Object System.Drawing.Bitmap $bitmap, ([int]($area.Width*0.8)), ([int]($area.Height*0.8))
    $small.Save($jpg, [System.Drawing.Imaging.ImageFormat]::Jpeg)
    $text = [Convert]::ToBase64String([IO.File]::ReadAllBytes($jpg))
    for ($i=0; $i -lt $text.Length; $i+=4000) { Write-Host ("IMG:${name}:" + $text.Substring($i, [Math]::Min(4000, $text.Length-$i))) }
  } catch { Write-Warning "Captura de tela indisponível: $_" }
}
function Get-Log { if (Test-Path $log) { Get-Content $log -Raw -Encoding UTF8 } else { "" } }
function Wait-Log([string]$text, [int]$seconds) {
  $limit = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $limit) {
    if ((Get-Log).Contains($text)) { Write-Host "OK: $text"; return }
    Start-Sleep -Seconds 2
  }
  throw "Não apareceu no log em $seconds s: $text"
}
# Quantas vezes a página do app terminou de carregar até agora (uma por abertura).
function Get-Loads { ([regex]::Matches((Get-Log), "DOM inicial carregado")).Count }
function Wait-Load([int]$before, [int]$seconds, [string]$name) {
  $start = Get-Date
  while ((Get-Loads) -le $before -and ((Get-Date) - $start).TotalSeconds -lt $seconds) { Start-Sleep -Seconds 1 }
  $loaded = (Get-Loads) -gt $before
  Write-Host "Página carregada (${name}): $loaded em $([int]((Get-Date) - $start).TotalSeconds) s"
  $procs = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'")
  Write-Host "DIAG $name webview2=$($procs.Count)"
  $procs | ForEach-Object { Write-Host ("DIAG " + $_.ProcessId + " pai=" + $_.ParentProcessId + " " + $_.CommandLine.Substring(0, [Math]::Min(420, $_.CommandLine.Length))) }
  foreach ($u in "http://127.0.0.1:8000/index.html","http://127.0.0.1:8000/src/script.js","http://127.0.0.1:8765/health") { try { $r = Invoke-WebRequest $u -TimeoutSec 5; Write-Host "DIAG $u $($r.StatusCode) $($r.RawContentLength)" } catch { Write-Host "DIAG $u falhou $_" } }
  Start-Sleep -Seconds 4
  Save-Screen $name
  return $loaded
}
function Get-Splash { @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like "*atualizando.html*" }) }

try {
  $install = Start-Process $setup -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -Wait -PassThru
  if ($install.ExitCode -ne 0 -or -not (Test-Path $app)) { throw "Instalação inicial falhou: $($install.ExitCode)" }

  function Show-Runtime($t) { foreach ($k in 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}','HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}') { Write-Host "DIAG runtime ${t} $($k.Substring(0,4)) $((Get-ItemProperty $k -ErrorAction SilentlyContinue).pv)" }
    Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application", "$env:LOCALAPPDATA\Microsoft\EdgeWebView\Application" -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "DIAG pasta $($_.FullName)" }
    $v = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full').Release; Write-Host "DIAG net $v admin $(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators'))" }
  Show-Runtime "depois-do-app"
  $p = Start-Process (Join-Path $repo "build/windows/prerequisites/MicrosoftEdgeWebView2Setup.exe") -ArgumentList "/silent","/install" -Wait -PassThru
  Write-Host "DIAG bootstrapper saiu $($p.ExitCode)"
  Show-Runtime "depois-do-bootstrapper"
  # Comparação: a mesma abertura sem nenhuma atualização pendente.
  Start-Process $app
  $plainLoaded = Wait-Load 0 120 "0-abertura-comum"
  Get-Process TelecelBoth -ErrorAction SilentlyContinue | ForEach-Object { taskkill /F /T /PID $_.Id | Out-Null }
  Start-Sleep -Seconds 4
  if (-not $plainLoaded) {
    Get-Content $log -Encoding UTF8 | Select-Object -Last 30 | ForEach-Object { Write-Host "DIAG LOG $_" }
    Remove-Item (Join-Path $data "webview-profile") -Recurse -Force -ErrorAction SilentlyContinue
    Start-Process $app -ArgumentList "--hardware-renderer"
    $null = Wait-Load 0 60 "0b-hardware"
    Get-Process TelecelBoth -ErrorAction SilentlyContinue | ForEach-Object { taskkill /F /T /PID $_.Id | Out-Null }
    Start-Sleep -Seconds 4
    Get-WinEvent -FilterHashtable @{LogName='Application'; Level=1,2,3; StartTime=(Get-Date).AddMinutes(-15)} -MaxEvents 8 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host ("DIAG EV " + ($_.Message -replace '\s+',' ').Substring(0, [Math]::Min(300, ($_.Message -replace '\s+',' ').Length))) }
  }
  $loads = Get-Loads

  Copy-Item $setup (Join-Path $updates "TelecelBothSetup-99.0.0.exe")
  $hash = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLower()
  [System.IO.File]::WriteAllText((Join-Path $updates "estado.json"), "{`"version`": `"99.0.0`", `"sha256`": `"$hash`", `"attempts`": 0}")

  Start-Process $app
  Wait-Log "Instalando a versão 99.0.0 (tentativa 1)" 120
  Start-Sleep -Seconds 8
  $splashShown = (Get-Splash).Count -gt 0
  Write-Host "Tela de atualização aberta: $splashShown"
  Save-Screen "1-atualizando"
  # O instalador reabre o app sem ninguém clicar: a segunda tentativa só pode vir dessa reabertura.
  Wait-Log "Instalando a versão 99.0.0 (tentativa 2)" 480
  Wait-Log "o app segue na versão atual" 480
  Wait-Log "Exibindo janela" 120
  $updatedLoaded = Wait-Load $loads 120 "2-app-aberto"
  if (-not (Get-Process TelecelBoth -ErrorAction SilentlyContinue)) { throw "O app não ficou aberto depois da atualização." }
  if (-not $plainLoaded -or -not $updatedLoaded) { throw "A página do app não carregou (comum: $plainLoaded; depois da atualização: $updatedLoaded)." }
  if (-not $splashShown) { throw "A tela de atualização não abriu." }
  if ((Get-Splash).Count -gt 0) { throw "A tela de atualização não foi fechada pelo app." }
  Wait-Log "Atualização: " 90
  Write-Host "Atualização automática conferida no Windows."
} finally {
  if (Test-Path $log) { Copy-Item $log (Join-Path $evidence "launcher.log"); Get-Content $log -Encoding UTF8 | Select-Object -Last 60 }
  Get-Process TelecelBoth -ErrorAction SilentlyContinue | Stop-Process -Force
}
