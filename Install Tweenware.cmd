@echo off
rem Copies Tweenware to your user folder and makes desktop and Start menu shortcuts.
rem To uninstall: delete %LOCALAPPDATA%\Tweenware and the two shortcuts.
title Install Tweenware
if not exist "%~dp0app\index.html" (
  echo Please extract the whole zip first, then run this again.
  pause
  exit /b 1
)
set "DEST=%LOCALAPPDATA%\Tweenware"
xcopy "%~dp0app" "%DEST%" /E /I /Y /Q >nul
if errorlevel 1 (
  echo Could not copy the files.
  pause
  exit /b 1
)
powershell -NoProfile -Command "$dest = Join-Path $env:LOCALAPPDATA 'Tweenware'; $shell = New-Object -ComObject WScript.Shell; foreach ($dir in [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) { $s = $shell.CreateShortcut((Join-Path $dir 'Tweenware.lnk')); $s.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'; $s.Arguments = [char]34 + (Join-Path $dest 'launch.vbs') + [char]34; $s.IconLocation = Join-Path $dest 'icon.ico'; $s.WorkingDirectory = $dest; $s.Save() }"
if errorlevel 1 (
  pause
  exit /b 1
)
echo.
echo Tweenware is installed. Open it from the shortcut on your desktop.
pause
