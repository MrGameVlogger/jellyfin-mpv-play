# Windows tray app design

This document specifies the Windows 11 GUI app for Jellyfin MPV Play. It mirrors the macOS menubar app (`macapp/`) and the Linux tray app (`linuxapp/src/`) feature for feature. The implementation lives in this directory and is referenced as `winapp/` throughout.

Windows has no menu bar. The platform equivalent is the system tray (notification area), so this app is a tray app with the same controls the macOS app puts in its status menu.

## Goals

- Full parity with the macOS and Linux apps: tray menu with live playback state, setup wizard, Settings window, log viewer, notifications, About, Help, crash restart, multi-config.
- Windows 11 look and behavior: toast notifications, theme-aware windows, Start with Windows, per-user installer.
- No runtime dependencies for the user beyond mpv. The bundle carries its own Node.js runtime (same pin as every other bundle) and its own .NET runtime (self-contained publish).
- Config secrets stay interoperable. Values encrypted by this app must decrypt in `shim.js`, and values encrypted by `windows/encrypt-config.js`, `macapp`, or `linuxapp` must decrypt here.

## Non-goals

- No global hotkeys. The macOS key equivalents are menu accelerators, and the Linux app has none. The mpv window keeps its own key bindings.
- No auto-update. No other platform has one.
- No MSIX or Store packaging in v1. Portable zip plus Inno Setup installer.
- No running of two configs at once from the tray app. One app instance manages one active config, switchable in Settings. This matches the macOS and Linux apps. Running `shim.js` directly stays available for exotic setups.

## Stack

- C# on .NET 10 (LTS), WPF for windows, WinForms `NotifyIcon` for the tray icon and menu. Both frameworks ship with the Windows Desktop SDK, so the app has zero NuGet dependencies.
- `EnableWindowsTargeting` is set in the project file so the maintainer can compile-check the app from macOS (`dotnet build` works there; runtime testing happens on Windows).
- Windows 10 1809 or later is implied by .NET 10 support. The design targets Windows 11 visuals (Segoe UI, toast notifications, light and dark theme).

## Project layout

```
winapp/
├── DESIGN.md                  this document
├── JellyfinMpvPlay.csproj     WPF + WinForms, self-contained publish, app icon
├── app.manifest               per-monitor DPI awareness, Windows 10/11 compat
├── App.xaml / App.xaml.cs     entry point, single-instance guard, window wiring
├── Core/
│   ├── ConfigParser.cs        config.js parsing and writing, paths, Test Connection
│   ├── Fernet.cs              AES-128-CBC + HMAC-SHA256 tokens (enc: values)
│   ├── NodeProcessManager.cs  shim child process, log-line contract, mpv IPC
│   └── Notifications.cs       toast wrapper (NotifyIcon balloon)
├── Tray/
│   └── TrayController.cs      tray icon, context menu, state rendering
├── Windows/
│   ├── SetupWizardWindow.*    5-step first-run wizard
│   ├── SettingsWindow.*       all config options, config file picker
│   ├── LogViewerWindow.*      live log with color coding
│   ├── AboutWindow.*          version, links
│   └── HelpWindow.*           static help
├── Assets/
│   ├── app.ico                multi-size icon (16/32/48/256) from images/icon.svg
│   ├── icon-light.png         256 px logo for About (light theme)
│   └── icon-dark.png          256 px logo for About (dark theme)
├── InteropCheck/              console tool for the Fernet interop test
├── build.ps1                  local and CI build script
├── installer.iss              Inno Setup script
└── .gitignore                 bin/, obj/, publish output
```

## File layout on disk

Two locations. The bundle directory is read-only application content. The app data directory holds user data and runtime state.

Bundle directory (where the user unzips or installs):

```
JellyfinMpvPlay.exe            the tray app (self-contained .NET publish)
shim.js, package.json, config.example.js
node_modules/
node/node.exe (+ Node DLLs)    pinned by ../.node-version
launch.bat, encrypt-config.js  the existing CLI tools, unchanged
```

