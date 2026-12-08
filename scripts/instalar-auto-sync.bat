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

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ^
  "$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""%SCRIPT%""');" ^
  "$trigger = New-ScheduledTaskTrigger -AtLogOn;" ^
  "$repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1) -RepetitionDuration ([TimeSpan]::MaxValue);" ^
  "$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew;" ^
  "Register-ScheduledTask -TaskName '%TASK%' -Action $action -Trigger @($trigger,$repeat) -Settings $settings -Description 'Busca atualizacoes do repositorio GitHub da Auditoria Telecel a cada minuto.' -Force | Out-Null"

if errorlevel 1 (
  echo Nao foi possivel instalar a tarefa agendada.
  pause
  exit /b 1
)
echo Sincronizacao automatica instalada. O GitHub sera verificado a cada minuto.
echo Se houver alteracoes locais, o pull sera pausado para proteger seus arquivos.
pause
