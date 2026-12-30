@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
where uv >nul 2>&1 || goto missing
where ffmpeg >nul 2>&1 || goto missing
if not exist "pikaraoke\app.py" goto incomplete
set "TOOLS="
for /f "usebackq delims=" %%D in (`uv tool dir`) do set "TOOLS=%%D"
if not defined TOOLS goto fresh
set "PY=%TOOLS%\pikaraoke\Scripts\python.exe"
if not exist "%PY%" goto fresh
"%PY%" -I -c "from importlib.metadata import version; import sys; sys.exit(version('pikaraoke')!='1.23.0')"
if errorlevel 1 goto fresh
set "PATH=%TOOLS%\pikaraoke\Scripts;%PATH%"
"%PY%" -I run_player.py --skip-ytdl-upgrade
if errorlevel 1 goto failed
exit /b 0
:fresh
uv run --frozen --no-dev --python 3.12 python -I run_player.py --skip-ytdl-upgrade
if errorlevel 1 goto failed
exit /b 0
:missing
echo Install uv and FFmpeg. See README.md for steps.
goto failed
:incomplete
echo Extract the entire repository before starting.
:failed
pause
exit /b 1