App data directory: `%APPDATA%\JellyfinMpvPlay\`

```
config.js, config.<name>.js    user data, seeded once from config.example.js
settings.json                  {"selectedConfigFile": "config.js"}
shim.js, package.json          managed, overwritten from the bundle on every start
node_modules/                  not needed here: NODE_PATH points at the bundle's
data/                          shim state: tokens, playback positions, per-run logs
```

Managed files follow the macOS `setupApplicationSupport()` rule: `shim.js`, `package.json`, and `config.example.js` are overwritten from the bundle at every start so app updates take effect. `config.js` is never overwritten after first creation. Node resolves the shim's dependencies through `NODE_PATH` set to the bundle's `node_modules` (the macOS approach), so no junction or copy is needed.

The active config file is `settings.json:selectedConfigFile`, default `config.js`. The user can also pass a config file as the first command-line argument (`JellyfinMpvPlay.exe config.work.js`), which sets and persists the selection.

## Tray icon and menu

### Icon states

The tray icon is drawn at runtime with GDI+ (filled circle plus glyph), one icon per state. This matches the macOS SF Symbol and Linux theme-symbolic approach: a status glyph, not the brand logo.

| State                        | Icon                               | Tooltip                                |
| ---------------------------- | ---------------------------------- | -------------------------------------- |
| Playing                      | orange circle, white play triangle | `Jellyfin MPV Play — <title>`          |
| Paused                       | orange circle, white pause bars    | `Jellyfin MPV Play — Paused — <title>` |
| Connected, idle              | green circle, white check mark     | `Jellyfin MPV Play — Connected`        |
| Playing status without title | orange circle, white play triangle | `Jellyfin MPV Play — Playing`          |
| Disconnected                 | gray ring                          | `Jellyfin MPV Play — Disconnected`     |

The now-playing label in the menu and the tooltip use the same strings as macOS: the title alone, or `Paused — <title>` when paused. A new title resets the paused flag.

### Menu

Top to bottom. Enabled state follows the macOS `autoenablesItems = false` pattern: playback items are enabled only while something is playing.

1. `Not playing` (disabled label; becomes the now-playing title)
2. separator
3. `Pause` (title flips to `Resume` when paused)
4. `Stop`
5. `Copy Now Playing`
6. separator
7. `Show Logs`
8. `Copy Log to Clipboard`
9. `Settings…`
10. `About Jellyfin MPV Play`
11. `Help`
12. separator
13. `Start with Windows` (checked state, registry based)
14. `Open Config File`
15. `Open App Folder`
16. separator
17. `Restart`
18. separator
19. `Quit Jellyfin MPV Play`

Actions:

- `Pause` sends `{"command": ["cycle", "pause"]}` to mpv over the named pipe (bypasses the shim, same as macOS and Linux).
- `Stop` sends `{"command": ["quit"]}` to mpv, clears now-playing state, and holds a 15 second gate so stale log lines cannot corrupt state.
- `Restart` stops the shim and starts it again.
- `Quit` confirms while playing (`Quit while MPV is still playing?` / `Playback will stop and MPV will close.` with Cancel and Quit), then stops the shim with a 5 second force-quit safety net.
- `Open Config File` opens the active config in the default editor (Notepad fallback). `Open App Folder` opens Explorer at the app data directory.

### Single instance

A named mutex (`Local\JellyfinMpvPlay-Tray`) guards against a second launch. The second instance shows a message box ("Jellyfin MPV Play is already running. Check the system tray.") and exits. This is a deliberate deviation from macOS and Linux, where a double launch produces two competing shim processes and two icons. Direct `shim.js` runs through `launch.bat` are unaffected.

## Windows

### Setup wizard

Same 5 steps as macOS and Linux, 520 x 440, values preserved across Back. Enter advances. Shown when `config.js` is missing or lacks `serverUrl`, `username`, or `password`.

1. Welcome. Four feature rows: Play from Jellyfin web UI, Auto-play next episode, Resume where you left off, Tray controls. Button `Get Started`.
2. Connect to Your Server. Field `Server URL:` with placeholder `http://192.168.1.100:8096`. Continue validates non-empty, trims trailing `/`, prepends `http://` when no scheme.
3. Sign In. `Username:`, `Password:` (masked), `Test Connection` button plus status label (green Connected, red Failed: HTTP N, yellow Fill in all fields). Continue validates both fields.
4. Configure MPV. `MPV Path:` (default `mpv`, resolved against PATH at spawn) with `Choose…` file picker, `Device Name:` (default `Jellyfin MPV Play`), `Device ID:` (placeholder `auto-generated`).
5. Ready to start. Four tips (tray behavior, Play on, Settings, Help). Button `Start`.

