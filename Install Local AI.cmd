@echo off
title Install Tweenware Local AI
set "OLLAMA=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"
if exist "%OLLAMA%" goto model
echo Ollama is needed to run Local AI. Installing it now.
winget install --id Ollama.Ollama --exact --accept-package-agreements --accept-source-agreements
if errorlevel 1 (
  echo Could not install Ollama. Install it from https://ollama.com/download and run this again.
  pause
  exit /b 1
)
:model
if not exist "%OLLAMA%" (
  echo Ollama was not found. Install it from https://ollama.com/download and run this again.
  pause
  exit /b 1
)
echo Starting Ollama and downloading Qwen3 4B, about 2.5 GB.
start "" "%LOCALAPPDATA%\Programs\Ollama\ollama app.exe"
"%OLLAMA%" pull qwen3:4b
if errorlevel 1 (
  echo The model download failed. Check your connection, start Ollama and run this again.
  pause
  exit /b 1
)
echo Local AI is ready. Open Tweenware and select Connect AI.
pause
