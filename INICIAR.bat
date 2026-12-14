@REM Inicializa o serviço local Both e instala as dependências Python necessárias.
@echo off
setlocal
cd /d "%~dp0"

where py >nul 2>nul
if errorlevel 1 (
  echo Python 3 nao foi encontrado. Instale Python 3.11 ou superior e tente novamente.
  pause
  exit /b 1
)

if not exist "both-local\.venv\Scripts\python.exe" (
  py -3 -m venv "both-local\.venv"
  if errorlevel 1 goto setup_error
)

"both-local\.venv\Scripts\python.exe" -m pip install -r "both-local\requirements.txt"
if errorlevel 1 goto setup_error
"both-local\.venv\Scripts\python.exe" -m playwright install chromium
if errorlevel 1 goto setup_error

set "BOTH_PROFILE_DIR=%LOCALAPPDATA%\Telecel\Both\cbcf-profile"
if not exist "%BOTH_PROFILE_DIR%" mkdir "%BOTH_PROFILE_DIR%"

curl --silent --fail http://127.0.0.1:8765/health >nul 2>nul
if errorlevel 1 start "Telecel Both Agent" /d "%CD%\both-local" /b cmd /c "set BOTH_PROFILE_DIR=%BOTH_PROFILE_DIR%&& ""%CD%\both-local\.venv\Scripts\python.exe"" -m uvicorn agent:app --host 127.0.0.1 --port 8765"

curl --silent --fail http://127.0.0.1:8000/ >nul 2>nul
@REM Interface somente em 127.0.0.1 e somente com os arquivos da tela (nunca a pasta inteira na rede).
if errorlevel 1 start "Telecel Auditoria Web" /b "%CD%\both-local\.venv\Scripts\pythonw.exe" "%CD%\desktop\static_server.py" "%CD%"

timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:8000/index.html
exit /b 0

:setup_error
echo Nao foi possivel preparar o sistema. Confira a instalacao do Python e tente novamente.
pause
exit /b 1