`Save and finish` writes the managed keys `serverUrl, username, password, mpvPath, deviceName, deviceId` (password as `enc:` token), merges with existing config lines, writes with a restrictive ACL (the file inherits the user profile ACL; no change needed on NTFS), and starts the shim. `Skip Setup` and closing the window do not start the shim.

### Settings

Title `Settings`, 560 x 740. Re-reads the config on every show so Cancel is a true cancel. Save restarts the shim.

Sections and fields, top to bottom:

- **Config File**: `Active config:` dropdown listing `config.js` and `config.*.js` in the app data directory, plus `Refresh`. Selection persists to `settings.json` and reloads the form.
- **Connection**: `Server URL:`, `Username:`, `Password:` (masked, Show/Hide toggle), `API Key:` (masked, tooltip explains Dashboard API Keys and token-revocation resilience, placeholder `Leave empty to use your login token`), `Test Connection` plus status label.
- **Playback**: `MPV Path:` with `Choose…`, `Device Name:`, `Device ID:` (tooltip `Leave empty to auto-generate a unique ID per config`), `IPC Socket:` (placeholder `\\.\pipe\mpv-ipc-<config>`, tooltip `MPV control socket path (max 100 characters)`), `MPV Flags:` (tooltip `Comma-separated extra mpv arguments (e.g. --hwdec=auto, --vo=gpu-next)`, comma-split on save, whitespace-split fallback).
- **Options** (two columns): `Start in fullscreen`, `Close when playback ends`, `Headless mode`, `Verbose logging`, `Redundant presence socket` (maps to `wsPresenceSocket`), and `Intro skipping:` radios `Auto-skip` / `Show prompt` / `Off`.
- **General**: `Start with Windows` checkbox (HKCU Run key).

Managed keys, all 16 shim options that belong to a UI:

```
serverUrl, username, password, apiKey, mpvPath, deviceName, deviceId,
ipcSocketPath, mpvFlags, fullscreen, autoClose, headless, autoSkipIntros,
disableSkipIntro, verbose, wsPresenceSocket
```

`wsPresenceSocket` is the one option neither existing app exposes. The Windows app adds it, checked by default.

Save validation: `Server URL` and `Username` are required (`Missing required fields` / `Server URL and Username are required.`). The password may be empty for passwordless Jellyfin accounts. Keys left empty are omitted from the file so shim defaults apply (`apiKey`, `ipcSocketPath`, `deviceId`, `mpvFlags`). Booleans are written lowercase. The write merges with existing lines so comments and unrecognized keys survive.

Intro skipping radio mapping matches the other apps: Auto-skip sets `autoSkipIntros: true` and `disableSkipIntro: false`; Off sets `disableSkipIntro: true`; Show prompt sets both false.

### Secret round-trip rule

All three platform settings windows (macOS, Linux, Windows) follow one rule for secret fields. The macOS window originally re-encrypted whatever the field held, which corrupted stored `enc:` tokens on save-without-retype; the rule was defined here during the Windows port and then adopted everywhere.

- On load, values starting with `enc:` are decrypted for display (the Fernet key derives from the machine identity, same as the shim). A failed decrypt shows an empty field and the stored token is kept aside.
- On save, a field whose value is unchanged from load keeps its stored line in the file byte-for-byte (macOS and Linux drop the key from the write so the merge preserves it; Windows re-emits the normalized token). A changed value is encrypted fresh. An empty field keeps the stored value: a token that failed to decrypt (config moved between machines) is preserved, never erased. The required-field validation for the password allows this case.

