@echo off
setlocal
set "REPO=%~dp0.."
for %%I in ("%REPO%") do set "REPO=%%~fI"
set "SCRIPT=%REPO%\scripts\auto-sync-github.ps1"
set "TASK=TelecelAuditoria-GitHub-AutoSync"

if not exist "%SCRIPT%" (
  echo Nao encontrei o script: %SCRIPT%
  pause
  exit /b 1
)

REM Usa SCHTASKS com recorrencia MINUTE, sem Duration XML limitado do PowerShell.
REM A tarefa executa no contexto do usuario atual e nao precisa armazenar senha.
schtasks.exe /Create /SC MINUTE /MO 1 /TN "%TASK%" /TR "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"%SCRIPT%"\"" /F
if errorlevel 1 (
  echo Nao foi possivel instalar a tarefa agendada.
  pause
  exit /b 1
)

echo Sincronizacao automatica instalada. O GitHub sera verificado a cada minuto.
echo Se houver alteracoes locais, o pull sera pausado para proteger seus arquivos.
pause
