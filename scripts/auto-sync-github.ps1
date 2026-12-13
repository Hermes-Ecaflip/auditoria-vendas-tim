# AUTO-SYNC: registra e envia alterações locais ao repositório GitHub.
$ErrorActionPreference = "Stop"
$Repo = Split-Path -Parent $PSScriptRoot
$LogDir = Join-Path $env:LOCALAPPDATA "TelecelAudit"
$Log = Join-Path $LogDir "github-auto-sync.log"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

# Registra mensagens no arquivo de log da sincronização.
# Registra mensagens no arquivo de log da sincronização.
function Write-Log([string]$Message) {
    Add-Content -Path $Log -Value ("[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Message)
}

# Inicia a verificação da branch, alterações locais e envio ao GitHub.
# Verifica a branch, as alterações locais e o envio ao GitHub.
try {
    Set-Location $Repo
    $branch = (git branch --show-current).Trim()
    if (-not $branch) { throw "Não foi possível identificar a branch atual." }

    $upstream = (git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>$null).Trim()
    if (-not $upstream) { throw "A branch '$branch' não possui upstream configurado." }

    git fetch origin --prune
    if ($LASTEXITCODE -ne 0) { throw "git fetch falhou." }

    $status = git status --porcelain
    if ($LASTEXITCODE -ne 0) { throw "Não foi possível verificar o estado local." }
    if ($status) {
        Write-Log "Pull ignorado: existem alterações locais. Nenhum arquivo foi sobrescrito."
        exit 0
    }

    $counts = (git rev-list --left-right --count "HEAD...$upstream").Trim() -split '\s+'
    if ($counts.Count -lt 2) { throw "Não foi possível comparar a branch local com $upstream." }
    $ahead = [int]$counts[0]
    $behind = [int]$counts[1]

    if ($ahead -gt 0) {
        Write-Log "Pull ignorado: a branch local possui $ahead commit(s) não enviados. Nenhum arquivo foi sobrescrito."
        exit 0
    }

    if ($behind -gt 0) {
        git pull --ff-only origin $branch
        if ($LASTEXITCODE -ne 0) { throw "git pull --ff-only falhou." }
        Write-Log "Atualização concluída: $behind commit(s) baixado(s) de $upstream."
    }
}
catch {
    Write-Log ("ERRO: " + $_.Exception.Message)
    exit 1
}