### Log viewer

Title `Jellyfin MPV Play - Logs`, 700 x 500, minimum 400 x 300, monospace, read-only. Each line is prefixed with `[HH:mm:ss] ` by the viewer. Colors, first match wins:

| Color          | Markers (substring match)                           |
| -------------- | --------------------------------------------------- |
| red            | `ERROR`, `STDERR`, `FATAL`, `❌`, `⚠️`              |
| dark goldenrod | `WARNING`, `WARN`, `warn`                           |
| green          | `Connected`, `connection established`               |
| orange         | `Playing`, `Episode detected`, `File loaded by MPV` |
| default        | everything else                                     |

Buffer cap of 1000 lines. Bottom bar: `Auto-scroll` checkbox (on by default), `Clear`, `Export…` (save dialog, default name `jellyfin-mpv-play-YYYYMMDD-HHMMSS.log`). `Copy Log to Clipboard` copies the full buffer. Closing the window hides it; the instance is reused.

### About

Title `About Jellyfin MPV Play`, 420 x 350. Logo (light or dark PNG, chosen from the Windows app theme via the `AppsUseLightTheme` registry value), `Version <package.json version>`, description `A native Windows tray application for Jellyfin media playback with MPV.`, `Fork of JohnGlaus/Jellyfin_mpv_play`, `MIT License`, link buttons GitHub (MrGameVlogger/jellyfin-mpv-play), Jellyfin (jellyfin.org), MPV (mpv.io), copyright line. The version is read from the bundled `package.json`, the single version source.

### Help

Title `Help`, 560 x 520, scrollable. Sections mirror the other apps: Getting Started (5 steps ending in selecting 'Jellyfin MPV Play' from Play on), Tray Menu Controls (every menu item with a one-line description), Keyboard Shortcuts in MPV (`>`, `<`, `S`, Media Next, Media Previous), Smart Resume, Troubleshooting (4 questions: mpv not opening, device not appearing, black screen, shortcuts not working), More Info links.

## Node process management

`Core/NodeProcessManager.cs` is a port of `macapp/Sources/NodeProcessManager.swift`. All callbacks marshal to the WPF dispatcher before touching UI.

### Spawn

1. `SetupAppDataDir()` runs first (managed-file overwrite, junction, seed config).
2. Node resolution, each candidate probed with `node --version` (3 second timeout, exit 0 required):
    1. `<bundle>\node\node.exe`
    2. `node.exe` on `PATH`
    3. `%NVM_HOME%\v*\node.exe` and `%APPDATA%\nvm\v*\node.exe`, versions sorted descending
3. Command: `node.exe <appdata>\shim.js <appdata>\<selectedConfigFile>`.
4. Working directory: the app data directory (the shim writes `data/` relative to cwd).
5. Environment: inherited, plus `NODE_PATH` pointing at the bundle's `node_modules`.
6. stdout and stderr are read on background threads, assembled per line (UTF-8 lossy decode, 1 MB no-newline cap drops the buffer). stderr lines are prefixed `STDERR: ` and go through the same parser. Lines starting with `AV:` are dropped. Everything else goes to the log window and the per-run log file.

Log file: `<appdata>\data\jellyfin-mpv-play-<yyyy-MM-dd_HHmmss>Z.log`, opened per run, flushed per line, closed on stop.

### Log-line contract

Exact substring matches, in this order. These strings are frozen (pinned by `tests/log-contracts.test.mjs`) and parsed identically by all three platform apps. The state chain below is skipped while `isStoppingPlayback` is set, except the last two rows.

| Match                                                                            | Effect                                                                                            |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `WebSocket connection established`                                               | status Connected, restart budget reset, notification `Connected` / `Connected to Jellyfin server` |
| `Episode detected`                                                               | title is the text after `Episode detected: `, trimmed. Now playing, status Playing                |
| `File loaded by MPV`                                                             | if not already playing: now Playing                                                               |
| `Starting next episode: ` / `Starting previous episode: ` / `Starting episode: ` | title is the text after the matched prefix                                                        |
| `Playback paused`                                                                | paused state on                                                                                   |
| `Playback resumed`                                                               | paused state off                                                                                  |
| `No more episodes`                                                               | clears the stop gate, resets playback state                                                       |
| `Closing application` / `MPV closed` / `Process terminated`                      | clears the stop gate, resets playback state                                                       |

