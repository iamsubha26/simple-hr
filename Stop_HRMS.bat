@echo off
title HRMS ^& Payroll v2.0 - Safe Stop
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows_bootstrap.ps1" -Action stop
pause
exit /b 0
