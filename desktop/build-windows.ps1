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

& $python -m pip install -r (Join-Path $repo "both-local/requirements.txt") -r (Join-Path $PSScriptRoot "requirements.txt")
if ($LASTEXITCODE -ne 0) { throw "Falha instalando dependências de empacotamento." }

New-Item -ItemType Directory -Force -Path $browserRoot, $prerequisiteRoot | Out-Null

# Create a multi-size Windows icon from the Both vector logo.
& $python -m pip install cairosvg pillow
if ($LASTEXITCODE -ne 0) { throw "Falha instalando ferramentas para gerar o ícone do Both." }
& $python -c "import cairosvg,io; from PIL import Image; p=cairosvg.svg2png(url=r'$repo/both.svg',output_width=256,output_height=256); Image.open(io.BytesIO(p)).convert('RGBA').save(r'$appIcon',format='ICO',sizes=[(16,16),(32,32),(48,48),(64,64),(128,128),(256,256)])"
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $appIcon)) { throw "Falha gerando o ícone do aplicativo." }

# Bundle Microsoft's official WebView2 bootstrapper so the installer can
# provision the runtime on a clean Windows PC without requiring Python.
$webView2Url = "https://go.microsoft.com/fwlink/?linkid=2099617"
Invoke-WebRequest -Uri $webView2Url -OutFile $webView2Bootstrapper
if (-not (Test-Path -LiteralPath $webView2Bootstrapper) -or (Get-Item $webView2Bootstrapper).Length -lt 100KB) {
  throw "Não foi possível baixar o instalador oficial do Microsoft Edge WebView2 Runtime."
}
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
$work = Join-Path $buildRoot "pyinstaller"
$dataFiles = @()
foreach ($file in @(
  "index.html", "script.js", "audit-match.js", "audit-thales.js", "audit-store.js", "styles.css", "SHEETJS-LICENSE.txt",
  "telecel-logo.jpg", "telecel-logo.png", "telecel-logo.svg", "both.svg", "apresentacao.html", "xlsx.full.min.js"
)) {
  $dataFiles += @("--add-data", "$(Join-Path $repo $file);.")
}
$dataFiles += @(
  "--add-data", "$(Join-Path $repo 'both-local/agent.py');both-local",
  "--add-data", "$(Join-Path $repo 'both-local/audit_helpers.py');both-local",
  "--add-data", "$browserRoot;playwright-browsers"
)
$pyInstallerArgs = @(
  "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir", "--windowed",
  "--name", "TelecelBoth", "--icon", $appIcon, "--paths", (Join-Path $repo "both-local"),
  "--hidden-import", "agent", "--collect-all", "fastapi", "--collect-all", "uvicorn",
  "--collect-all", "playwright", "--collect-all", "webview",
  "--exclude-module", "webview.platforms.android", "--exclude-module", "webview.platforms.cocoa",
  "--exclude-module", "webview.platforms.gtk", "--exclude-module", "webview.platforms.qt",
  "--exclude-module", "webview.platforms.cef",
  "--distpath", $dist, "--workpath", $work, "--specpath", $buildRoot,
  (Join-Path $PSScriptRoot "launcher.py")
) + $dataFiles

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
    & $iscc (Join-Path $PSScriptRoot "TelecelBoth.iss")
    if ($LASTEXITCODE -ne 0) { throw "Compilação do instalador Inno Setup falhou." }
  } else {
    Write-Warning "Build da aplicação concluído; ISCC.exe não instalado, então o instalador .exe não foi gerado."
  }
} finally {
  Pop-Location
}