Error notification rule, checked before the state chain: the lowercased line contains `error` or `fatal`, or the line contains `❌` or `⚠️`. Fires a toast titled `Error` with the line truncated to 200 characters plus `…`. Throttled to one toast per 30 seconds.

`resetPlaybackState()`: not playing, not paused, no title, status Connected.

### Crash restart

On process exit while not shutting down: restart up to 5 times with delay `min(2^n, 30)` seconds (2, 4, 8, 16, 30). Each restart logs `Process exited unexpectedly (code: N). Restarting in Xs... (attempt N/5)`. The budget resets on every `WebSocket connection established`. After the fifth failure the app logs `Max restart attempts reached. Click Restart to try again.` and shows a dialog `Jellyfin MPV Play crashed` with `Open Log File` and `Dismiss`. `Restart` from the menu is the recovery path.

### Stop

Idempotent. Sets `isShuttingDown`, cancels a pending restart, terminates the child (Ctrl+C on its hidden console first so the shim can report stop and save positions, then kill after 5 seconds), drains remaining pipe output (so the final `Closing application` line resets state), resets counters, closes the log file, runs the completion callback.

### Direct mpv control

The app talks to mpv over the named pipe itself (bypassing the shim), like the other apps talk to the Unix socket. Pipe name comes from `ipcSocketPath` with the `\\.\pipe\` prefix stripped, default `mpv-ipc-<config>` (per config). Fire-and-forget writes of `{"command": [...]}` plus newline, 2 second connect timeout, all failures swallowed with a WARN log line.

## Config parsing and encryption

`Core/ConfigParser.cs` ports `macapp/Sources/ConfigParser.swift`:

- `stripComments` removes whole-line `//` comments and trailing ` //...` only when preceded by whitespace or at line start, and never inside quotes, so `https://` and `'a // b'` both survive.
- `extractValue(text, key)` anchors `(?<![A-Za-z0-9_])key:` and accepts, in order: string arrays (joined with `, `), quoted strings (unescape `\\ \' \" \n \r \t`), booleans, integers, bare URLs. Returns empty when absent.
- `buildConfig(managedKeys, managedLines, existing)` emits `module.exports = {`, the managed lines, then every existing non-blank line that is not the header, the closing brace, or a managed key. Comments and user keys pass through verbatim.
- `escapeConfigValue` escapes `\ ' \n \r \t` for single-quoted JS strings.
- `testConnection` posts `POST <url>/Users/AuthenticateByName` with the `MediaBrowser` authorization header, 10 second timeout, and returns `Connected` or `Failed: HTTP N`.

### Fernet tokens

`Core/Fernet.cs` implements the token format all three platforms share. Interoperability is a hard requirement, verified by test.

