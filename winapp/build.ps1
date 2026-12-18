<#
.SYNOPSIS
    Builds the Jellyfin MPV Play Windows tray app bundle.

.PARAMETER Package
    Zip the bundle as JellyfinMPVPlay-Windows-Tray-v<version>.zip into build/.

.PARAMETER Installer
    Compile installer.iss with Inno Setup (iscc must be on PATH).

.PARAMETER Arch
    x64 (default). arm64 is reserved but not supported yet.

    Local usage:  .\build.ps1
    CI usage:     .\build.ps1 -Package -Installer
#>
param(
    [switch]$Package,
    [switch]$Installer,
    [string]$Arch = "x64"
)

$ErrorActionPreference = "Stop"

if ($Arch -ne "x64") {
    throw "Only x64 is supported for now (requested: $Arch)."
}

$WinAppDir = $PSScriptRoot
$RepoRoot = Split-Path -Parent $WinAppDir

# ---- preflight ----
foreach ($required in @("shim.js", "package.json", "config.example.js", ".node-version")) {
    if (-not (Test-Path (Join-Path $RepoRoot $required))) {
        throw "Missing $required at repo root. Run from a full checkout."
    }
}
if (-not (Test-Path (Join-Path $RepoRoot "node_modules"))) {
    throw "node_modules is empty. Run 'npm install' at the repo root first."
}

$Version = (Get-Content (Join-Path $RepoRoot "package.json") -Raw | ConvertFrom-Json).version
$NodeVersion = (Get-Content (Join-Path $RepoRoot ".node-version") -Raw).Trim()
$Name = "JellyfinMPVPlay-Windows-Tray-v$Version"
$AppDir = Join-Path $RepoRoot "build\$Name"
$CacheDir = Join-Path $RepoRoot "build\node-cache"

Write-Host "Building $Name (Node $NodeVersion)"

# ---- Node.js runtime (pinned by .node-version, same as the macOS/Linux builds) ----
New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null
$NodeZip = Join-Path $CacheDir "node-v$NodeVersion-win-x64.zip"
if (-not (Test-Path $NodeZip)) {
    Write-Host "Downloading Node.js $NodeVersion..."
    Invoke-WebRequest -Uri "https://nodejs.org/dist/v$NodeVersion/node-v$NodeVersion-win-x64.zip" -OutFile $NodeZip
}

# Verify against the published checksums every run (not just fresh downloads:
# a corrupted or poisoned cached zip must not ship), like macapp/build.sh.
$Shasums = Join-Path $CacheDir "SHASUMS256.txt"
if (-not (Test-Path $Shasums)) {
    Invoke-WebRequest -Uri "https://nodejs.org/dist/v$NodeVersion/SHASUMS256.txt" -OutFile $Shasums
}
# Select-String objects stringify as file:line:content; use .Line for the raw line.
$Match = Select-String -Path $Shasums -Pattern "node-v$NodeVersion-win-x64\.zip" | Select-Object -First 1
if (-not $Match) {
    throw "node-v$NodeVersion-win-x64.zip not listed in SHASUMS256.txt"
}
$Expected = ($Match.Line -split "\s+")[0].Trim()
$Actual = (Get-FileHash -Algorithm SHA256 $NodeZip).Hash.ToLower()
if ($Actual -ne $Expected.ToLower()) {
    throw "SHA256 mismatch for $NodeZip (expected $Expected, got $Actual)."
}
Write-Host "Node.js checksum verified."

# ---- assemble ----
if (Test-Path $AppDir) {
    Remove-Item -Recurse -Force $AppDir
}
New-Item -ItemType Directory -Force -Path $AppDir | Out-Null

Write-Host "Publishing the tray app (self-contained win-x64)..."
dotnet publish (Join-Path $WinAppDir "JellyfinMpvPlay.csproj") -c Release -r win-x64 --self-contained -o $AppDir -p:Version=$Version
if ($LASTEXITCODE -ne 0) {
    throw "dotnet publish failed."
}

Write-Host "Copying shim, config template, node_modules..."
Copy-Item (Join-Path $RepoRoot "shim.js") $AppDir
Copy-Item (Join-Path $RepoRoot "package.json") $AppDir
Copy-Item (Join-Path $RepoRoot "config.example.js") $AppDir
Copy-Item -Recurse (Join-Path $RepoRoot "node_modules") (Join-Path $AppDir "node_modules")
Copy-Item (Join-Path $RepoRoot "windows\launch.bat") $AppDir
Copy-Item (Join-Path $RepoRoot "windows\encrypt-config.js") $AppDir

Write-Host "Extracting Node.js runtime..."
$NodeExtract = Join-Path $CacheDir "node-v$NodeVersion-win-x64"
if (-not (Test-Path (Join-Path $NodeExtract "node.exe"))) {
    Expand-Archive -Path $NodeZip -DestinationPath $CacheDir -Force
}
New-Item -ItemType Directory -Force -Path (Join-Path $AppDir "node") | Out-Null
Copy-Item (Join-Path $NodeExtract "node.exe") (Join-Path $AppDir "node")
# Current Node win-x64 zips ship no DLLs; kept as forward-compat for dists that do.
$nodeDlls = Get-ChildItem (Join-Path $NodeExtract "*.dll") -ErrorAction SilentlyContinue
if ($nodeDlls) {
    $nodeDlls | Copy-Item -Destination (Join-Path $AppDir "node")
}

Write-Host "Bundle ready: $AppDir"

# ---- package ----
if ($Package) {
    $Zip = Join-Path $RepoRoot "build\$Name.zip"
    if (Test-Path $Zip) {
        Remove-Item -Force $Zip
    }
    Compress-Archive -Path $AppDir -DestinationPath $Zip
    Write-Host "Wrote $Zip"
}

# ---- installer ----
if ($Installer) {
    $iscc = Get-Command iscc -ErrorAction SilentlyContinue
    if ($iscc) {
        $isccPath = $iscc.Source
    } else {
        # Chocolatey's Inno Setup lands here but is not always on PATH in-session.
        $candidate = "C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
        if (Test-Path $candidate) {
            $isccPath = $candidate
        } else {
            throw "iscc not found. Install Inno Setup 6 (https://jrsoftware.org/isinfo.php) or drop -Installer."
        }
    }
    & $isccPath `
        "/DAppDir=$AppDir" `
        "/DAppVersion=$Version" `
        (Join-Path $WinAppDir "installer.iss")
    if ($LASTEXITCODE -ne 0) {
        throw "iscc failed."
    }
    Write-Host "Wrote build\JellyfinMPVPlay-Windows-Tray-Setup-v$Version.exe"
}
