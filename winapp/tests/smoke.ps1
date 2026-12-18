# Evidence collection for the Windows tray app test plan (winapp/TEST-PLAN.md).
#
#   .\smoke.ps1 -Check       snapshot of current state (T01, T06, T12, T14, T20)
#   .\smoke.ps1 -CrashTest   kill the shim once, verify the restart (T16)
#
# Prints PASS/FAIL per assertion, exits non-zero if any assertion fails.
# Attach the full output to the test report.

param(
    [switch]$Check,
    [switch]$CrashTest,
    [int]$TimeoutSec = 20
)

$ErrorActionPreference = "SilentlyContinue"
$script:failures = 0

function Assert($name, $condition, $detail) {
    if ($condition) {
        Write-Host "[PASS] $name"
    } else {
        Write-Host "[FAIL] $name"
        if ($detail) { Write-Host "       $detail" }
        $script:failures++
    }
}

function AppData { Join-Path $env:APPDATA "JellyfinMpvPlay" }

function LatestLog {
    Get-ChildItem (Join-Path (AppData) "data\jellyfin-mpv-play-*.log") |
        Sort-Object LastWriteTime | Select-Object -Last 1
}

if (-not $Check -and -not $CrashTest) {
    $Check = $true
    Write-Host "No mode given; running -Check."
}

if ($Check) {
    Write-Host "=== state check ==="

    $app = Get-Process JellyfinMpvPlay -ErrorAction SilentlyContinue
    Assert "T01 app process running" ($null -ne $app) "JellyfinMpvPlay.exe not found"

    $node = Get-Process node -ErrorAction SilentlyContinue
    Assert "T01 shim process running" ($null -ne $node) "node.exe not found (shim not started)"

    $config = Join-Path (AppData) "config.js"
    Assert "T06 config.js exists" (Test-Path $config) $config

    if (Test-Path $config) {
        $text = Get-Content $config -Raw
        Assert "T06 password is Fernet-encrypted" ($text -match "password:\s*'enc:") "password line is missing or not enc:"
        Assert "T06 serverUrl set" ($text -match "serverUrl:\s*'https?://") "serverUrl missing or malformed"
        Assert "T06 username set" ($text -match "username:\s*'.+'") "username missing"
    }

    $log = LatestLog
    Assert "T06 a run log exists" ($null -ne $log) (Join-Path (AppData) "data")
    if ($log) {
        Write-Host "       latest log: $($log.FullName)"
        $tail = Get-Content $log.FullName -Tail 2000
        $connected = $tail | Select-String "WebSocket connection established"
        Assert "T06/18 log shows a server connection" ($null -ne $connected) "no 'WebSocket connection established' in the log tail"
        $authError = $tail | Select-String "Authentication Failed" | Select-Object -First 1
        Assert "T06 no auth failures logged" ($null -eq $authError) "$authError"
    }

    # Evidence, not assertions (state depends on what is currently playing).
    $pipes = Get-ChildItem "\\.\pipe\" | Where-Object { $_.Name -like "*mpv*" }
    if ($pipes) {
        Write-Host "[INFO] T11 mpv pipe present: $($pipes.Name -join ', ')"
    } else {
        Write-Host "[INFO] T11 no mpv pipe right now (expected when nothing is playing)"
    }

    $run = Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
    if ($run.JellyfinMpvPlay) {
        Write-Host "[INFO] T20 Start with Windows enabled: $($run.JellyfinMpvPlay)"
    } else {
        Write-Host "[INFO] T20 Start with Windows not enabled"
    }

    $cmdLine = (Get-CimInstance Win32_Process -Filter "Name='node.exe'").CommandLine
    Write-Host "[INFO] T14 shim command line: $cmdLine"
}

if ($CrashTest) {
    Write-Host "=== crash restart test (T16) ==="

    $before = Get-Process node -ErrorAction SilentlyContinue
    if (-not $before) {
        Assert "T16 shim running before the kill" $false "node.exe not found; start the app first"
    } else {
        $log = LatestLog
        $startOffset = (Get-Content $log.FullName | Measure-Object -Line).Lines

        Write-Host "       killing node.exe (PID $($before.Id))..."
        Stop-Process -Id $before.Id -Force

        $deadline = (Get-Date).AddSeconds($TimeoutSec)
        $restartLogged = $false
        $nodeBack = $false
        while ((Get-Date) -lt $deadline) {
            $newLines = Get-Content $log.FullName | Select-Object -Skip $startOffset
            if ($newLines | Select-String "Process exited unexpectedly") { $restartLogged = $true }
            if (Get-Process node -ErrorAction SilentlyContinue) { $nodeBack = $true }
            if ($restartLogged -and $nodeBack) { break }
            Start-Sleep -Milliseconds 500
        }

        Assert "T16 restart was logged" $restartLogged "no 'Process exited unexpectedly' line appeared within ${TimeoutSec}s"
        Assert "T16 shim came back" $nodeBack "node.exe did not return within ${TimeoutSec}s"

        $newLines = Get-Content $log.FullName | Select-Object -Skip $startOffset
        $attempt = $newLines | Select-String "attempt 1/5" | Select-Object -First 1
        Assert "T17 restart attempt is numbered (1/5)" ($null -ne $attempt) "no 'attempt 1/5' in the log"
    }
}

Write-Host ""
if ($script:failures -gt 0) {
    Write-Host "RESULT: $script:failures assertion(s) FAILED"
    exit 1
}
Write-Host "RESULT: all assertions passed"
exit 0
