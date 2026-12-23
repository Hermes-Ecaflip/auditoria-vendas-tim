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
  Start-Sleep -Seconds 4
  Save-Screen $name
  return $loaded
}
# Processos donos das janelas visíveis com título, da frente para trás (sem as "sempre no topo", como a barra de tarefas).
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Windows {
  [DllImport("user32.dll")] static extern bool EnumWindows(Callback c, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  delegate bool Callback(IntPtr h, IntPtr p);
  public static int[] FrontToBack() {
    var list = new List<int>();
    EnumWindows((h, p) => { uint id; if (IsWindowVisible(h) && !IsIconic(h) && GetWindowTextLength(h) > 0 && (GetWindowLong(h, -20) & 8) == 0) { GetWindowThreadProcessId(h, out id); list.Add((int)id); } return true; }, IntPtr.Zero);
    return list.ToArray();
  }
}
"@
function Get-Splash { @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like "*atualizando.html*" }) }

try {
  $install = Start-Process $setup -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -Wait -PassThru
  if ($install.ExitCode -ne 0 -or -not (Test-Path $app)) { throw "Instalação inicial falhou: $($install.ExitCode)" }

  # O instalador precisa deixar o WebView2 de 64 bits: o de 32 bits abre o app com a janela em branco.
  if (-not (Get-ChildItem "${env:ProgramFiles(x86)}/Microsoft/EdgeWebView/Application/*/EBWebView/x64/EmbeddedBrowserWebView.dll" -ErrorAction SilentlyContinue)) {
    throw "O WebView2 de 64 bits não está instalado depois do instalador."
  }

  # Abertura comum, sem versão nova: a tela "Verificando atualizações" aparece, some, e o app fica na frente.
  # A segunda, com --no-update, serve só para comparar o tempo.
  foreach ($round in 1..4) {
    $options = @{ FilePath = $app }; if ($round -eq 2) { $options.ArgumentList = "--no-update" }
    if ($round -eq 4) {
      # Edge que sobrou de uma tela anterior: a tela nova não pode ser entregue a ele nem ficar para trás.
      $edge = @("${env:ProgramFiles(x86)}", "$env:ProgramFiles") | ForEach-Object { "$_/Microsoft/Edge/Application/msedge.exe" } | Where-Object { Test-Path $_ } | Select-Object -First 1
      Start-Process $edge -ArgumentList "--app=about:blank", "--user-data-dir=`"$(Join-Path $updates 'tela-0')`"", "--no-first-run"
      Start-Sleep -Seconds 5
      $leftover = @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like "*about:blank*tela-0*" })
      if ($leftover.Count -eq 0) { throw "O Edge de teste não abriu." }
    }
    $loads = Get-Loads; $start = Get-Date; $seen = $null
    Start-Process @options
    while ((Get-Loads) -le $loads -and ((Get-Date) - $start).TotalSeconds -lt 60) {
      if ($null -eq $seen -and (Get-Splash | Where-Object { (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).MainWindowHandle -gt 0 })) {
        $seen = [math]::Round(((Get-Date) - $start).TotalSeconds, 1)
        Start-Sleep -Milliseconds 500; Save-Screen "0-verificando-$round"
      }
      Start-Sleep -Milliseconds 100
    }
    $plainLoaded = (Get-Loads) -gt $loads
    Write-Host "Abertura ${round}: carregou=$plainLoaded em $([math]::Round(((Get-Date) - $start).TotalSeconds, 1)) s; tela de verificação aos $seen s"
    Start-Sleep -Seconds 4
    Save-Screen "0-abertura-$round"
    if (-not $plainLoaded) { throw "A página do app não carregou na abertura $round." }
    if ($round -ne 2) {
      # Na abertura 4 o Edge acabou de ser encerrado e demora mais: o app, já verificado, pode aparecer antes da tela.
      if ($null -eq $seen -and $round -ne 4) { throw "A tela de verificação não apareceu." }
      if ((Get-Splash).Count -gt 0) { throw "A tela de verificação não foi fechada." }
      if ($round -eq 4 -and (Get-Process -Id $leftover.ProcessId -ErrorAction SilentlyContinue)) { throw "O Edge que sobrou da tela anterior não foi encerrado." }
      $front = (Get-Process -Id ([Windows]::FrontToBack()[0])).ProcessName
      if ($front -ne "TelecelBoth") { throw "Depois da verificação, a janela da frente é $front." }
    }
    Get-Process TelecelBoth -ErrorAction SilentlyContinue | ForEach-Object { taskkill /F /T /PID $_.Id | Out-Null }
    Start-Sleep -Seconds 4
  }
  Wait-Log "Atualização verificada ao abrir em" 5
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
  $updatedLoaded = Wait-Load $loads 60 "2-app-aberto"
  $order = @([Windows]::FrontToBack() | ForEach-Object { (Get-Process -Id $_ -ErrorAction SilentlyContinue).ProcessName })
  Write-Host "Janelas, da frente para trás: $($order -join ', ')"
  if ($order[0] -ne "TelecelBoth") { throw "O app reabriu atrás de outra janela." }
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
