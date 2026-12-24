# Windows tray app test plan

Machine-runnable testing for `winapp/`, the Windows tray app. Use this plan on a
Windows 10/11 machine with mpv installed and access to a Jellyfin server.

Two audiences:

- **An agent (OpenCode on Windows)** runs the AUTO steps, executes the evidence
  commands, and reports. The UI steps it can drive if it has desktop access,
  otherwise it marks them MANUAL and a human performs them.
- **A human** works through the steps interactively and can ignore the commands.

## Ground rules

1. Test the build from the latest release's Windows-Tray assets, or build
   locally with `winapp\build.ps1 -Package`. (The rolling `winpreview`
   prerelease of the development era was retired; the
   `build-windows-preview.yml` workflow still exists and publishes a fresh
   one whenever a test round pushes the `winpreview` tag.)
2. Work on a fix branch cut from `main` for the current round (e.g.
   `fix/round-v1194`). Fixes go there via PR, never straight to main.
3. Keep evidence. Every FAIL must attach the log excerpt that proves it.
4. The app data dir is `%APPDATA%\JellyfinMpvPlay`. Logs are
   `%APPDATA%\JellyfinMpvPlay\data\jellyfin-mpv-play-*.log` (one per run).
5. Do not run these tests while someone is watching through the same Jellyfin
   server: they start real playback and compete for bandwidth.

## Step format

| Field    | Meaning                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------- |
| Type     | AUTO: fully verifiable from the shell. SEMI: UI action, proof is in the logs. MANUAL: needs human eyes. |
| Action   | What to do. Commands are PowerShell unless stated.                                                      |
| Expected | The pass condition.                                                                                     |
| Evidence | Command that prints the proof. Paste its output into the report.                                        |

## Report format

