# BUILD WINDOWS: prepara dependências, empacota o aplicativo e gera o instalador.
# -RequireInstaller (usado na CI): falha se o Inno Setup não gerar o instalador.
param([switch]$RequireInstaller)
# 1. Caminhos e dependências do ambiente de compilação
$ErrorActionPreference = "Stop"
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$python = Join-Path $repo "both-local/.venv/Scripts/python.exe"
$buildRoot = Join-Path $repo "build/windows"
$browserRoot = Join-Path $buildRoot "playwright-browsers"
$prerequisiteRoot = Join-Path $buildRoot "prerequisites"
$webView2Bootstrapper = Join-Path $prerequisiteRoot "MicrosoftEdgeWebView2Setup.exe"
$appIcon = Join-Path $buildRoot "both-app.ico"

if (-not (Test-Path -LiteralPath $python)) {
  throw "Ambiente Python de build ausente. Crie both-local/.venv antes de compilar."
}

# 2. Instalação das dependências de build
& $python -m pip install -r (Join-Path $repo "both-local/requirements.txt") -r (Join-Path $PSScriptRoot "requirements.txt")
if ($LASTEXITCODE -ne 0) { throw "Falha instalando dependências de empacotamento." }

New-Item -ItemType Directory -Force -Path $browserRoot, $prerequisiteRoot | Out-Null

# Create a multi-size Windows ICO from the Both SVG when npm is available.
$npmCommand = Get-Command npm -ErrorAction SilentlyContinue
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if ($npmCommand -and $nodeCommand) {
  $iconToolRoot = Join-Path $buildRoot "icon-tool"
  New-Item -ItemType Directory -Force -Path $iconToolRoot | Out-Null
  Push-Location $iconToolRoot
  try {
    & $npmCommand.Source init -y | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Falha iniciando o projeto temporário do ícone." }
    & $npmCommand.Source install sharp --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "Falha instalando Sharp para gerar o ícone do Both." }
    $iconScript = @'
const fs = require("fs");
const sharp = require("sharp");
(async () => {
  const svg = fs.readFileSync(process.argv[2]);
  const sizes = [16, 32, 48, 64, 128, 256];
  const images = [];
  for (const size of sizes) {
    images.push(await sharp(svg).resize(size, size, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 0 } }).png().toBuffer());
  }
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  images.forEach((png, i) => {
    const p = 6 + i * 16;
    const size = sizes[i] === 256 ? 0 : sizes[i];
    header.writeUInt8(size, p);
    header.writeUInt8(size, p + 1);
    header.writeUInt8(0, p + 2);
    header.writeUInt8(0, p + 3);
    header.writeUInt16LE(1, p + 4);
    header.writeUInt16LE(32, p + 6);
    header.writeUInt32LE(png.length, p + 8);
    header.writeUInt32LE(offset, p + 12);
    offset += png.length;
  });
  fs.writeFileSync(process.argv[3], Buffer.concat([header, ...images]));
})().catch(err => { console.error(err); process.exit(1); });
'@
    $iconScriptPath = Join-Path $iconToolRoot "make-icon.cjs"
    Set-Content -LiteralPath $iconScriptPath -Value $iconScript -Encoding UTF8
    & $nodeCommand.Source $iconScriptPath (Join-Path $repo "assets/both.svg") $appIcon
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $appIcon)) { throw "Falha gerando o ícone do aplicativo." }
  } finally {
    Pop-Location
  }
} else {
  Write-Warning "npm/node indisponível: build seguirá sem ícone personalizado do executável."
}
# Download Microsoft's official WebView2 bootstrapper for clean Windows PCs.
# 2124703 = instalador online que escolhe 64 ou 32 bits conforme o Windows. Não use 2099617: é o pacote de 32 bits,
# que substitui o WebView2 de 64 bits do computador e deixa a janela do app em branco.
$webView2Url = "https://go.microsoft.com/fwlink/?linkid=2124703"
Invoke-WebRequest -Uri $webView2Url -OutFile $webView2Bootstrapper
if (-not (Test-Path -LiteralPath $webView2Bootstrapper) -or (Get-Item -LiteralPath $webView2Bootstrapper).Length -lt 100KB) {
  throw "Não foi possível baixar o instalador oficial do Microsoft Edge WebView2 Runtime."
}

# 3. Preparação do navegador usado pelo robô
$env:PLAYWRIGHT_BROWSERS_PATH = $browserRoot
Get-ChildItem -LiteralPath $browserRoot -Directory -Filter "chromium_headless_shell-*" -ErrorAction SilentlyContinue |
  ForEach-Object {
    $target = [System.IO.Path]::GetFullPath($_.FullName)
    $rootPath = [System.IO.Path]::GetFullPath($browserRoot) + [System.IO.Path]::DirectorySeparatorChar
    if (-not $target.StartsWith($rootPath, [System.StringComparison]::OrdinalIgnoreCase)) {
      throw "Caminho de navegador fora da pasta de build: $target"
    }
    Remove-Item -LiteralPath $target -Recurse -Force
  }