- Key material: `"<hostname>:<Environment.UserName>:jf-mpv-play"` (UTF-8), where `<hostname>` is the **canonical short form** (`Dns.GetHostName()` with any `.local` suffix stripped). Node writes `os.hostname()`/`os.userInfo().username`, Python `socket.gethostname()`/`getpass.getuser()`, each canonicalized the same way. Do not use `Environment.MachineName`: it returns a different string on some systems. Reads are forgiving: decryption tries every hostname form (short, `.local`, raw) because macOS flaps between them (`HostForms`/`CanonicalHost`).
- PBKDF2-HMAC-SHA256, salt `jf-mpv-play-config-key-v1`, 390000 iterations, 32 bytes. Bytes 0 to 15 are the HMAC signing key, bytes 16 to 31 the AES key.
- Token: `0x80`, then 8-byte big-endian unix timestamp, then 16-byte random IV, then AES-128-CBC (PKCS7) ciphertext, then HMAC-SHA256 of everything before it. Base64url with padding, prefixed `enc:`.
- `TryDecrypt` accepts any timestamp (ttl 0, like the shim) and is **fail-closed**: it returns the plaintext or `null`. (The shim's `decryptConfigValue` is the one that falls back to the input unchanged — bare values pass through by design.)

### Interop test

`InteropCheck/` is a tiny console project that links `Core/Fernet.cs` and takes the mode and value as arguments: `InteropCheck encrypt <plaintext>` or `InteropCheck decrypt <enc: token>`. It always derives the key from the live machine identity.

`tests/fernet-interop.test.mjs` runs both directions against the repo's `fernet` npm package using the derivation from `windows/encrypt-config.js`:

1. C# encrypts, Node decrypts. This is the direction that matters: secrets saved by the Settings window must be readable by the shim.
2. Node encrypts, C# decrypts. This covers loading secrets written by `encrypt-config.js` or the other platform apps.

The test skips when `dotnet` is not on PATH, so `npm test` stays green on machines without the SDK. The CI windows job runs it unskipped.

## Notifications

`Core/Notifications.cs` wraps `NotifyIcon.ShowBalloonTip`. On Windows 10 and 11 this renders as a toast and lands in Action Center. Two triggers only, matching macOS and Linux:

1. Error lines (see the log-line contract), throttled to one per 30 seconds.
2. `Connected` / `Connected to Jellyfin server` on every `WebSocket connection established`, no throttle.

No other notification paths.

## Start with Windows

The `Start with Windows` menu item and Settings checkbox write or remove an HKCU `Software\Microsoft\Windows\CurrentVersion\Run` value named `JellyfinMpvPlay` holding the quoted path to the exe. Checked state is read on every menu open. No admin rights needed.

On launch the app re-points an existing value at the running exe, so an upgrade from portable to installed (or a moved install folder) keeps autostart on the current copy instead of the old one. The copy you run owns autostart, which is what the checkbox writes anyway. A removed value stays removed.

## Packaging and CI

### build.ps1

Parameters: `-Package` (produce the zip), `-Installer` (compile `installer.iss` with ISCC when available), `-Arch x64` (arm64 reserved, not built yet).

1. Preflight: `shim.js`, `package.json`, `config.example.js`, `.node-version`, populated `node_modules` at the repo root.
2. Read the Node pin from `.node-version`, download `node-v<VER>-win-x64.zip` from nodejs.org, verify the SHA-256 against the published `SHASUMS256.txt` (same verification as the macOS and Linux build scripts), extract `node.exe` plus DLLs into `build/winapp/node/`, strip npm and corepack.
3. `dotnet publish winapp -c Release -r win-x64 --self-contained -o build/winapp`.
4. Copy `shim.js`, `package.json`, `config.example.js`, `node_modules`, `windows/launch.bat`, `windows/encrypt-config.js` into the output.
5. `-Package` zips the folder as `JellyfinMPVPlay-Windows-Tray-v<package.json version>.zip`.
6. `-Installer` runs `iscc installer.iss`, producing `JellyfinMPVPlay-Windows-Tray-Setup-v<version>.exe`.

Local builds do not install anywhere. The zip layout is the runnable app; the user can unzip and run `JellyfinMpvPlay.exe` from any folder.

### Installer

Inno Setup script, per-user install (no UAC): default directory `{localappdata}\Programs\Jellyfin MPV Play`, Start Menu shortcut, optional desktop icon, optional Start with Windows (writes the same Run key), uninstaller that removes the app directory and the Run key. The installer runs the app after install when the user leaves the checkbox set. Existing config in `%APPDATA%\JellyfinMpvPlay` is never touched by install or uninstall.

### CI

The `build-windows` job in `.github/workflows/build.yml` gains, after the existing headless bundle steps:

1. `actions/setup-dotnet` with `10.0.x`.
2. `node --test tests/fernet-interop.test.mjs` (unskipped on Windows).
3. `winapp/build.ps1 -Package -Installer` (chocolatey provides Inno Setup on `windows-latest`).
4. Upload `JellyfinMPVPlay-Windows-Tray-v*.zip` and `JellyfinMPVPlay-Windows-Tray-Setup-v*.exe` as artifacts.

The release job's Downloads table gains two rows: `Windows (tray app)` and `Windows (tray app, installer)`. The CLI bundle (`launch.bat`) ships as `JellyfinMPVPlay-Windows-Headless-v*.zip`, named in parallel with `Linux-Headless` so a bare platform name never hides which variant it is.

## Tests

Added to `npm test` (static checks, same style as the existing suites):

- `tests/log-contracts.test.mjs` extends to assert the contract strings and the `STDERR: ` prefix appear in `winapp/Core/NodeProcessManager.cs`, so a shim log-line change fails the suite until all three apps are updated.
- `tests/config.test.mjs` extends to assert the Windows Settings window manages all 16 documented config keys, `wsPresenceSocket` included.
- `tests/fernet-interop.test.mjs` as described above.

## Manual test checklist (Windows 11)

The runnable form of this checklist lives in `winapp/TEST-PLAN.md` (step IDs T01-T23,
evidence commands, report format). `winapp/tests/smoke.ps1` automates the
evidence collection for the AUTO steps.

1. Unzip the tray bundle, run `JellyfinMpvPlay.exe`. The setup wizard appears.
2. Complete the wizard including Test Connection. The shim starts, the tray icon turns green, a `Connected` toast appears.
3. From the jellyfin-web Play on menu, play an episode. The icon turns orange, the tooltip and menu label show `Series - SxEp - Name`.
4. Pause from the tray. The icon shows pause, the label shows `Paused — ...`, the menu item reads `Resume`. Resume works.
5. Let an episode end. The next episode starts and the label updates.
6. Stop from the tray. mpv closes, state resets to Connected.
7. Settings: change a value, Save. The shim restarts and keeps the connection. Reopen Settings, confirm the password loaded back correctly (round-trip rule) and that a save without edits does not corrupt it.
8. Multi-config: create `config.work.js` via the Settings config picker or by copying, switch to it, confirm a separate session appears in Jellyfin.
9. Log viewer: colors, auto-scroll, Export, Copy Log to Clipboard.
10. Error path: stop the Jellyfin server. After reconnect attempts fail, no crash. Restart it, confirm the `Connected` toast and green icon.
11. Crash path: kill `node.exe` from Task Manager five times, confirm 2/4/8/16/30 second restarts and the crash dialog after the fifth.
12. Quit while playing shows the confirmation dialog.
13. Start with Windows: enable, sign out and in, confirm the tray icon appears without a wizard.
14. Installer: run the setup exe, confirm Start Menu entry, launch, uninstall, confirm config in `%APPDATA%` survived.
15. mpv controls from the tray while playing (`Pause`, `Stop`) over the named pipe.

## Known gotchas

- **Machine-bound secrets.** The Fernet key derives from `hostname:username`. Config files copied to another machine keep their `enc:` values, which will not decrypt there. The Settings window shows empty fields for those and keeps the tokens untouched. This matches macOS and Linux.
- **Hostname source.** The key material must use `Dns.GetHostName()`, never `Environment.MachineName` (they can differ), and the hostname is canonicalized to its short form on write. The interop test proved the macOS `.local` flap changes the raw string; since v1.19.3 that flap is harmless on read because decryption tries every hostname form, but the writer rule stays strict so tokens match across implementations.
- **`Process terminated` collision.** The state contract matches the literal `Process terminated`, which the app itself also logs on a clean stop. The macOS app has the same overlap and resets state twice, harmlessly. The Windows app keeps the string in its own logs for parity in the log file and accepts the double reset.
- **Named pipe naming.** `ipcSocketPath` in config.js holds the full `\\.\pipe\mpv-ipc` form because the shim needs it. The .NET pipe client takes the bare name, so the app strips the prefix.
- **Self-contained publish size.** The zip is around 70 MB because it carries both the .NET and Node runtimes. That is the price of zero-install operation, consistent with the macOS and Linux bundles carrying Node.
- **XAML and WPF cannot render the repo SVGs.** The About window uses committed PNG exports. The tray icon is drawn at runtime.
