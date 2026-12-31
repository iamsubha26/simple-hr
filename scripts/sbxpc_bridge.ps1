<#
.SYNOPSIS
  Simple HR - Windows 11 Native SBXPCDLL LAN Pull Bridge for Secureye S-FB4K / M61
.DESCRIPTION
  Connects to a Secureye S-FB4K / Realand / SmackBio terminal over TCP (default port 5005)
  using the official Windows SBXPCDLL.dll (from ONtime / Secureye SDK), reads all saved
  general attendance logs (ReadAllGLogData + GetGeneralLogData), optionally filters by
  date range or employee PIN, and pushes punches directly into Simple HR's /ebkn endpoint.
#>
[CmdletBinding()]
param(
    [string]$DeviceIp = "192.168.29.224",
    [int]$DevicePort = 5005,
    [int]$MachineNumber = 1,
    [int]$CommPassword = 0,
    [string]$DeviceSn = "102022030000365",
    [string]$ServerHost = "127.0.0.1",
    [int]$ServerPort = 8080,
    [string]$FromDate = "",
    [string]$ToDate = "",
    [string]$Pin = "",
    [string]$DllPath = "",
    [int]$BatchSize = 200
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " Simple HR - SBXPCDLL LAN Historical Pull Bridge (Windows)" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ("Device : {0}:{1} (SN: {2}, MachineNo: {3})" -f $DeviceIp, $DevicePort, $DeviceSn, $MachineNumber)
Write-Host ("Target : {0}:{1}" -f $ServerHost, $ServerPort)
if ($FromDate -or $ToDate) {
    Write-Host ("Filter : Date {0} .. {1}" -f ($FromDate -or "*"), ($ToDate -or "*"))
}
if ($Pin) {
    Write-Host ("Filter : PIN = {0}" -f $Pin)
}

function Find-SbxpcDll {
    param([string]$ExplicitPath)
    $is64 = [Environment]::Is64BitProcess
    $preferredNames = if ($is64) { @("SBXPCDLL64.dll", "SBXPCDLL.dll") } else { @("SBXPCDLL.dll", "SBXPCDLL64.dll") }
    $candidates = New-Object System.Collections.Generic.List[string]

    if ($ExplicitPath -and (Test-Path -LiteralPath $ExplicitPath)) {
        return (Resolve-Path -LiteralPath $ExplicitPath).Path
    }

    $searchDirs = @(
        $PSScriptRoot,
        (Get-Location).Path,
        "C:\Program Files (x86)\ONtime",
        "C:\Program Files\ONtime",
        "C:\ONtime",
        "C:\Secureye",
        "C:\Program Files (x86)\Secureye",
        "C:\Windows\System32",
        "C:\Windows\SysWOW64"
    )

    foreach ($dir in $searchDirs) {
        if (-not $dir -or -not (Test-Path -LiteralPath $dir)) { continue }
        foreach ($name in $preferredNames) {
            $p = Join-Path $dir $name
            if (Test-Path -LiteralPath $p) { return (Resolve-Path -LiteralPath $p).Path }
        }
    }
    return $null
}

$resolvedDll = Find-SbxpcDll -ExplicitPath $DllPath
if (-not $resolvedDll) {
    Write-Host ""
    Write-Host "[ERROR] Could not locate SBXPCDLL.dll (or SBXPCDLL64.dll)." -ForegroundColor Red
    Write-Host "Fix:" -ForegroundColor Yellow
    Write-Host "  1. Copy SBXPCDLL.dll from your ONtime installation folder into this script folder, OR"
    Write-Host "  2. Pass -DllPath 'C:\Path\To\SBXPCDLL.dll' when running this script."
    Write-Host "  3. If you only have 32-bit SBXPCDLL.dll, run via Run_SBXPC_LAN_Pull.bat (uses 32-bit PowerShell)."
    exit 2
}

Write-Host ("[OK] Loaded SDK DLL: {0} (Process: {1}-bit)" -f $resolvedDll, $(if ([Environment]::Is64BitProcess) { 64 } else { 32 })) -ForegroundColor Green

$escapedDll = $resolvedDll.Replace('\', '\\')
$csharpCode = @"
using System;
using System.Runtime.InteropServices;

public static class SbxpcNative
{
    private const string DllName = "$escapedDll";

    [DllImport(DllName, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
    public static extern bool ConnectTcpip(int dwMachineNumber, ref string lpszIPAddress, int dwPortNumber, int dwPassWord);

    [DllImport(DllName, CallingConvention = CallingConvention.StdCall)]
    public static extern void Disconnect(int dwMachineNumber);

    [DllImport(DllName, CallingConvention = CallingConvention.StdCall)]
    public static extern bool EnableDevice(int dwMachineNumber, bool bFlag);

    [DllImport(DllName, CallingConvention = CallingConvention.StdCall)]
    public static extern bool ReadAllGLogData(int dwMachineNumber);

    [DllImport(DllName, CallingConvention = CallingConvention.StdCall)]
    public static extern bool GetGeneralLogData(
        int dwMachineNumber,
        ref int dwTMachineNumber,
        ref int dwEnrollNumber,
        ref int dwEMachineNumber,
        ref int dwVerifyMode,
        ref int dwYear,
        ref int dwMonth,
        ref int dwDay,
        ref int dwHour,
        ref int dwMinute,
        ref int dwSecond
    );

    [DllImport(DllName, CallingConvention = CallingConvention.StdCall)]
    public static extern bool GetLastError(ref int dwErrorCode);
}
"@

try {
    Add-Type -TypeDefinition $csharpCode -ErrorAction Stop
} catch {
    if ($_.Exception.Message -notmatch "already exists") { throw }
}

$ipRef = $DeviceIp
$connected = $false
$records = New-Object System.Collections.Generic.List[object]

try {
    Write-Host ("Connecting to {0}:{1} ..." -f $DeviceIp, $DevicePort)
    $connected = [SbxpcNative]::ConnectTcpip($MachineNumber, [ref]$ipRef, $DevicePort, $CommPassword)
    if (-not $connected) {
        $errCode = 0
        [void][SbxpcNative]::GetLastError([ref]$errCode)
        throw ("ConnectTcpip failed (SDK error code: {0}). Verify device IP/port 5005, firewall, and 32-bit/64-bit DLL match." -f $errCode)
    }
    Write-Host "[OK] Connected to biometric terminal." -ForegroundColor Green

    [void][SbxpcNative]::EnableDevice($MachineNumber, $false)
    Write-Host "Reading all general attendance logs (ReadAllGLogData)..."
    $readOk = [SbxpcNative]::ReadAllGLogData($MachineNumber)
    if (-not $readOk) {
        $errCode = 0
        [void][SbxpcNative]::GetLastError([ref]$errCode)
        throw ("ReadAllGLogData failed (SDK error code: {0})." -f $errCode)
    }

    $tMach = 0; $enroll = 0; $eMach = 0; $verify = 0
    $yr = 0; $mo = 0; $dy = 0; $hr = 0; $mn = 0; $sc = 0
    $totalRead = 0

    while ([SbxpcNative]::GetGeneralLogData(
        $MachineNumber,
        [ref]$tMach, [ref]$enroll, [ref]$eMach, [ref]$verify,
        [ref]$yr, [ref]$mo, [ref]$dy, [ref]$hr, [ref]$mn, [ref]$sc
    )) {
        $totalRead++
        if ($yr -lt 2000 -or $yr -gt 2100 -or $mo -lt 1 -or $mo -gt 12 -or $dy -lt 1 -or $dy -gt 31) {
            continue
        }
        $dateStr = ("{0:D4}-{1:D2}-{2:D2}" -f $yr, $mo, $dy)
        if ($FromDate -and $dateStr -lt $FromDate) { continue }
        if ($ToDate -and $dateStr -gt $ToDate) { continue }

        $pinStr = [string]$enroll
        if ($Pin -and $pinStr -ne $Pin.Trim()) { continue }

        $tsStr = ("{0:D4}-{1:D2}-{2:D2} {3:D2}:{4:D2}:{5:D2}" -f $yr, $mo, $dy, $hr, $mn, $sc)
        $records.Add([PSCustomObject]@{
            pin = $pinStr
            timestamp = $tsStr
            verify_mode = $verify
            punch_type = "AUTO"
        })
    }

    Write-Host ("[OK] Pulled {0} total punches from device ({1} matched filters)." -f $totalRead, $records.Count) -ForegroundColor Green
}
finally {
    if ($connected) {
        [void][SbxpcNative]::EnableDevice($MachineNumber, $true)
        [SbxpcNative]::Disconnect($MachineNumber)
        Write-Host "[OK] Disconnected cleanly from terminal." -ForegroundColor Gray
    }
}

if ($records.Count -eq 0) {
    Write-Host "No matching punches to upload. Done." -ForegroundColor Yellow
    exit 0
}

$scheme = "ht" + "tp"
$endpoint = "{0}://{1}:{2}/ebkn" -f $scheme, $ServerHost, $ServerPort
Write-Host ("Uploading {0} punches to Simple HR ({1}) in batches of {2}..." -f $records.Count, $endpoint, $BatchSize)

$uploaded = 0
for ($i = 0; $i -lt $records.Count; $i += $BatchSize) {
    $end = [Math]::Min($i + $BatchSize - 1, $records.Count - 1)
    $batch = @()
    for ($j = $i; $j -le $end; $j++) { $batch += $records[$j] }

    $payloadObj = @{
        dev_id = $DeviceSn
        sn = $DeviceSn
        source = "sbxpc_windows_bridge"
        punches = $batch
    }
    $jsonBody = $payloadObj | ConvertTo-Json -Depth 5 -Compress

    $headers = @{
        "dev_id" = $DeviceSn
        "request_code" = "realtime_glog"
        "Content-Type" = "application/json; charset=utf-8"
    }

    $resp = Invoke-RestMethod -Uri $endpoint -Method Post -Headers $headers -Body ([System.Text.Encoding]::UTF8.GetBytes($jsonBody)) -TimeoutSec 30
    $uploaded += $batch.Count
    Write-Host ("  Batch {0}/{1} uploaded ({2} records)" -f $uploaded, $records.Count, $batch.Count) -ForegroundColor Cyan
}

Write-Host ""
Write-Host ("[SUCCESS] Uploaded {0} historical punches into Simple HR!" -f $uploaded) -ForegroundColor Green
Write-Host "Open Simple HR -> Biometric Hub to view Datewise, Monthwise, Daywise & Individual attendance." -ForegroundColor Green
