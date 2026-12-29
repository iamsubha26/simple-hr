param(
    [ValidateSet("start", "stop")]
    [string]$Action = "start"
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location $RootDir

$MinNodeMajor = 18
$NodeLtsVer = "22.14.0"

function Get-ArchTag {
    $arch = $env:PROCESSOR_ARCHITECTURE
    if ($arch -eq "ARM64") { return "arm64" }
    if ($arch -eq "x86" -and -not $env:PROCESSOR_ARCHITEW6432) { return "x86" }
    return "x64"
}

$ArchTag = Get-ArchTag
$PortableNodeDir = Join-Path $RootDir ("vendor\node\win-" + $ArchTag)
$PortableNodeExe = Join-Path $PortableNodeDir "node.exe"
$TmpDir = Join-Path $RootDir "runtime\tmp"
$PidFile = Join-Path $RootDir "runtime\pids\hrms_server.pid"

function Test-NodeCandidate {
    param([string]$PathToExe)
    if (-not $PathToExe -or -not (Test-Path -LiteralPath $PathToExe -PathType Leaf)) {
        return $null
    }
    try {
        $verOut = (& $PathToExe -v 2>$null | Select-Object -First 1)
        if (-not $verOut) { return $null }
        $verStr = $verOut.Trim()
        if ($verStr -match '^v?(\d+)\.') {
            $major = [int]$Matches[1]
            if ($major -ge $MinNodeMajor) {
                return @{ Path = $PathToExe; Version = $verStr; Major = $major }
            } else {
                Write-Host ("[HRMS] Skipping outdated Node.js {0} at {1} (requires v{2}+)" -f $verStr, $PathToExe, $MinNodeMajor) -ForegroundColor Yellow
            }
        }
    } catch {
        return $null
    }
    return $null
}

function Find-ValidNode {
    $candidates = New-Object System.Collections.Generic.List[string]
    $candidates.Add($PortableNodeExe)
    $candidates.Add((Join-Path $RootDir "vendor\node\node.exe"))
    $candidates.Add("C:\Program Files\nodejs\node.exe")
    if ($env:LOCALAPPDATA) {
        $candidates.Add((Join-Path $env:LOCALAPPDATA "Programs\nodejs\node.exe"))
    }
    try {
        $cmdNodes = Get-Command node.exe -All -ErrorAction SilentlyContinue
        foreach ($c in $cmdNodes) {
            if ($c.Source) { $candidates.Add($c.Source) }
        }
    } catch {}

    $seen = @{}
    foreach ($cand in $candidates) {
        if (-not $cand) { continue }
        $key = $cand.ToLowerInvariant()
        if ($seen.ContainsKey($key)) { continue }
        $seen[$key] = $true
        $res = Test-NodeCandidate -PathToExe $cand
        if ($res) { return $res }
    }
    return $null
}

function Install-PortableNode {
    Write-Host ""
    Write-Host ("[1/4] No compatible Node.js v{0}+ found. Auto-installing Portable Node.js v{1} (win-{2})..." -f $MinNodeMajor, $NodeLtsVer, $ArchTag) -ForegroundColor Cyan
    Write-Host "      Zero admin rights required. Everything stays strictly inside this payroll folder." -ForegroundColor DarkGray

    foreach ($d in @($TmpDir, (Join-Path $RootDir "vendor\node"))) {
        if (-not (Test-Path -LiteralPath $d)) {
            New-Item -ItemType Directory -Path $d -Force | Out-Null
        }
    }

    $zipName = "node-v{0}-win-{1}.zip" -f $NodeLtsVer, $ArchTag
    $zipUrl = ("https://" + "nodejs.org/dist/v{0}/{1}" -f $NodeLtsVer, $zipName)
    $zipPath = Join-Path $TmpDir $zipName
    $extractDir = Join-Path $TmpDir "node_extract"

    if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $extractDir) { Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue }

    $downloaded = $false
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Write-Host ("      Downloading {0}..." -f $zipName)
        Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing -TimeoutSec 180
        if ((Test-Path -LiteralPath $zipPath) -and ((Get-Item -LiteralPath $zipPath).Length -gt 1000000)) {
            $downloaded = $true
        }
    } catch {
        Write-Host ("      PowerShell download failed ({0}), trying curl.exe fallback..." -f $_.Exception.Message) -ForegroundColor Yellow
    }

    if (-not $downloaded) {
        $curlExe = Get-Command curl.exe -ErrorAction SilentlyContinue
        if ($curlExe) {
            & $curlExe.Source -fSL --retry 2 --connect-timeout 20 -o $zipPath $zipUrl
            if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $zipPath) -and ((Get-Item -LiteralPath $zipPath).Length -gt 1000000)) {
                $downloaded = $true
            }
        }
    }

    if (-not $downloaded) {
        throw "Could not download Portable Node.js v$NodeLtsVer. Please check your internet connection once and re-run Start_HRMS.bat."
    }

    Write-Host "      Extracting Portable Node.js into vendor\node..."
    $extracted = $false
    try {
        Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force
        $extracted = $true
    } catch {
        Write-Host "      Expand-Archive failed, trying built-in tar.exe..." -ForegroundColor Yellow
        New-Item -ItemType Directory -Path $extractDir -Force | Out-Null
        $tarExe = Get-Command tar.exe -ErrorAction SilentlyContinue
        if ($tarExe) {
            & $tarExe.Source -xf $zipPath -C $extractDir
            if ($LASTEXITCODE -eq 0) { $extracted = $true }
        }
    }

    if (-not $extracted) {
        throw "Failed to extract $zipName. Ensure disk has free space and retry."
    }

    $innerDir = Join-Path $extractDir ("node-v{0}-win-{1}" -f $NodeLtsVer, $ArchTag)
    if (-not (Test-Path -LiteralPath (Join-Path $innerDir "node.exe"))) {
        throw "Extracted archive did not contain node.exe at expected path: $innerDir"
    }

    if (Test-Path -LiteralPath $PortableNodeDir) {
        Remove-Item -LiteralPath $PortableNodeDir -Recurse -Force
    }
    Move-Item -LiteralPath $innerDir -Destination $PortableNodeDir

    Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue

    $verified = Test-NodeCandidate -PathToExe $PortableNodeExe
    if (-not $verified) {
        throw "Portable Node.js installed but failed verification at $PortableNodeExe"
    }
    Write-Host ("[OK]  Portable Node.js {0} ready at {1}" -f $verified.Version, $verified.Path) -ForegroundColor Green
    return $verified
}

