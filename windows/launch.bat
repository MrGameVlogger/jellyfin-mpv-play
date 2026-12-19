@echo off
setlocal DisableDelayedExpansion

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
set "CONFIG_FILE=%SCRIPT_DIR%\config.js"
set "EXAMPLE_CONFIG=%SCRIPT_DIR%\config.example.js"

:: Accept config file as first argument (e.g., launch.bat config.work.js).
:: A leading -- marks a launcher flag, not a config file. Statements are
:: unblocked (goto flow) so %ARG1% expands at execution time and no delayed
:: expansion is needed — delayed expansion ate '!' inside path expansions.
if "%~1"=="" goto args_done
set "ARG1=%~1"
if "%ARG1:~0,2%"=="--" goto args_done
if exist "%SCRIPT_DIR%\%~1" (
    set "CONFIG_FILE=%SCRIPT_DIR%\%~1"
) else (
    set "CONFIG_FILE=%~1"
)
shift
:args_done

if not exist "%CONFIG_FILE%" (
    if exist "%EXAMPLE_CONFIG%" (
        copy "%EXAMPLE_CONFIG%" "%CONFIG_FILE%" >nul
        if errorlevel 1 (
            echo ERROR: Failed to create config.js >&2
            pause
            exit /b 1
        )
        echo First run: created config.js from config.example.js
        echo Please edit "%CONFIG_FILE%" with your Jellyfin server details and MPV path, then run this again.
        pause
        exit /b 0
    ) else (
        echo ERROR: config.example.js not found. Bundle may be corrupted. >&2
        pause
        exit /b 1
    )
)

set "NODE_BIN=%SCRIPT_DIR%\node\node.exe"
if not exist "%NODE_BIN%" (
    echo ERROR: Bundled Node.js not found at "%NODE_BIN%" >&2
    echo Bundle may be corrupted. Please re-download. >&2
    pause
    exit /b 1
)

if not exist "%SCRIPT_DIR%\shim.js" (
    echo ERROR: shim.js not found in "%SCRIPT_DIR%" >&2
    echo Bundle may be corrupted. Please re-download. >&2
    pause
    exit /b 1
)

:: Resolve MPV path: prefer configured mpvPath, fall back to PATH
set "MPV_PATH="
set "MPV_CONFIG="
for /f "usebackq delims=" %%P in (`^""%NODE_BIN%" -e "try { const c=require(process.argv[1]); process.stdout.write(c.mpvPath||''); } catch(e) { process.exit(2) }" "%CONFIG_FILE%" 2^>nul^"`) do set "MPV_CONFIG=%%P"

if not defined MPV_CONFIG goto mpv_path_done
if exist "%MPV_CONFIG%" (
    set "MPV_PATH=%MPV_CONFIG%"
    goto mpv_path_done
)
if exist "%SCRIPT_DIR%\%MPV_CONFIG%" (
    set "MPV_PATH=%SCRIPT_DIR%\%MPV_CONFIG%"
    goto mpv_path_done
)
:: A bare name (no path separator) is a PATH lookup request - the example
:: config endorses "or just 'mpv' if in PATH" and launch.sh resolves names
:: the same way. Only real paths that do not exist are a hard error (#526).
echo "%MPV_CONFIG%" | findstr /C:"\" /C:"/" >nul
if not errorlevel 1 goto mpv_config_missing
for /f "delims=" %%P in ('where "%MPV_CONFIG%" 2^>nul') do if not defined MPV_PATH set "MPV_PATH=%%P"
if defined MPV_PATH goto mpv_path_done
:mpv_config_missing
echo ERROR: Configured mpvPath not found: "%MPV_CONFIG%" >&2
echo Fix mpvPath in config.js, or clear it to use PATH. >&2
pause
exit /b 1
:mpv_path_done

if not defined MPV_PATH (
    for /f "delims=" %%P in ('where mpv 2^>nul') do if not defined MPV_PATH set "MPV_PATH=%%P"
)

if not defined MPV_PATH (
    echo ERROR: mpv not found. >&2
    if defined MPV_CONFIG echo Configured path not found: "%MPV_CONFIG%" >&2
    echo Download MPV from https://mpv.io/installation and either: >&2
    echo   - Add it to your PATH, or >&2
    echo   - Set mpvPath in config.js to the full path of mpv.exe >&2
    pause
    exit /b 1
)

if not exist "%MPV_PATH%" (
    echo ERROR: MPV executable not found: "%MPV_PATH%" >&2
    pause
    exit /b 1
)

set "JELLYFIN_MPV_PATH=%MPV_PATH%"

:: Headless if: --headless flag as first arg, or headless:true in config.
:: Read config with node (like launch.sh) so commented-out options can't match
:: a findstr pattern.
set "IS_HEADLESS=false"
if "%~1"=="--headless" set "IS_HEADLESS=true"
if "%IS_HEADLESS%"=="false" (
    "%NODE_BIN%" -e "const c=require(process.argv[1]); process.exit(c.headless?0:1);" "%CONFIG_FILE%" >nul 2>nul
    if not errorlevel 1 set "IS_HEADLESS=true"
)

if not "%IS_HEADLESS%"=="true" goto not_headless
for %%i in ("%CONFIG_FILE%") do set "CONFIG_BASE=%%~ni"
echo Running headless. Logs: %SCRIPT_DIR%\data\shim-%CONFIG_BASE%*.log
:: %* still contains the original arguments (shift does not affect it) -
:: shim.js uses the first non-flag argument as the config, which is the
:: explicit one passed first below, so the duplicate is harmless.
start "" /B "%NODE_BIN%" "%SCRIPT_DIR%\shim.js" "%CONFIG_FILE%" %*
exit /b 0
:not_headless

"%NODE_BIN%" "%SCRIPT_DIR%\shim.js" "%CONFIG_FILE%" %*
if errorlevel 1 (
    echo.
    echo Shim exited with an error.
    pause
)

endlocal