& $python -m playwright install chromium --no-shell
if ($LASTEXITCODE -ne 0) { throw "Falha preparando Chromium local do agente CBCF." }

$dist = Join-Path $repo "dist"
# 4. Empacotamento do serviço e da interface desktop
$work = Join-Path $buildRoot "pyinstaller"
$dataFiles = @()
foreach ($file in @(
  "index.html", "apresentacao.html",
  "src/script.js", "src/styles.css", "src/audit-products.js", "src/audit-match.js", "src/audit-thales.js", "src/audit-store.js", "src/audit-engine.js", "src/audit-report.js", "src/audit-followup.js", "src/audit-ranking.js", "src/audit-pdf.js", "src/audit-reimbursement.js", "src/audit-finance.js", "src/audit-mail.js",
  "assets/telecel-logo.jpg", "assets/telecel-logo.png", "assets/telecel-logo.svg", "assets/both.svg",
  "vendor/xlsx-js-style.bundle.js", "vendor/SHEETJS-LICENSE.txt", "vendor/XLSX-JS-STYLE-LICENSE.txt"
)) {
  # Mantém a mesma estrutura de pastas do repositório dentro do pacote (o destino é a pasta do arquivo).
  $destination = Split-Path -Path $file -Parent
  if (-not $destination) { $destination = "." }
  $dataFiles += @("--add-data", "$(Join-Path $repo $file);$destination")
}
$dataFiles += @(
  "--add-data", "$(Join-Path $repo 'VERSION');.",
  "--add-data", "$(Join-Path $repo 'desktop/atualizando.html');desktop",
  "--add-data", "$(Join-Path $repo 'both-local/agent.py');both-local",
  "--add-data", "$(Join-Path $repo 'both-local/audit_helpers.py');both-local",
  "--add-data", "$browserRoot;playwright-browsers"
)
$pyInstallerArgs = @(
  "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir", "--windowed",
  "--name", "TelecelBoth", "--paths", (Join-Path $repo "both-local"), "--paths", $PSScriptRoot,
  "--hidden-import", "agent", "--hidden-import", "static_server", "--hidden-import", "updater", "--hidden-import", "notifier", "--hidden-import", "store_mail", "--hidden-import", "graphics", "--collect-all", "fastapi", "--collect-all", "uvicorn",
  "--collect-all", "playwright", "--collect-all", "webview",
  "--exclude-module", "webview.platforms.android", "--exclude-module", "webview.platforms.cocoa",
  "--exclude-module", "webview.platforms.gtk", "--exclude-module", "webview.platforms.qt",
  "--exclude-module", "webview.platforms.cef",
  "--distpath", $dist, "--workpath", $work, "--specpath", $buildRoot,
  (Join-Path $PSScriptRoot "launcher.py")
) + $dataFiles
if (Test-Path -LiteralPath $appIcon) { $pyInstallerArgs += @("--icon", $appIcon) }

Push-Location $repo
try {
  & $python @pyInstallerArgs
  if ($LASTEXITCODE -ne 0) { throw "PyInstaller falhou." }
  $compilerCommand = Get-Command ISCC.exe -ErrorAction SilentlyContinue
  $iscc = if ($compilerCommand) { $compilerCommand.Source } else { $null }
  if (-not $iscc) {
    $registryRoots = @(
      "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
      "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
      "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"
    )
    foreach ($registryRoot in $registryRoots) {
      if (-not (Test-Path $registryRoot)) { continue }
      $install = Get-ChildItem $registryRoot | ForEach-Object { Get-ItemProperty $_.PSPath } |
        Where-Object { $_.DisplayName -like "*Inno Setup*" -and $_.InstallLocation } | Select-Object -First 1
      if ($install) {
        $candidate = Join-Path $install.InstallLocation "ISCC.exe"
        if (Test-Path -LiteralPath $candidate) { $iscc = $candidate; break }
      }
    }
  }
  if ($iscc) {
    if (-not (Test-Path -LiteralPath $webView2Bootstrapper)) { throw "Instalador WebView2 ausente: $webView2Bootstrapper" }
    $setupWebView2 = Join-Path $PSScriptRoot "MicrosoftEdgeWebView2Setup.exe"
    Copy-Item -LiteralPath $webView2Bootstrapper -Destination $setupWebView2 -Force
    $appVersion = (Get-Content -LiteralPath (Join-Path $repo "VERSION") -Raw).Trim()
    & $iscc "/DAppVersion=$appVersion" (Join-Path $PSScriptRoot "TelecelBoth.iss")
    Remove-Item -LiteralPath $setupWebView2 -Force -ErrorAction SilentlyContinue
    if ($LASTEXITCODE -ne 0) { throw "Compilação do instalador Inno Setup falhou." }
  } elseif ($RequireInstaller) {
    throw "ISCC.exe (Inno Setup) não encontrado: o instalador é obrigatório neste build."
  } else {
    Write-Warning "Build da aplicação concluído; ISCC.exe não instalado, então o instalador .exe não foi gerado."
  }
} finally {
  Pop-Location
}
