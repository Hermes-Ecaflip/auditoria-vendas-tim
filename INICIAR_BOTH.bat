@REM Abre o executável Windows do Both, caso já esteja compilado.
@echo off
setlocal
set "APP_EXE=%~dp0dist\TelecelBoth\TelecelBoth.exe"

if not exist "%APP_EXE%" (
  echo O aplicativo Both nao foi encontrado.
  echo Esperado em: "%APP_EXE%"
  echo Compile ou instale o Both antes de iniciar este atalho.
  pause
  exit /b 1
)

tasklist /FI "IMAGENAME eq TelecelBoth.exe" /NH 2>nul | find /I "TelecelBoth.exe" >nul
if not errorlevel 1 (
  echo O Both ja esta em execucao.
  exit /b 0
)

start "" "%APP_EXE%"
exit /b 0
