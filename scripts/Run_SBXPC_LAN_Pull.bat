@echo off
setlocal enabledelayedexpansion
title Simple HR - Secureye S-FB4K LAN Historical Pull (Windows SBXPC Bridge)

echo ============================================================
echo   Simple HR - Secureye S-FB4K LAN Historical Pull Bridge
echo ============================================================
echo.

set "DEV_IP=192.168.29.224"
set "DEV_PORT=5005"
set "DEV_SN=102022030000365"
set "SRV_HOST=127.0.0.1"
set "SRV_PORT=8080"
set "FROM_DATE="
set "TO_DATE="
set "PIN_FILTER="

set /p "DEV_IP=Biometric Device IP [%DEV_IP%]: "
set /p "DEV_SN=Device Serial Number [%DEV_SN%]: "
set /p "SRV_HOST=Simple HR Server Host/IP [%SRV_HOST%]: "
set /p "SRV_PORT=Simple HR Server Port [%SRV_PORT%]: "
set /p "FROM_DATE=From Date YYYY-MM-DD (leave blank for ALL): "
set /p "TO_DATE=To Date YYYY-MM-DD (leave blank for ALL): "
set /p "PIN_FILTER=Employee PIN (leave blank for ALL): "

echo.
set "PS_EXE=%SystemRoot%\SysWOW64\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%PS_EXE%" (
    set "PS_EXE=powershell.exe"
)

echo Running 32-bit PowerShell bridge for SBXPCDLL.dll compatibility...
"%PS_EXE%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0sbxpc_bridge.ps1" ^
    -DeviceIp "%DEV_IP%" ^
    -DevicePort %DEV_PORT% ^
    -DeviceSn "%DEV_SN%" ^
    -ServerHost "%SRV_HOST%" ^
    -ServerPort %SRV_PORT% ^
    -FromDate "%FROM_DATE%" ^
    -ToDate "%TO_DATE%" ^
    -Pin "%PIN_FILTER%"

echo.
pause
endlocal
