@echo off
title HRMS ^& Payroll v2.0 - One-Click Installer and Launcher
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows_bootstrap.ps1" -Action start
if errorlevel 1 (
  echo.
  echo [HRMS] Setup encountered an error. Read the message above.
  pause
  exit /b 1
)
timeout /t 3 >nul
exit /b 0