if ($Action -eq "stop") {
    Write-Host "=====================================================" -ForegroundColor Cyan
    Write-Host "  HRMS & Payroll v2.0 - Safe Stop (Windows)" -ForegroundColor Cyan
    Write-Host "=====================================================" -ForegroundColor Cyan

    $nodeInfo = Find-ValidNode
    if ($nodeInfo) {
        & $nodeInfo.Path (Join-Path $RootDir "scripts\auto_stop.js")
    } elseif (Test-Path -LiteralPath $PidFile) {
        $rawPid = (Get-Content -LiteralPath $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($rawPid -and $rawPid.Trim() -match '^\d+$') {
            $pidNum = [int]$rawPid.Trim()
            Stop-Process -Id $pidNum -Force -ErrorAction SilentlyContinue
            Write-Host ("[HRMS] Stopped server process (PID {0})." -f $pidNum) -ForegroundColor Green
        }
        Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
    } else {
        Write-Host "[HRMS] No running server PID file found." -ForegroundColor Yellow
    }
    Write-Host "[HRMS] All services stopped. Safe to copy/move or eject drive." -ForegroundColor Green
    exit 0
}

Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "  HRMS & Payroll v2.0 - One-Click Installer & Launcher" -ForegroundColor Cyan
Write-Host ("  Folder: {0}" -f $RootDir) -ForegroundColor DarkGray
Write-Host "=====================================================" -ForegroundColor Cyan

# Step 1: Ensure Portable Node.js v18+ (Zero external npm / Python / DB installs required)
$nodeInfo = Find-ValidNode
if (-not $nodeInfo) {
    $nodeInfo = Install-PortableNode
} else {
    Write-Host ("[1/4] Node.js {0} verified ({1})" -f $nodeInfo.Version, $nodeInfo.Path) -ForegroundColor Green
}

# Step 2: Ensure Portable Folder Layout & Zero-Config ACID Database
Write-Host "[2/4] Verifying portable database & isolated storage folders..." -ForegroundColor Cyan
foreach ($rel in @("data", "data\backups", "runtime", "runtime\logs", "runtime\pids", "runtime\tmp", "cache")) {
    $full = Join-Path $RootDir $rel
    if (-not (Test-Path -LiteralPath $full)) {
        New-Item -ItemType Directory -Path $full -Force | Out-Null
    }
}

$storePath = Join-Path $RootDir "data\hrms_store.json"
if (Test-Path -LiteralPath $storePath) {
    $sizeKb = [Math]::Round(((Get-Item -LiteralPath $storePath).Length / 1024), 1)
    Write-Host ("[OK]  Portable Database detected ({0} KB in data\hrms_store.json)" -f $sizeKb) -ForegroundColor Green
} else {
    Write-Host "[OK]  Fresh setup detected - database will auto-initialize on startup." -ForegroundColor Green
}

# Step 3: Verify Core Engine Files
Write-Host "[3/4] Checking engine integrity (Zero npm/Python dependencies)..." -ForegroundColor Cyan
$launchJs = Join-Path $RootDir "scripts\auto_launch.js"
$serverJs = Join-Path $RootDir "app\server.js"
if (-not (Test-Path -LiteralPath $launchJs) -or -not (Test-Path -LiteralPath $serverJs)) {
    throw "Incomplete project folder: missing scripts\auto_launch.js or app\server.js."
}

# Step 4: Launch HRMS & Open Browser
Write-Host "[4/4] Starting HRMS & Payroll Engine..." -ForegroundColor Cyan
& $nodeInfo.Path $launchJs
if ($LASTEXITCODE -ne 0) {
    throw "HRMS launcher exited with code $LASTEXITCODE."
}
exit 0
