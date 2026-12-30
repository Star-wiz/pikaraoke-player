@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
powershell.exe -NoProfile -Command "$d=[Environment]::GetFolderPath('DesktopDirectory'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'PiKaraoke Player 2.10.lnk')); $s.TargetPath=(Join-Path $PWD 'START.cmd'); $s.WorkingDirectory=$PWD.Path; $ico=Join-Path $PWD 'pikaraoke\static\icons\logo.ico'; if(Test-Path $ico){$s.IconLocation=$ico}; $s.Save()"
if errorlevel 1 pause