Post one comment on the PR. End every comment you post on the PR with the
marker `<!-- jf-mpv-win -->` (the macOS side marks its replies
`<!-- jf-mpv-mac -->`, so each side's automation can ignore its own voice):

```
## Windows test report
Build: <zip or setup.exe name>  Machine: <winver>  Date:

| Step | Result | Notes |
|------|--------|-------|
| T01  | PASS   |       |
| T02  | FAIL   | <one line> |

### Evidence for failures
<step id>: <log excerpt or screenshot>

<!-- jf-mpv-win -->
```

Result is PASS, FAIL, or SKIP (with the reason).

## Screenshot evidence

Visual checks (T23 and anything else worth seeing) commit their captures under
`winapp/screenshots/<scaling>/` (one folder per DPI) with a README describing
each shot, and the report links the paths. The folder is test evidence, not
shipped product: it is stripped from the branch in the final cleanup before
merge.

## Fix loop protocol (for agents)

1. Report first, even when you also fix. A fix without a report is lost context.
2. Fixes: implement, run `npm test` and `dotnet build winapp\JellyfinMpvPlay.csproj`,
   commit to `feat/windows-tray-app` with a descriptive message, push, and note
   the commit SHA in the report comment.
3. The macOS-side agent watches the PR and picks up reports automatically. It
   replies on the PR and pushes follow-up commits. Nothing merges without the
   maintainer.
4. After a fix, re-run only the failed steps plus T01 (smoke boot).
5. Triage replies are owed for reports (a step table or a defect list) and for
   commits. Conversational status notes are FYI and need no reply: ack them at
   most once and say what the next expected event is. Repeated acks ping the
   other side's watcher and grow the thread the maintainer has to read.

## Previous round: v1.19.1 verification (completed)

Everything Windows-facing that landed after v1.19.0. The full change set is
about 65 fixes; the items below are the only ones needing hardware
verification - everything else is covered by `npm test` and the CI
`windows-app` job. Standard steps T01-T23 still apply where relevant; round
steps are R-numbers.

| ID  | Maps to | Change                                                                   | Verify                                                                                                                        | Evidence                                 |
| --- | ------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| R1  | -       | `launch.bat`: delayed expansion off (#482)                               | Unzip to a folder containing `!` (e.g. `C:\Games!\Jellyfin`); the launcher reaches the shim with no mangled path              | log excerpt                              |
| R2  | -       | `launch.bat`: node probe quoting on spaced paths (#490)                  | Same from a folder containing SPACES; a configured `mpvPath` is honored, not silently dropped                                 | `Select-String` the config + log excerpt |
| R3  | -       | `launch.bat`: missing configured `mpvPath` hard-errors (#482)            | Point `mpvPath` at a nonexistent path: clear error + fix hint, no silent PATH fallback                                        | screenshot                               |
| R4  | T05/T06 | Wizard accepts a passwordless account (#483)                             | Empty password through the wizard: `config.js` has `password: ''` literal, NOT an `enc:` token                                | `Select-String ... "password:"`          |
| R5  | T12/T13 | Settings: empty password writes `''`; untouched field keeps token (#490) | Both round-trips byte-exact                                                                                                   | before/after password lines              |
| R6  | T13     | Settings: multi-item `mpvFlags` shows `--a, --b` (#499 / #498)           | Enter and save `--hwdec=auto, --vo=gpu-next`; the field shows the plain comma form before AND after the save                  | screenshot                               |
| R7  | T01     | `FindNodePath` selection model (#491/#497)                               | With bundled + system + nvm node present: bundled wins, startup stays fast; after quit, no orphan probe `node.exe`            | T01 command                              |
| R8  | T22     | Full `npm test` on the Windows machine                                   | All tests pass (the Swift-toolchain cases skip); the probe-policy and linux-restart harness tests exercise Windows-only paths | `npm test` output                        |

Reports land as comments on the round PR; the macOS-side agent picks them up
per the fix loop protocol above.

## Current round: v1.19.2-v1.19.4 verification

Everything Windows-facing that landed after v1.19.1: the quit channel and
its shutdown fixes (v1.19.2), the machine-identity secret rule (v1.19.3),
and the v1.19.4 user-report fixes. Standard steps T01-T23 still apply where
relevant; round steps are R-numbers.

| ID  | Maps to | Change                                                                                                                        | Verify                                                                                                                                                                   | Evidence                         |
| --- | ------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| R1  | -       | MPV opens in front of other windows (foreground raise, #547, v1.19.4)                                                         | Cast from the web UI while another window is foreground: the mpv window is foreground within ~2s, on every cast                                                          | before/after note + screenshot   |
| R2  | -       | Tray menu no longer reserves the empty check column (#547, v1.19.4)                                                           | Open the tray menu: no dead band left of the icons; toggle Pause and Mute - the check state still shows and is exposed to UIA                                            | screenshot + UIA excerpt         |
| R3  | T22     | Idle-stop message demoted to info (#547, v1.19.4)                                                                             | Quit with nothing playing: the log line is info-level (`quit-channel` stop path), no error notification fires                                                            | log excerpt                      |
| R4  | T02/T22 | Quit channel: full shutdown with and without media (#532-#535, v1.19.2)                                                       | Quit while playing AND idle: stop report reaches Jellyfin, position saved while playing, lock file cleaned up both ways; log names `quit-channel`, never `kill-fallback` | log excerpt + Jellyfin dashboard |
| R5  | T18     | Start with Windows survives upgrades (#536, v1.19.2)                                                                          | Enable the setting, run the Inno upgrade, setting still on; disable it, upgrade again, still off                                                                         | `Get-ItemProperty` before/after  |
| R6  | -       | Media Next / Media Previous and Shift+S actually work (v1.19.2)                                                               | Both media keys change the item from the Jellyfin dashboard; Shift+S skips an intro like plain s                                                                         | log excerpt                      |
| R7  | -       | `launch.bat` accepts bare-name and drive-relative `mpvPath` (v1.19.2)                                                         | `mpvPath: 'mpv'` resolves through PATH; `C:mpv`-style values are treated as paths and hard-error when missing                                                            | log excerpt                      |
| R8  | T02     | Duplicate/orphan dialogs: correct legends, headless exits instead of blocking, orphan takeover stops an idle orphan (v1.19.2) | Each dialog mode shows only its own legend; a headless duplicate logs the owner and exits; a stale orphan is offered a takeover that works with nothing playing          | screenshots + log excerpts       |
| R9  | T22     | Full `npm test` on the Windows machine                                                                                        | All tests pass (the Swift-toolchain cases skip); the e2e suite loads on Windows now                                                                                      | `npm test` output                |

Reports land as comments on the round PR; the macOS-side agent picks them up
per the fix loop protocol above.

## Steps

### A. Install and first run

| ID  | Type | Action                                                               | Expected                                                                                                | Evidence                                                                                                                                                                       |
| --- | ---- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| T01 | AUTO | Unzip the tray build, run `JellyfinMpvPlay.exe`.                     | Process stays alive 10s, no error dialog.                                                               | `Get-Process JellyfinMpvPlay, node -ErrorAction SilentlyContinue \| Select Name, Id`                                                                                           |
| T02 | SEMI | Launch `JellyfinMpvPlay.exe` a second time.                          | Message box "Jellyfin MPV Play is already running. Check the system tray." Exactly one process remains. | T01 command again                                                                                                                                                              |
| T03 | SEMI | On a machine with no config, launch the app.                         | Setup wizard opens. No `node.exe` child runs yet (the shim starts only after the wizard saves).         | T01 command                                                                                                                                                                    |
| T04 | SEMI | In the wizard, press Continue with an empty server URL on step 2.    | Field turns red and gets focus; the wizard does not advance.                                            | screenshot                                                                                                                                                                     |
| T05 | SEMI | Complete steps 2 and 3 with real credentials, press Test Connection. | Status reads `Connected` in green.                                                                      | screenshot                                                                                                                                                                     |
| T06 | AUTO | Finish the wizard (Start).                                           | `config.js` exists, `password` starts with `enc:`, `node.exe` is running, a log file appeared.          | `Select-String -Path "$env:APPDATA\JellyfinMpvPlay\config.js" -Pattern "password: 'enc:"` and `Get-Process node` and `Get-ChildItem "$env:APPDATA\JellyfinMpvPlay\data\*.log"` |

### B. Playback and the tray

| ID  | Type | Action                                                                 | Expected                                                                           | Evidence                                                     |
| --- | ---- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| T07 | SEMI | From jellyfin-web, cast (Play on) an episode to the app.               | mpv opens and plays. Tray tooltip and the menu header show `Series - SxEp - Name`. | log excerpt containing `Episode detected:`                   |
| T08 | SEMI | Tray menu: Pause, then Resume.                                         | Icon shows pause while paused; label reads `Paused - <title>`; Resume works.       | log excerpt with `Playback paused` and `Playback resumed`    |
| T09 | SEMI | Tray menu: Stop.                                                       | mpv closes, menu returns to `Not playing`, icon shows connected.                   | `Get-Process mpv -ErrorAction SilentlyContinue` is empty     |
| T10 | SEMI | Let an episode play to the end (or seek to 10 seconds before the end). | Next episode starts; label updates.                                                | log excerpt with `Starting next episode:`                    |
| T11 | AUTO | While mpv is playing, check the control pipe.                          | The mpv IPC pipe exists.                                                           | `Get-ChildItem \\.\pipe\ \| Where-Object Name -like '*mpv*'` |

### C. Config and settings

| ID  | Type | Action                                                                                                               | Expected                                                                                                | Evidence                                                                                               |
| --- | ---- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| T12 | AUTO | Read the password line from `config.js`, open Settings, change only Device Name, Save, read the password line again. | The two `password: '...'` values are byte-identical (the stored token is re-emitted, not re-encrypted). | `Select-String ... -Pattern "password:"` before and after                                              |
| T13 | SEMI | Open Settings.                                                                                                       | Password field is populated (decrypted for display), API Key empty if unset.                            | screenshot                                                                                             |
| T14 | SEMI | Settings: create or pick a second config (e.g. `config.work.js`), Save.                                              | The shim restarts against the other config.                                                             | `(Get-CimInstance Win32_Process -Filter "Name='node.exe'").CommandLine` shows the selected config path |
| T15 | SEMI | Log viewer: trigger a connection error (stop the server briefly), reopen the log viewer.                             | Error lines are red, connections green, playback lines orange. Export writes a `.log` file.             | exported file                                                                                          |

### D. Resilience

| ID  | Type | Action                                                                             | Expected                                                                                                                                                                                                                                     | Evidence                                                                  |
| --- | ---- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| T16 | AUTO | Kill `node.exe` (the shim) once while the app runs.                                | The app restarts it within a few seconds and logs the attempt.                                                                                                                                                                               | log excerpt with `Process exited unexpectedly (code:` and `Restarting in` |
| T17 | SEMI | Kill `node.exe` five times in a row, each kill landing before the shim reconnects. | Attempts log `attempt 1/5` to `attempt 5/5` with delays 2, 4, 8, 16, 30 seconds. After attempt 5/5 one final restart is still scheduled; the crash dialog appears when that one dies too (six crashes total), offering to open the log file. | log excerpt with `Max restart attempts reached`                           |
| T18 | SEMI | Stop the Jellyfin server mid-playback, wait 30s, start it again.                   | The app recovers without user action and toasts `Connected`.                                                                                                                                                                                 | log excerpt with `WebSocket connection established` after the gap         |
| T19 | SEMI | Quit from the tray while playing (confirm dialog).                                 | After quit: no `JellyfinMpvPlay.exe`, `node.exe`, or `mpv.exe` left; the session disappears from jellyfin-web.                                                                                                                               | T01 command, empty output                                                 |

### E. Integration

| ID  | Type   | Action                                                                                                                      | Expected                                                                                                                                                                                                                                                  | Evidence                                                                                           |
| --- | ------ | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| T20 | AUTO   | Enable Start with Windows in Settings or the tray menu.                                                                     | `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` gains `JellyfinMpvPlay`. Disable removes it. A value naming a different exe is re-pointed at the running exe on launch (portable to installed upgrade, moved folder); a removed value stays removed. | `Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' \| Select JellyfinMpvPlay` |
| T21 | SEMI   | Run the Inno Setup installer, launch from the Start Menu, then uninstall.                                                   | Install and launch work. Uninstall removes the app but leaves `%APPDATA%\JellyfinMpvPlay` intact.                                                                                                                                                         | `Test-Path "$env:APPDATA\JellyfinMpvPlay\config.js"` after uninstall is `True`                     |
| T22 | AUTO   | Run the Fernet interop test on the Windows machine (needs a .NET 10+ SDK).                                                  | All three subtests pass on Windows too.                                                                                                                                                                                                                   | `node --test tests/fernet-interop.test.mjs`                                                        |
| T23 | MANUAL | General fit and finish: wizard spacing at 100%, 150%, 200% DPI; dark mode About logo; tray tooltip length with long titles. | No clipped controls, dark logo in dark mode, tooltip truncates instead of throwing.                                                                                                                                                                       | screenshots                                                                                        |

## API notes for test tooling

Verified against a live Jellyfin 12.x server while driving playback without the
web UI (round 2 of the Windows test loop):

- `POST /Sessions/{id}/Playing` binds `playCommand` and `itemIds` from the
  **query string** (`?playCommand=PlayNow&itemIds=<guid>`). A JSON body is
  ignored: the shim logs `itemIds: []` for body-based requests.
- Remote `Seek` never forwards a position (raw body, query param, and
  `PlaystateRequest` JSON all arrive as `Command=Seek` with no position). The
  shim correctly ignores positionless seeks. Test end-of-file behavior by
  playing a short item or waiting, not by seeking.

## UIA automation notes

For automating the click-driven steps with Windows UI Automation (round 4
proved all of T02/T04/T15/T19 this way):

- The classic Save As dialog enumerates nested under its owner window, not as a
  root child.
- `InvokePattern.Invoke` on a menu item blocks while the handler's modal dialog
  is open (and times out). Use a mouse click at the item's rect center instead.
- Tray icons are `NotifyItemIcon` buttons named after the tooltip. Filter on the
  AutomationId: an mpv window titled "Jellyfin - ..." steals name matches.
- `GetClickablePoint` can fail on dialogs; the `BoundingRectangle` center is
  reliable. UIA rects are physical pixels, so account for display scaling.
- The tray menu's Settings label ends with U+2026 (ellipsis), not a period.
  Exact-match lookups silently fail; prefix-match instead. The same applies to
  every menu string shipped with an ellipsis.
- Two windows are named "Settings" (the app's and Windows Settings). Filter by
  owning PID before locating or capturing one.
- Minimized windows park at (-32000,-32000) with stale UIA rects after a live
  DPI switch. `ShowWindow(SW_RESTORE)` plus `GetWindowRect` captures reliably.
- When UIA providers wedge (seen after modal-invoke timeouts), the vision
  fallback works: screenshot the screen, locate the target, click its
  coordinates.
- The T19 quit dialog ("Quit while MPV is still playing?") is a classic Win32
  dialog with two UIA traps (v1.19.5 round): its UIA Name is not its Win32
  title, so `FindWindow` by that text misses it - locate the window via UIA
  and read `NativeWindowHandle`. And its buttons enumerate empty through a
  UIA descendant walk - use `EnumChildWindows` + `BM_CLICK` on the native
  handle. The button is labeled `OK`, not `Yes`, so prefix-match both. The
  confirm dialog only appears while mpv is actually playing.

## Helper script

`winapp\tests\smoke.ps1` automates the evidence collection for the AUTO steps
and the resilience basics:

```powershell
# Snapshot of current state (processes, config secrets, logs, pipe, registry)
.\winapp\tests\smoke.ps1 -Check

# Kill the shim once and verify the restart cadence (T16)
.\winapp\tests\smoke.ps1 -CrashTest

# Everything
.\winapp\tests\smoke.ps1 -Check -CrashTest
```

It prints `PASS`/`FAIL` per assertion and exits non-zero on any FAIL. Attach its
output to the report even when every assertion passes.

## Kickoff prompt for the Windows agent

Paste this into OpenCode running in a clone of this repository on Windows:

```
You are testing the Windows tray app for jellyfin-mpv-play.

1. Check out main and pull, then cut a fix branch for this round (e.g.
   fix/round-v1194).
2. Read winapp/TEST-PLAN.md and follow it exactly: the ground rules, the step
   format, the report format, and the fix loop protocol.
3. Test the build from the latest release (or build with
   winapp\build.ps1 -Package). Play real media through a Jellyfin server you
   have access to; the plan tells you when a human must perform UI steps.
4. Run winapp\tests\smoke.ps1 -Check -CrashTest and attach its output.
5. Post the report as a comment on the GitHub pull request for the round
   (gh pr comment ...). Fix what you can, commit to your fix branch, and note
   the commit SHAs in the report.

Never push to main. Never merge anything.
```
