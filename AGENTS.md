# AGENTS.md

## ⚠️ CRITICAL: NEVER PUSH DIRECTLY TO MAIN ⚠️

**You MUST create a branch and PR for ALL changes.** The pre-push hook will block direct pushes, but you must also remember this workflow:

```
git checkout -b fix/my-fix      # Create branch FIRST
git add ...
git commit -m "fix: description"
git push origin fix/my-fix
gh pr create --repo MrGameVlogger/jellyfin-mpv-play --head fix/my-fix --base main --title "fix: description" --body "description"
gh pr merge <PR_NUMBER> --repo MrGameVlogger/jellyfin-mpv-play --squash
git checkout main && git pull origin main && git branch -D fix/my-fix
```

**NEVER do:**

- `git push origin main` — pre-push hook will block this
- `git commit` on main — you must be on a branch BEFORE committing
- `git push origin fix/my-fix` when you're still on main — branch doesn't exist yet

**Common mistake:** Committing to main first, then trying to push to a branch. The branch doesn't exist on the remote yet, so the push fails. Always `git checkout -b <branch>` BEFORE `git add` and `git commit`.

## Proactiveness

You are allowed to be proactive, but only when the user asks you to do something. You should strive to strike a balance between:

1. Doing the right thing when asked, including taking actions and follow-up actions
2. Not surprising the user with actions you take without asking
3. Giving the user time to review and interject before you commit/push

For example, if the user asks you to fix a bug:

1. Make the changes
2. Show what you've done and wait for approval
3. Only commit and push after the user confirms

**Do NOT** immediately commit, push, create PR, and merge in one shot. The user needs time to review your analysis and catch mistakes before they become permanent commits.

## Documentation discipline

Read the docs before you talk about behavior. For any claim about how a tool,
library, protocol, or API behaves — mpv options, FFmpeg protocol options,
Jellyfin API semantics, IPC commands — fetch the official documentation and
cite it. Never answer a behavior question from memory, and never substitute
log-line pattern matching for documentation.

- Quote the exact doc entry (option name + its text) and name the source. The
  mpv manual (https://mpv.io/manual/stable/) and the FFmpeg protocols doc
  (https://ffmpeg.org/ffmpeg-protocols.html) cover almost every question this
  repo runs into. This subsumes the "Check mpv docs" item in the verification
  checklist below: command names, option semantics, and defaults all come from
  there, not from memory.
- Empirical tests prove what happened in that one run. The docs say what is
  guaranteed. Behavior claims need the doc; ship decisions need both.
- When an experiment contradicts your model, the docs arbitrate. Fix the
  model, then re-run the experiment.
- The worked example: on 2026-12-23 three wrong theories about "why mpv pauses
  after a stream drop" (throttling, reconnect storms, a pause bug in our own
  code) collapsed the moment the mpv manual was actually read — `--keep-open`
  "will act like set pause yes on EOF, unless the --keep-open-pause=no option
  is set". Hours of guessing versus one doc fetch. Don't make shit up. Read
  the fucking docs.

## Skills to load proactively

Load these skills when the task matches — don't wait to be asked:

| When doing...                      | Load skill                       | Why                                                                                                     |
| ---------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Reviewing or self-reviewing a diff | `code-review`                    | Structured pass (intent → correctness → errors → security → concurrency → tests) with severity prefixes |
| Debugging a bug or failure         | `systematic-debugging`           | Hypothesis-driven diagnosis before proposing fixes                                                      |
| About to claim work is done        | `verification-before-completion` | Run verification commands and confirm output before making success claims                               |
| Writing a release / version bump   | `release-workflow`               | Project-specific release steps (`.opencode/skills/release-workflow/`)                                   |
| Making an architectural decision   | `grill-me`                       | Interview the user about tradeoffs before writing code                                                  |
| Writing shell scripts              | `shell-scripting`                | `set -euo pipefail`, quoting traps, ShellCheck                                                          |
| Writing prose (docs, changelog)    | `unslop` + `deslop`              | Remove AI writing patterns                                                                              |
| About to implement a feature       | `test-driven-development`        | Write failing test first                                                                                |

## What this is

Node.js shim (`shim.js`) that connects to Jellyfin via WebSocket, receives play commands, and controls MPV via Unix socket IPC. Three native UIs wrap it: a macOS menubar app (`macapp/`, Swift), a Linux system tray app (`linuxapp/`, Python/GTK3), and a Windows tray app (`winapp/`, C#/WPF). Headless Linux users run `shim.js` directly via launcher scripts.

## Commands

```bash
npm install && npm start     # run shim directly
cd macapp && ./build.sh      # compile Swift, bundle Node.js 26 LTS, deploy to /Applications
cd macapp && CI=true ./build.sh  # build without deploying to /Applications
cd linuxapp && ./build.sh x86_64 --package   # build Linux tray app bundle (use arm64 for ARM)
cd linuxapp && ./build.sh                      # build without packaging
winapp/build.ps1             # build Windows tray app bundle (PowerShell; -Package to zip, -Installer for Inno Setup)
dotnet build winapp/JellyfinMpvPlay.csproj  # compile-check the Windows app from any OS
```

No lint or typecheck steps exist. Tests run via `npm test`.

## Key files

| File                                          | Role                                                                                                                                               |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shim.js`                                     | Entire Node.js application — all Jellyfin API, MPV control, queue, OSD, subtitle sync, headless logic                                              |
| `config.js`                                   | User config with credentials (gitignored)                                                                                                          |
| `config.example.js`                           | Template for `config.js`                                                                                                                           |
| `package.json`                                | Version source of truth (single source — `clientVersion` reads from here at runtime)                                                               |
| `.node-version`                               | Bundled Node.js pin (single source — read at build time by `macapp/build.sh` and `.github/workflows/build.yml`; never hardcoded in workflow files) |
| `data/`                                       | Runtime state: auth tokens, playback positions, device ID (gitignored)                                                                             |
| `data/shim-<configname>.log`                  | Headless mode log output (created when `headless: true`)                                                                                           |
| `macapp/Sources/*.swift`                      | Native macOS menubar app (11 files)                                                                                                                |
| `macapp/build.sh`                             | Compile Swift, bundle Node.js 26 LTS, deploy to `/Applications`                                                                                    |
| `macapp/Info.plist`                           | App version — auto-synced by CI from `package.json`; don't edit manually                                                                           |
| `linuxapp/src/*.py`                           | Native Linux system tray app (11 files, Python/GTK3)                                                                                               |
| `linuxapp/build.sh`                           | Build script: bundles Node.js + shim + Python, creates launcher + installer                                                                        |
| `winapp/`                                     | Native Windows tray app (C#/WPF); `winapp/DESIGN.md` is the full spec                                                                              |
| `winapp/Core/NodeProcessManager.cs`           | Shim child process + log-line contract parser (Windows port of `NodeProcessManager.swift`)                                                         |
| `winapp/Core/Fernet.cs`                       | Fernet config-secret encryption; interop pinned by `tests/fernet-interop.test.mjs`                                                                 |
| `winapp/build.ps1`                            | Build script: bundles Node.js + .NET publish, `-Package` zips, `-Installer` runs Inno Setup                                                        |
| `linuxapp/jellyfin-mpv-play.desktop`          | Desktop entry for application menus                                                                                                                |
| `linuxapp/headless/launch.sh`                 | Smart launcher: detects headless config, manages systemd service                                                                                   |
| `linuxapp/headless/jellyfin-mpv-play.desktop` | Desktop entry with actions (Headless, InstallService, UninstallService)                                                                            |
| `linuxapp/headless/jellyfin-mpv-play.service` | Systemd user service for headless mode                                                                                                             |
| `windows/launch.bat`                          | Windows CLI/headless launcher with `--headless` flag support                                                                                       |
| `.github/workflows/build.yml`                 | CI: tag-triggered, builds 3 platforms, creates GitHub Release                                                                                      |
| `.github/workflows/test.yml`                  | CI: `npm test` on Linux + Windows compile-check and Fernet interop on PRs                                                                          |
| `.github/workflows/node-lts-bump.yml`         | Weekly check of the bundled Node.js pin against the latest LTS; opens a bump PR (same major) or an evaluation issue (new LTS major)                |
| `.editorconfig`                               | 4-space indent for JS/Swift, 2-space for YAML, CRLF for .bat                                                                                       |

## Architecture

- **Design principle — emulate jellyfin-web**: the shim is the Jellyfin web UI with mpv as the playback backend. Queue semantics, which item starts, shuffle, watched state, specials handling, etc. must match what jellyfin-web's own player does (its `playbackManager` is the reference; it resolves queues client-side via `translateItemsForPlayback` and sends explicit ItemIds + StartIndex). When behavior is ambiguous, look up what jellyfin-web does and copy it — two intentional deviations: (a) the "full season queue" feature — the queue includes earlier episodes so mpv's playlist navigation can go backwards, and (b) PreviousTrack restarts the current item past 30s before stepping back (the web goes strictly to the previous item; this is standard video-player UX and prevents losing a long watch-in to a mispress). Everything else — queue semantics, StartIndex handling, specials handling, shuffle, DisplayMessage (shows the message without pausing playback), watched threshold — mirrors jellyfin-web.
- **IPC**: per-config default derived from the config file's base name — `$XDG_RUNTIME_DIR/mpv-ipc-<config>.sock` on Linux (user-private directory), `/tmp/mpv-ipc-<config>.sock` on macOS, named pipe `\\.\pipe\mpv-ipc-<config>` on Windows (all overridable via `ipcSocketPath` in config.js). Per-config because the startup reaper (`reapOrphanedMpv`) quits whatever mpv is on the socket: a shared default let one config's boot kill another config's live player. The three platform apps compute the same default independently (`tests/config.test.mjs` pins all four).
- **MPV flags**: `--idle=yes --keep-open=yes --save-position-on-quit=no --cache=yes` (plus optional `--fullscreen` and user `mpvFlags`)
- **Multi-config support**: Run multiple instances with different configs: `node shim.js config.work.js`, `./launch.sh config.work.js`, `launch.bat config.work.js`. Each config gets its own deviceId, token, positions, and IPC socket. On macOS, config file selector in Preferences UI.
- **Queue system**: `playQueue` array tracks all item IDs; `queuePosition` tracks current index. Items loaded into MPV's native playlist via `loadlist` of in-memory M3U playlists (`memory://#EXTM3U` with `#EXTINF` titles — the stock OSC playlist shows these names instead of raw stream URLs, which carry the ApiKey token). MPV auto-advances through the playlist. External (sidecar) subtitle/audio streams are added per file via `sub-add`/`audio-add` since the static container stream does not carry them.
- **Episode transitions**: MPV's native playlist handles auto-advance. The `playlist-pos` property observer detects all playlist navigation (auto-advance, native keys, keybinds) and updates state. `loadNewQueue()` reuses the existing MPV for PlayNow commands. `playMedia()` spawns a fresh MPV (used for initial play and when IPC is down).
- **Cross-season**: When queue is exhausted, queries `GET /Shows/NextUp` for next season's episodes.
- **Full season queue**: Playing a single episode loads all episodes from that season into the playlist (expands around the started item, honoring StartIndex). Specials (season 0) expand to the specials season like any other season. Series-level requests (server-side expansion sorts specials first via SortName) start at the next unwatched regular episode, matching jellyfin-web; explicit specials selections play the special. When the queue is exhausted, NextUp continues into the next season.
- **PlayNext/PlayLast**: Inserts items into both the queue and MPV's playlist at the correct position using `insert-at`.
- **Auto-play**: Poll timer queries `time-pos` and `duration` via IPC every 1s. For the last item in the playlist, triggers `playNextEpisode()` when `pos >= dur - 1`. MPV handles all other transitions natively.
- **DisplayMessage**: Shows OSD overlay in MPV for ~10s **without touching playback** (it does not pause — jellyfin-web parity). Font size/alignment are saved before the message and restored after; `displayMessageTimeout` makes a concurrent message replace the active one.
- **Subtitle sync**: Observes `sid` property. Changes from MPV are reported to Jellyfin via progress API. Changes from Jellyfin are flagged (`isSettingSubtitleFromJellyfin`) to prevent echo. 5s timeout clears the flag if no echo detected.
- **Headless mode**: `headless: true` in config.js logs to `data/shim-<configname>.log` (writes to both log file and stdout/stderr). On Linux, `launch.sh` auto-detects headless config and runs in background via nohup.
- **Playable types**: `Episode`, `Movie`, `Video`, `MusicVideo`, `Audio`, `AudioBook`, `Trailer` — anything else is skipped (containers like `Series`/`Season`/`BoxSet`, metadata like `Genre`/`Person`, and non-AV like `Photo`/`Book`).
- **Watched threshold**: Item marked watched at 90% of runtime.
- **EOF detection**: Observes `eof-reached` property (ID 8). Logs item ID, position, duration, queue index, and whether it's the last item. This is more reliable than the progress poll's position-based check for triggering auto-close. EOF is **not** proof of a completed watch (#552): the position decides (the 90% rule), and a premature EOF (stream died early) enters a recovery gate (#554) — it waits for the server to answer again (`/System/Info` probe, up to `STREAM_RECOVERY_GATE_MS`), then re-issues playback at the tracked position, bounded by 3 attempts per item; giving up keeps the resume point. **Cache-first invariant (experiment-proven on mpv 0.42.0, 2026-12-23):** `eof-reached` fires only when the demuxer cache is fully played out (a severed stream's buffer carried playback 29s past the drop, EOF landed at exactly `cache=0.0s`), so the recovery can never stop a video the cache is carrying — short blips are absorbed by the layering (ffmpeg `reconnect` → cache drain → `cache-pause` buffering hold) and never reach the recovery at all. The gate entry log records the cache state per incident. **The signal itself is a documented hedge (mpv manual):** `eof-reached` is only "whether the end of playback was reached" - no error distinction - and `end-file`'s `reason=eof` "can (but doesn't have to) include incomplete files or broken network connections under circumstances", while `reason=error` fires only for true load failures and `end-file` never fires at death under `keep-open` (the file stays loaded). So the position rule is not a workaround: it is the only sound reading of the signal the docs themselves call fuzzy.
- **Reconnection**: hot-probe loop on disconnect — `GET /System/Info` every 1s and connect the moment it answers, so a 5-30s outage costs ~1s of extra gap instead of a backoff slot (up to 30s). WS connect attempts are paced exponentially (1s × 1.5, 30s cap — jellyfin-web SDK shape) so a broken WS endpoint isn't hammered. On reconnect the shim immediately re-reports playback progress so the session reappears with `NowPlayingItem` set.
- **Redundant presence socket (the web-UI cast fix).** Jellyfin merges every WebSocket with the same token+deviceId into one session's socket list (`WebSocketController._sockets`) and closes the session only when NO socket is open (`SessionManager.CloseIfNeededAsync`). The shim therefore keeps a second ("presence") connection open: a single-socket drop never removes the session from `/Sessions`, which is the exact condition for jellyfin-web's `sessionPlayer` plugin (`processUpdatedSessions`) to drop the cast selection and playback controls — it flips to the local player the moment the session is missing from a `Sessions` broadcast and never re-attaches on its own. Commands are single-delivered to the most recently active socket (`MaxBy(LastActivityDate)`) so both sockets must process messages (MessageId LRU dedupe guards any fan-out). `SessionsStart` is per-connection — only the primary subscribes. Disable via `wsPresenceSocket: false`.
- **Dead-connection watchdog (client-side)**: protocol-level `ws.ping()` every 15s; any inbound frame (pong, app KeepAlive echo, any message) counts as liveness proof. If nothing arrives for 35s the socket is `terminate()`d (NOT `close()`d — the ws docs' "How to detect and close broken connections" pattern) to force the reconnect path immediately. A half-open TCP connection otherwise accepts our sends silently and can take many minutes to surface an error. Verified live: Kestrel auto-pongs protocol pings. TCP keepalive (20s) is also enabled on the raw socket as NAT insurance.
- **Only `KeepAlive` messages refresh the server's `LastKeepAliveDate`.** In `WebSocketConnection.SendKeepAliveResponse` the server stamps it on every inbound `KeepAlive` message; other traffic does not count. Keep the app-level KeepAlive cadence at ≤30s (server ForceKeepAlive nudges at 45s of silence, disposes the socket at 60s).
- **No planned refresh, ever.** v1.12.1 added a watchdog that closed/reopened the socket every ~25 min to preempt external cuts. It was removed in v1.12.4: the cuts are not connection-age-based (a 1006 drop was logged 5 min after a refresh), while every refresh was a client-visible disconnect — the Jellyfin web UI drops its cast selection and playback controls on it (progress/watched marking are HTTP and unaffected). Users with healthy connections got a cast-disconnect every 25 minutes. Do not reintroduce a keep-alive-reconnect without evidence that the cuts are age-based.
- **jf-mpv-osc integration**: Optional integration with [jf-mpv-osc](https://github.com/iwalton3/jf-mpv-osc) for Jellyfin-styled MPV UI. Pushes state via `shim-jf-osc-state` (track lists, queue, favorites, subtitle styling, SyncPlay groups). Handles actions via `shim-jf-osc-action` (skip, next/prev, set-sub, set-audio, screenshot, fullscreen, syncplay-join, syncplay-new, syncplay-disable, syncplay-refresh, etc.). Also handles direct `shim-close` and `shim-jf-osc-ui-seek` messages. All integration is optional — messages are silently ignored if OSC isn't loaded. See README.md for full tier support table.

## WebSocket behavior (learned the hard way)

- **`ws` library v8.x auto-responds to protocol-level `ping`/`pong` frames.** No manual handler needed. Adding a `ws.on('ping')` handler that calls `ws.pong()` causes double-pong responses.
- **Jellyfin sends `ForceKeepAlive` every ~48 seconds.** The server's `SessionWebSocketListener` checks every 12 seconds (60 × 0.2). If elapsed > 45s, sends `ForceKeepAlive`. If elapsed > 60s, marks connection lost.
- **`ForceKeepAlive` resets our interval timer.** If we reset `keepAliveInterval` on every `ForceKeepAlive`, our own timer never fires independently. Use half the server's requested interval (capped at 30s).
- **`msg.Data` in `ForceKeepAlive` can be a number, string, or object (`{Timeout: N}`).** NaN from bad parsing causes a 0ms tight loop flooding the socket. Always parse safely with fallback to 30.
- **KeepAlive messages are echoed back.** When we send `{ MessageType: 'KeepAlive' }`, the server broadcasts it to all clients including us. Use this to verify the server received our message.
- **Close code 1006 = abnormal closure.** No close frame received — TCP connection was reset by something in the network path (NAT, router, ISP, WiFi), not by the server.
- **Disconnects while actively communicating are network-level issues.** If the last message was received <20 seconds before disconnect, it's not a keep-alive timeout — something is killing the TCP connection.
- **`NOISY_WS_TYPES` constant** — `['KeepAlive', 'RefreshProgress', 'Sessions']` — used to filter frequent messages from info-level logs. Keep this consistent across all handlers.

## Disconnect diagnosis

When WebSocket disconnects occur, check:

1. **Close code** — 1006 = network-level drop, 1000 = normal close, 1001 = going away
2. **Time since last message** — <20s = network issue, >60s = keep-alive issue
3. **Server logs** — `127.0.0.1` disconnects are the web UI, NOT our client. Our client's IP would be different.
4. **Reconnection pattern** — "Server unavailable" during retry = network was briefly down. Immediate success = server closed the connection.

## OSD behavior

- **Don't show "Connection lost" immediately on disconnect.** Only show after the first reconnection attempt fails (~5 seconds). Brief network blips (<5 seconds) should show no message.
- **Show "Reconnected" when successfully reconnecting** after a disconnect. Use `showErrorOsd` (top-right), not `showSkipOsd` (bottom-right).
- **OSD auto-clears after 3 seconds.** No need to explicitly clear on reconnection.

## Known issues and investigation history

- **WebSocket disconnects every ~30 minutes** — Investigated in v1.10.5–v1.10.8. (A "planned refresh" watchdog shipped in v1.12.1 to preempt them and was removed in v1.12.4 after field reports showed it prevented nothing and disconnected the web UI's cast every 25 min — see the WebSocket behavior section.) Conclusion: network-level drops between client and server (close code 1006), NOT server-side timeouts. The `127.0.0.1` disconnects in server logs are the Jellyfin web UI, NOT our client. Our client connects from the Mac's IP. To diagnose further, run `sudo tcpdump -i any -w ~/ws-capture.pcap host <server-ip> and port 8096` during playback.
- **`ws.close()` vs `ws.terminate()`** — `ws.close()` is correct. `ws.terminate()` was briefly tried based on wrong analysis of `127.0.0.1` logs (thought they were zombie connections, but they were the web UI). Reverted.
- **`close()` on a CONNECTING socket emits `'error'` asynchronously** — `ws.close()` during an unfinished handshake calls `abortHandshake`, which fires the error via `process.nextTick`. That sails past any `try/catch` around the call, so `removeAllListeners()` + `close()` (the old `closeAllWs`/`connectSocket` cleanup) turned every quit-with-a-reconnect-in-flight into an uncaughtException + crash dialog (crash.log 2026-10-23). Keep a swallow `on('error', () => {})` handler attached at close time, and make the uncaughtException handler inert when `isShuttingDown`.
- **Copilot review is useful** — GitHub Copilot found real issues: ForceKeepAlive data parsing (NaN from object format), noisyTypes inconsistency. Run `gh pr comment` or check PR reviews for Copilot feedback.
- **Orphaned mpv processes survive unclean shutdowns** — `mpv --idle --keep-open` outlives its parent when the app is force-quit or a test run crashes (found in the wild: a 3.5-day-old orphan holding a stray window, PPID=1). The shim now quits any leftover mpv on its IPC socket at startup (`reapOrphanedMpv`), and the e2e suite sweeps test mpvs whose owning run is dead (`reapStaleTestMpvs`). When inspecting processes, check the socket path/PPID before assuming a live user session — an orphan's media title is just whatever it last played.
- **Duplicate v1.10.10 tag** — PR #254 (bug audit) and PR #255 (SyncPlay) were both tagged v1.10.10. The tag ended up pointing to PR #255. Lesson: don't tag multiple PRs with the same version. v1.11.0 was released to properly version the SyncPlay feature.

## mpv IPC command reference

mpv's JSON IPC protocol uses different command names than the input.conf system. **Wrong names are silently ignored** — mpv won't error, it just won't do anything. Always verify command names against https://mpv.io/manual/master/#command-interface.

### Common mistakes

| Wrong                       | Correct               | Why                                                                                                                                                                                                     |
| --------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `add_property`              | `add`                 | `add` is an input command. `set_property`/`get_property`/`observe_property` are IPC-specific, but `add` has no `_property` variant.                                                                     |
| `insert-at-index`           | `insert-at`           | The flag is `insert-at`, index is a separate third argument. `insert-at-index` was never valid — mpv silently fell back to `replace`.                                                                   |
| `set_property playlist-pos` | `playlist-play-index` | Setting `playlist-pos` only _may_ start playback. `playlist-play-index` explicitly guarantees it. Use `playlist-play-index` when loading a new playlist from idle.                                      |
| `loadfile` on an M3U URL    | `loadlist`            | `loadfile` on `memory://#EXTM3U...` drops the `#EXTINF` titles for `insert-at`/`append` entries (verified on mpv 0.41). `loadlist` keeps them in every mode. Only `loadfile`+`replace` retained titles. |

### Valid IPC commands used in shim.js

| Command               | Type     | Syntax                                           | Notes                                                                                                                                                                                                                                  |
| --------------------- | -------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `set_property`        | IPC-only | `["set_property", "name", value]`                | Sets a property                                                                                                                                                                                                                        |
| `get_property`        | IPC-only | `["get_property", "name"]`                       | Gets a property value                                                                                                                                                                                                                  |
| `observe_property`    | IPC-only | `["observe_property", id, "name"]`               | Subscribes to property changes                                                                                                                                                                                                         |
| `add`                 | Input    | `["add", "name", value]`                         | Adds value to property (e.g. volume)                                                                                                                                                                                                   |
| `cycle`               | Input    | `["cycle", "name"]`                              | Cycles property (e.g. fullscreen)                                                                                                                                                                                                      |
| `seek`                | Input    | `["seek", seconds, "flag"]`                      | Flags: `absolute`, `relative`, `absolute+keyframes`                                                                                                                                                                                    |
| `loadfile`            | Input    | `["loadfile", "url", "flag", index]`             | Flags: `replace`, `append`, `insert-at`. Add `+play` to force start (e.g. `append+play` — mpv ≥ 0.42; use `append-play` on older mpv).                                                                                                 |
| `loadlist`            | Input    | `["loadlist", "url", "flag", index]`             | Same flags as `loadfile`; `url` may be a `memory://#EXTM3U` playlist whose `#EXTINF` titles become playlist entry titles + `media-title`. `loadfile` on an M3U URL does NOT preserve titles for `insert-at`/`append` — use `loadlist`. |
| `sub-add`             | Input    | `["sub-add", "url", "flags", "title", "lang"]`   | Adds an external subtitle stream. Flags: `select`, `auto` (don't hijack selection), `cached`.                                                                                                                                          |
| `audio-add`           | Input    | `["audio-add", "url", "flags", "title", "lang"]` | Adds an external audio stream (same shape as `sub-add`).                                                                                                                                                                               |
| `playlist-play-index` | Input    | `["playlist-play-index", index]`                 | Explicitly starts playback at index                                                                                                                                                                                                    |
| `playlist-next`       | Input    | `["playlist-next"]`                              | Go to next playlist entry                                                                                                                                                                                                              |
| `playlist-prev`       | Input    | `["playlist-prev"]`                              | Go to previous playlist entry                                                                                                                                                                                                          |
| `playlist-clear`      | Input    | `["playlist-clear"]`                             | Clear playlist (except current file)                                                                                                                                                                                                   |
| `show-text`           | Input    | `["show-text", "text", duration_ms]`             | Show OSD message                                                                                                                                                                                                                       |
| `keybind`             | Input    | `["keybind", "key", "command"]`                  | Bind a key                                                                                                                                                                                                                             |
| `script-message`      | Input    | `["script-message", "name", ...args]`            | Send message to scripts                                                                                                                                                                                                                |
| `screenshot`          | Input    | `["screenshot"]`                                 | Take screenshot                                                                                                                                                                                                                        |
| `quit`                | Input    | `["quit"]`                                       | Exit mpv                                                                                                                                                                                                                               |

### Verifying mpv changes

We have no automated mpv tests. To verify IPC changes:

1. **Check the output** — Run `npm start` and watch the terminal. On macOS, if using the app, check `~/Library/Application Support/JellyfinMpvPlay/data/jellyfin-mpv-play-*.log`. On Linux/Windows, check `data/shim-<config>.log` if using headless mode. After making a change, play an episode and look for:
    - `📺 Episode detected` — confirms the right episode loaded
    - `📋 Playlist changed: queuePosition=N` — confirms playlist navigation
    - `▶️ Playback resumed` — confirms playback started
    - No `⚠️ MPV Error` lines
2. **Test queue scenarios** — Play episode 10 of a season (not episode 1), verify it starts at ep 10
3. **Test PlayNext/PlayLast** — Queue items should insert at correct positions
4. **Test volume controls** — VolumeUp/VolumeDown from Jellyfin dashboard should work
5. **Test shuffle** — Shuffling while at position 0 should not stop playback
6. **Check mpv docs** — Always verify command names at https://mpv.io/manual/master/#command-interface before using them

## Config options

All options go in `config.js` (copy from `config.example.js`):

| Option             | Type    | Default                                                                                                                                   | Description                                                                                                                                                             |
| ------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `serverUrl`        | string  | **required**                                                                                                                              | Jellyfin server URL (e.g. `http://192.168.1.10:8096`)                                                                                                                   |
| `username`         | string  | **required**                                                                                                                              | Jellyfin username                                                                                                                                                       |
| `password`         | string  | required unless the account is passwordless                                                                                               | Jellyfin password (leave empty for passwordless accounts)                                                                                                               |
| `apiKey`           | string  | `''` (falls back to the access token)                                                                                                     | Jellyfin API key (Dashboard → API Keys) used in media URLs handed to mpv — survives token reauth so a mid-session token invalidation can't kill the rest of the queue   |
| `mpvPath`          | string  | `"mpv"`                                                                                                                                   | Path to MPV binary. `launch.bat` hard-errors when a configured path is missing; `launch.sh` hard-errors only for path-form values and falls back to PATH for bare names |
| `deviceName`       | string  | `"Jellyfin MPV Play"`                                                                                                                     | Display name in Jellyfin session                                                                                                                                        |
| `deviceId`         | string  | auto-generated                                                                                                                            | Unique device ID (must differ from `deviceName` per Jellyfin)                                                                                                           |
| `ipcSocketPath`    | string  | per-config: `$XDG_RUNTIME_DIR/mpv-ipc-<config>.sock` (Linux), `/tmp/mpv-ipc-<config>.sock` (macOS), `\\.\pipe\mpv-ipc-<config>` (Windows) | IPC socket path                                                                                                                                                         |
| `fullscreen`       | boolean | `false`                                                                                                                                   | Start MPV in fullscreen mode                                                                                                                                            |
| `autoClose`        | boolean | `false`                                                                                                                                   | Close shim when playback ends                                                                                                                                           |
| `mpvFlags`         | array   | `[]`                                                                                                                                      | Additional MPV arguments (e.g. `["--hwdec=auto"]`). For HTTPS with self-signed certs on mpv 0.42+, add `--tls-verify=no`                                                |
| `headless`         | boolean | `false`                                                                                                                                   | Redirect logs to `data/shim-<configname>.log`, suppress stdout/stderr                                                                                                   |
| `autoSkipIntros`   | boolean | `false`                                                                                                                                   | Auto-skip intros/outros after 3s (or show "Press S to skip" OSD)                                                                                                        |
| `disableSkipIntro` | boolean | `false`                                                                                                                                   | Completely disable intro/outro skip feature (hides prompts, no S key)                                                                                                   |
| `verbose`          | boolean | `false`                                                                                                                                   | Show debug-level logs with timestamps and component names                                                                                                               |
| `wsPresenceSocket` | boolean | `true`                                                                                                                                    | Redundant second WebSocket so the session survives a single-socket drop (keeps the web UI's cast alive)                                                                 |

`config.js` is gitignored. Missing file → `MODULE_NOT_FOUND` on start.

**Command-line flags** (after the optional config file name): `--headless` forces headless log-to-file behavior even without `headless: true` in the config; `--allow-duplicates` skips the duplicate-instance dialog and names the log `shim-<config>-<PID>.log`. Without it, duplicates are detected via `data/<config>.lock` and the log is always `data/shim-<config>.log`.

**Multi-config support**: Create multiple config files (e.g., `config.work.js`, `config.personal.js`) and run with `node shim.js config.work.js`. Each config gets its own deviceId, token, positions, and IPC socket. On macOS, use the config file selector in Preferences. Auto-generated device IDs are stored per-config in `data/.device-id-<configname>` (leave `deviceId` empty to auto-generate).

## Key functions map

All functions live in `shim.js`. There are no classes — the entire app is procedural with module-level state. Line numbers are approximate — use `grep -n 'function <name>' shim.js` to find the current location.

### Lifecycle & auth

| Function                   | Line | Description                                                                                                                    |
| -------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------ |
| `main()`                   | 5639 | Entry point: creates `data/`, loads token or authenticates, connects WebSocket                                                 |
| `authenticateUser()`       | 985  | POSTs to `/Users/AuthenticateByName`, saves token                                                                              |
| `loadToken()`              | 937  | Reads JWT from `data/jellyfin_token_{deviceId}.json`                                                                           |
| `saveToken(authResponse)`  | 973  | Persists JWT to disk                                                                                                           |
| `getAuthHeaders()`         | 1058 | Returns `Authorization: MediaBrowser Token=...` header                                                                         |
| `generateOrLoadDeviceId()` | 905  | Reads or generates the per-config device ID from `data/.device-id-{config}` (one-time adopter of the legacy `data/.device-id`) |

### WebSocket & Jellyfin communication

| Function                                         | Line    | Description                                                                             |
| ------------------------------------------------ | ------- | --------------------------------------------------------------------------------------- |
| `connectSocket(sock)`                            | 1101    | Establishes one WS connection (primary/presence), message handler, keep-alive, watchdog |
| `closeAllWs()`                                   | 715     | Closes both WS connections                                                              |
| `ensureSocketsConnected()`                       | 705     | Connects any socket that is down (boot, post-reauth)                                    |
| `sendWsMessage(obj)` / `sendOnSocket(sock, obj)` | 537/523 | Outbound WS traffic (primary preferred; per-socket for subscriptions)                   |
| `scheduleReconnect(sock)`                        | 1380    | Reconnect backoff matching jellyfin-web's SDK (1s × 1.5, 30s cap)                       |
| `handleMessage(sock, msg)`                       | 1530    | Main WS message dispatcher — handles Play, Playstate, GeneralCommand                    |
| `reportCapabilities()`                           | 1485    | Registers session capabilities with Jellyfin                                            |
| `getEpisodeInfo(itemId, silent)`                 | 2215    | Fetches item metadata + season episode list                                             |
| `queryNextUp(seriesId, excludeItemId)`           | 4389    | Queries `/Shows/NextUp` for next unwatched episode                                      |

### MPV control

| Function                                                      | Line | Description                                                                                         |
| ------------------------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------- |
| `playMedia(itemId, startTicks)`                               | 2787 | Spawns fresh MPV process with IPC socket                                                            |
| `beginStreamRecovery(itemId, resumeTicks, attempt, posLabel)` | 2827 | Premature-EOF recovery gate: waits for the server to answer, then re-issues at the tracked position |
| `loadNewQueue(itemId, startTicks)`                            | 2580 | Loads new queue into running MPV (clears playlist, reloads)                                         |
| `connectToMpvIpc(gen, qgen)`                                  | 3094 | Connects to MPV Unix socket, observes properties, binds keys                                        |
| `killMpv()`                                                   | 3471 | Kills MPV, cleans up IPC, resolves pending queries                                                  |
| `sendMpvCommand(command, args)`                               | 3546 | Sends JSON command to MPV via IPC                                                                   |
| `queryProperty(property, timeoutMs)`                          | 3572 | Queries MPV property (returns Promise)                                                              |
| `startProgressPoll()`                                         | 3601 | 1s interval: polls `time-pos`/`duration`, triggers next episode near end                            |
| `stopProgressPoll()`                                          | 3672 | Clears progress poll timer                                                                          |
| `handleMpvEvent(event)`                                       | 3679 | Processes MPV IPC events (file-loaded, property changes, keybinds)                                  |

### Queue & episode transitions

| Function                         | Line | Description                                                                    |
| -------------------------------- | ---- | ------------------------------------------------------------------------------ |
| `playNextEpisode()`              | 4113 | Advances to next episode (queue → season → NextUp → end)                       |
| `playPreviousEpisode()`          | 4428 | Goes to previous episode (restart if >30s, queue, or season prev)              |
| `beginPlaybackReporting(itemId)` | 4576 | Start report + fresh playSessionId + progress interval for a transition target |

### Item info cache & queue construction

| Function                                               | Line | Description                                                                            |
| ------------------------------------------------------ | ---- | -------------------------------------------------------------------------------------- |
| `buildStreamIndexMap(mediaStreams, mpvTracks, itemId)` | 243  | Explicit Jellyfin Index ↔ mpv track id map (embedded zipped by order, external by URL) |
| `jellyfinStreamIndexToMpvId(streamIndex, type)`        | 286  | Jellyfin stream index → mpv aid/sid (map first, then legacy fallbacks)                 |
| `mpvTrackIdToJellyfinIndex(mpvId, type)`               | 309  | mpv track id → Jellyfin stream index (inverse)                                         |
| `cacheItemInfo(item)`                                  | 393  | Stores title/mediaStreams/mediaSourceId in `itemInfoCache`                             |
| `fetchItemInfoBatch(ids)`                              | 416  | One `Ids=` batch request filling titles + streams for a queue                          |
| `buildQueueM3u(ids)`                                   | 447  | `memory://#EXTM3U` with `#EXTINF` titles + stream URLs (stock OSC playlist names)      |
| `externalStreamUrl(stream, itemId)`                    | 473  | Delivery URL for a sidecar subtitle/audio stream                                       |
| `loadExternalStreams(itemId, generation)`              | 526  | `sub-add`/`audio-add` each external stream of the loaded file                          |
| `applyRequestedStreamSelection()`                      | 578  | Re-applies the server-requested audio/subtitle track (covers late external adds)       |

### Auto-skip & OSD

| Function                           | Line | Description                                                  |
| ---------------------------------- | ---- | ------------------------------------------------------------ |
| `getIntroSegments(itemId)`         | 2334 | Fetches intro/outro segments from Jellyfin MediaSegments API |
| `skipIntro()`                      | 2396 | Seeks to end of current intro/outro segment                  |
| `checkIntroSegment(positionTicks)` | 2424 | Checks if position is inside an intro/outro segment          |
| `showSkipOsd(text)`                | 2470 | Shows bottom-right OSD (skip prompts, next-up notification)  |
| `showErrorOsd(text)`               | 2526 | Shows top-right OSD (connection/auth errors, rate limited)   |

### Playback reporting

| Function                                        | Line | Description                                                                         |
| ----------------------------------------------- | ---- | ----------------------------------------------------------------------------------- |
| `reportPlaybackStart(itemId, positionTicks)`    | 4582 | Reports start to `/Sessions/Playing`                                                |
| `reportPlaybackProgress(itemId, positionTicks)` | 4666 | Reports progress to `/Sessions/Playing/Progress`                                    |
| `reportPlaybackStop(itemId, positionTicks)`     | 4722 | Reports stop to `/Sessions/Playing/Stopped`                                         |
| `startProgressReporting(itemId)`                | 4639 | 10s interval: saves local playback positions                                        |
| `markItemAsUnwatched(itemId)`                   | 3387 | Resets item to unwatched in Jellyfin (`DELETE /PlayedItems`), clears local position |
| `markItemAsWatched(itemId)`                     | 3426 | Marks item as played, clears local position                                         |
| `savePlaybackPosition(itemId, positionTicks)`   | 1040 | Persists position to `data/playback_positions_{deviceId}.json`                      |
| `loadPlaybackPositions()`                       | 1023 | Reads saved positions from disk                                                     |

### Shutdown

| Function           | Line | Description                                                                                         |
| ------------------ | ---- | --------------------------------------------------------------------------------------------------- |
| `shutdown(signal)` | 5234 | Graceful exit: saves positions (unless `isUnwatchedQuit`), kills MPV, sends SessionsStop, closes WS |

### jf-mpv-osc integration

| Function                                   | Line | Description                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------ | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `handleOscAction(verb, arg)`               | 4781 | Handles actions from OSC. Verbs: `skip-segment`, `next-item`, `prev-item`, `set-sub`, `set-audio`, `set-sub-size`, `set-sub-position`, `set-sub-color`, `toggle-favorite`, `screenshot`, `set-fullscreen`, `unwatched-quit`, `syncplay-refresh`, `syncplay-join`, `syncplay-new`, `syncplay-disable`, `syncplay-toggle-pause` |
| `pushOscState(hasMedia)`                   | 4899 | Pushes state blob to OSC (queue, favorites, tracks, subtitle styling)                                                                                                                                                                                                                                                         |
| `pushOscSkipButton(label)`                 | 5111 | Pushes skip button label to OSC (or empty to hide)                                                                                                                                                                                                                                                                            |
| `toggleFavorite()`                         | 5193 | Toggles favorite via Jellyfin API and pushes updated state                                                                                                                                                                                                                                                                    |
| `setAssPrimaryColourOverride(colorOrNull)` | 796  | Sets/clears the `PrimaryColour` entry in `sub-ass-style-overrides` (ASS colour edit), preserving any entries from the user's mpv.conf                                                                                                                                                                                         |

Note on `unwatched-quit`: quits without saving a resume position anywhere (no local save, stop report at position 0) and resets the item to unwatched in Jellyfin. The `sub_style` state reports MPV's live values, so mpv.conf settings show through as current; for ASS/SSA tracks the colour reads `Style` until one is forced, since their colour comes from the subtitle style rather than `sub-color`.

Note on Tier 1 track lists: the `subtitles`/`audio` arrays come from `currentEpisodeInfo.mediaStreams`, which `fetchEpisodeInfo()` populates for **every** item type via its shared payload (Episode branch spreads `...info` and adds series-only fields). Never make that payload lopsided — a movie that omitted `mediaStreams` once hid every audio/subtitle option in the OSC. `tests/quality.test.mjs` guards this.

### Utility functions

| Function                 | Line | Description                                                                |
| ------------------------ | ---- | -------------------------------------------------------------------------- |
| `normalizeSubColor(raw)` | 830  | Normalizes mpv's `#AARRGGBB` (or `r/g/b/a` float) colour form to `#RRGGBB` |
| `redact(value)`          | 215  | Masks `api_key` and `X-Emby-Token` in log output for security.             |

## State management

All state is module-level variables. No state machine or stores — just mutable globals with flags to coordinate async operations.

### Core playback state

| Variable                 | Type   | Purpose                                                                    |
| ------------------------ | ------ | -------------------------------------------------------------------------- |
| `currentItemId`          | string | ID of currently playing item                                               |
| `currentPositionSeconds` | number | Current playback position in seconds                                       |
| `currentDuration`        | number | Duration of current item                                                   |
| `currentEpisodeInfo`     | object | Episode metadata (series name, season/episode numbers, next/prev episodes) |
| `playSessionId`          | string | Unique session ID for Jellyfin progress reports                            |

### Queue state

| Variable        | Type   | Purpose                                      |
| --------------- | ------ | -------------------------------------------- |
| `playQueue`     | array  | Ordered list of item IDs                     |
| `queuePosition` | number | Index into `playQueue` (-1 when not playing) |

### MPV / IPC state

| Variable               | Type    | Purpose                                                                                                                                                                 |
| ---------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mpvProcess`           | Process | Spawned MPV child process                                                                                                                                               |
| `ipcClient`            | Socket  | Unix socket connection to MPV IPC                                                                                                                                       |
| `ipcCommandId`         | number  | Auto-incrementing request ID for IPC commands                                                                                                                           |
| `isMpvPaused`          | boolean | Current pause state                                                                                                                                                     |
| `isMuted`              | boolean | Current mute state                                                                                                                                                      |
| `volumeLevel`          | number  | Current volume (0-100)                                                                                                                                                  |
| `mpvTrackList`         | array   | mpv `track-list` snapshot (ff-index ↔ per-type id mapping, refreshed on `file-loaded`)                                                                                  |
| `streamIndexMap`       | object  | `{toMpv, toJf}` explicit Jellyfin Index ↔ mpv track id maps (rebuilt on `file-loaded` and after external adds)                                                          |
| `fileLoadGeneration`   | number  | Bumped per `file-loaded` AND at navigation via `invalidateFileGeneration()` — stale async continuations (external stream adds, track-map rebuilds) bail when superseded |
| `queueLoadGeneration`  | number  | Bumped per `loadNewQueue` — a superseded queue run must not send playlist commands                                                                                      |
| `itemInfoCache`        | Map     | itemId → `{title, mediaStreams, mediaSourceId}` for the current queue (batch-fetched)                                                                                   |
| `externalStreamsAdded` | Set     | Sidecar stream URLs already added for the loaded file (cleared per file)                                                                                                |

### Coordination flags

| Variable                        | Type    | Purpose                                                                                                                                                                             |
| ------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isPlayingNext`                 | boolean | Prevents double-triggering episode transitions (30s timeout fallback)                                                                                                               |
| `isPlayingNextTimestamp`        | number  | Timestamp when `isPlayingNext` was set (for timeout)                                                                                                                                |
| `isNewQueueLoad`                | boolean | True during `loadNewQueue()` to suppress file-loaded handlers                                                                                                                       |
| `isReportingStop`               | boolean | Prevents duplicate stop reports; stays set until the next `reportPlaybackStart()`/`file-loaded` (clearing it when the stop lands lets a late progress report resurrect the session) |
| `isStoppingPlayback`            | boolean | Quit initiated/stop reported — suppresses progress reports until the next playback (mpv's phantom `pause=false` during exit must not outlive the stop report)                       |
| `reportChain`                   | Promise | Serialized playback-report chain — progress/stop/start reach the server in call order (fire-and-forget over separate connections otherwise races)                                   |
| `isUnwatchedQuit`               | boolean | Set by OSC `unwatched-quit`: suppress mark-watched and any resume save; item is reset to unwatched                                                                                  |
| `isSettingSubtitleFromJellyfin` | boolean | Echo prevention: true when subtitle change came from Jellyfin (5s timeout)                                                                                                          |
| `pendingQueries`                | Map     | Tracks outstanding IPC queries (must resolve all before cleanup)                                                                                                                    |
| `markedWatched`                 | Set     | Prevents duplicate "mark as watched" API calls (cleared on new file)                                                                                                                |
| `skippedSegmentIds`             | Set     | Tracks skipped intro/outro segments (cleared on new file)                                                                                                                           |

### DisplayMessage state

| Variable                         | Type   | Purpose                                     |
| -------------------------------- | ------ | ------------------------------------------- |
| `displayMessageTimeout`          | Timer  | Active OSD timeout (10s)                    |
| `displayMessageOriginalFontSize` | number | Font size before message (restored after)   |
| `displayMessageOriginalAlignX`   | string | Alignment X before message (restored after) |
| `displayMessageOriginalAlignY`   | string | Alignment Y before message (restored after) |

### Stream recovery state

| Variable                   | Type    | Purpose                                                                                                                                  |
| -------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `streamRecoveries`         | Map     | Per-item premature-EOF recovery attempts (cleared on a fresh Play)                                                                       |
| `STREAM_RECOVER_CAP`       | number  | Max recovery attempts per item (3)                                                                                                       |
| `STREAM_RECOVERY_GATE_MS`  | number  | How long the recovery gate waits for the server to answer before giving up (120s — large on purpose: the server needs time to come back) |
| `streamRecoveryGeneration` | number  | Bumped when playback is taken over (fresh Play / killMpv / shutdown) — aborts a pending gate                                             |
| `streamRecoveryInProgress` | boolean | Set while playMedia continues a recovered session (suppresses the stop report — no scrobble pair)                                        |
| `streamRecoveryResumePlay` | boolean | The recovery must come back PLAYING (the user was playing at the drop)                                                                   |

### Auto-skip & next-up state

| Variable           | Type    | Purpose                                              |
| ------------------ | ------- | ---------------------------------------------------- |
| `introSegments`    | array   | Cached intro/outro segments from MediaSegments API   |
| `skipIntroTimeout` | Timer   | Auto-skip delay timeout (3s)                         |
| `isInIntroSegment` | boolean | Currently inside an intro/outro segment              |
| `lastErrorOsdTime` | number  | Timestamp of last error OSD (30s rate limiting)      |
| `nextUpShown`      | boolean | Prevents duplicate next-up notifications per episode |

### Auth / connection state

| Variable         | Type    | Purpose                                                                                |
| ---------------- | ------- | -------------------------------------------------------------------------------------- |
| `accessToken`    | string  | Jellyfin JWT token                                                                     |
| `userId`         | string  | Jellyfin user ID                                                                       |
| `wsSockets`      | object  | `{primary, presence}` socket records (ws, timers, per-socket backoff/diagnostic state) |
| `seenMessageIds` | Set     | MessageId LRU (cap 200) — dedupe guard for any cross-socket fan-out                    |
| `reauthInFlight` | boolean | Prevents concurrent reauth when both sockets' probes hit 401                           |

### Constants

| Constant         | Value                                          | Purpose                                                                                                               |
| ---------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `NOISY_WS_TYPES` | `['KeepAlive', 'RefreshProgress', 'Sessions']` | Filtered from info-level logs to reduce noise. Used in both message handler and debug handler for unhandled messages. |

### Pending playback state (between command and MPV ready)

| Variable                       | Type   | Purpose                                                                   |
| ------------------------------ | ------ | ------------------------------------------------------------------------- |
| `pendingStreamUrl`             | string | URL to load when IPC connects                                             |
| `pendingStartSeconds`          | number | Start position for pending stream                                         |
| `pendingAudioStreamIndex`      | number | Audio stream to set after load                                            |
| `pendingSubtitleStreamIndex`   | number | Subtitle stream to set after load                                         |
| `requestedAudioStreamIndex`    | number | Sticky last server-requested audio track (re-applied after external adds) |
| `requestedSubtitleStreamIndex` | number | Sticky last server-requested subtitle track (same)                        |

## Modification patterns

### Adding a new config option

1. Add the option to `config.example.js` with a default value and comment
2. Add it to the `CONFIG` object in `shim.js` (search for `const CONFIG = {`): `optionName: userConfig.optionName || defaultValue`
3. Use `CONFIG.optionName` throughout the code
4. Add it to all three settings windows: the macOS panel (`macapp/Sources/PreferencesWindowController.swift`: field declaration, `setupUI` row, `loadConfig`, `saveConfig`), the Linux panel (`linuxapp/src/preferences.py`: `MANAGED_KEYS`, widget, `load_config`, `save_config`), and the Windows panel (`winapp/Windows/SettingsWindow.xaml(.cs)`). Without this the option is invisible to users of that platform. `tests/config.test.mjs` pins all three (and `apiKey` specifically for macOS).
5. Update AGENTS.md config table, README.md, CONTRIBUTING.md if relevant

### Adding a new PlaystateCommand

1. Add the `case` to `handleMessage()` under the `"Playstate"` switch (search for `command === 'Stop'`)
2. Implement the actual MPV command via `sendMpvCommand()`
3. If it requires new state, add a module-level variable with a clear name
4. Update `reportCapabilities()` to include the new command in `SupportedCommands`
5. Update AGENTS.md "Jellyfin API compliance" section

### Adding a new GeneralCommand

1. Add the `case` to `handleMessage()` under the `"GeneralCommand"` switch (search for `command === 'SetAudioStreamIndex'`)
2. Use the exact `GeneralCommandType` enum name from Jellyfin source — wrong names cause 400 errors
3. If it requires new MPV IPC, use `sendMpvCommand()` or `queryProperty()`
4. Update `reportCapabilities()` to include the new command
5. Update AGENTS.md "Jellyfin API compliance" section

### Adding a new log line (macapp interaction)

**⚠️ CRITICAL**: The macOS app parses stdout line-by-line. Every log line pattern must be:

1. Added to this document's "Log line contracts" table
2. Handled in all three parsers: `macapp/Sources/NodeProcessManager.swift:processLogLine`, `linuxapp/src/node_manager.py`, and `winapp/Core/NodeProcessManager.cs` (the "all platform apps parse the log line contracts" test fails until all three contain the string)
3. Never changed after release (would silently break the macOS app)

Use patterns like:

- `console.log('▶️ Starting next episode: <title>')` — parsed by Swift
- `console.log('ℹ️ ...')` — informational, not parsed
- `console.error('⚠️ ...')` — error, parsed as error notification

### Adding a new IPC property observer

1. Add `observe_property` command in `connectToMpvIpc()` (search for `observe_property`)
2. Add a `case` in `handleMpvEvent()` under `property-change`
3. Update the corresponding state variable
4. If the change should be reported to Jellyfin, include it in `reportPlaybackProgress()` fields

### Modifying the queue system

- `playQueue` is the source of truth for item order
- `queuePosition` tracks where we are
- MPV's native playlist must stay in sync with `playQueue`
- `loadNewQueue()` clears and rebuilds both
- `playNextEpisode()` / `playPreviousEpisode()` modify both
- `playlist-pos` property observer detects all playlist navigation and updates state
- Playlist entries must be created via `buildQueueM3u()` + `loadlist` (or `loadfile` for a single-entry replace) so entries carry display names — never raw URLs, which leak `ApiKey` into the stock OSC playlist view

## Platform-specific behavior

### macOS (`macapp/`)

- `build.sh` compiles Swift, bundles Node.js 26 LTS (arm64 or x64, not universal), deploys to `/Applications`
- `setupApplicationSupport()` always overwrites `shim.js` from the bundle on launch
- `NodeProcessManager.swift` spawns the shim, parses stdout via `processLogLine` on main thread
- `StatusBarController.swift` manages the menu bar icon (template images for light/dark mode)
- All windows use standard layering (no `.floating`)
- Config file location: `~/Library/Application Support/JellyfinMpvPlay/config.js`
- Log file location: `~/Library/Application Support/JellyfinMpvPlay/data/jellyfin-mpv-play-*.log` (timestamped)

### Linux (`linuxapp/`)

**Tray app (`linuxapp/`)** — Python/GTK3 system tray application:

- Uses AyatanaAppIndicator3 (falls back gracefully if `AyatanaAppIndicatorGlib` is available on newer distros)
- 10 modules: `main.py` (App), `tray.py` (TrayController), `node_manager.py` (NodeProcessManager), `config_parser.py`, `preferences.py`, `setup_wizard.py`, `log_viewer.py`, `about.py`, `help_window.py`, `notifications.py`
- Mirrors the macOS app: setup wizard, settings editor, log viewer, notifications, auto-restart on crash
- Spawns the same `shim.js` and parses stdout for state (same log line contracts)
- `build.sh` bundles Node.js + shim + Python source; `install.sh` installs to `~/.local` with XDG paths

**GTK3/PyGObject pitfalls learned during development:**

- `Gtk.Box(orientation=..., spacing=...)` keyword constructor raises `RuntimeError: field is not writable` on some PyGObject versions. Use `Gtk.Box()` + `set_orientation()` + `set_spacing()`.
- Setting `self.container = ...` on a `Gtk.Window` subclass triggers GObject property interception ("field is not writable"). Avoid attribute names that match GObject properties (`container`, `title`, `parent`, `child`, `visible`, `name`, etc.).
- `GLib.idle_add()` is required for ALL cross-thread GTK mutations — `threading.Thread` callbacks must marshal through it.
- `override_font`/`override_color` are deprecated since GTK 3.16 — use `Gtk.CssProvider` + style classes.
- `Gtk.STOCK_*` constants deprecated since 3.10 — use mnemonic strings like `"_Cancel"`.
- `add_with_viewport` deprecated since 3.8 — `scrolled.add()` auto-adds a viewport.
- Launcher scripts must resolve symlinks (`BASH_SOURCE[0]` resolves to the link path, not the target).
- Desktop entry `Icon=` with an absolute path is more reliable than icon-theme lookup.
- Always overwrite managed files (`shim.js`, `package.json`) on startup — the macOS app's `setupApplicationSupport` pattern. Only `config.js` is user data.

**Legacy launcher (`linuxapp/headless/`):**

- `launch.sh` detects headless config via node (`require(config).headless`), re-opens terminal if needed
- `--install-service` / `--uninstall-service` manages systemd user service
- `jellyfin-mpv-play.desktop` has Terminal=false (launch.sh handles terminal detection)
- `jellyfin-mpv-play.service` runs shim as systemd user service (Type=simple, Restart=on-failure)
- MPV args are minimal — user's `~/.config/mpv/mpv.conf` handles vo, hwdec, ao, cache, etc.
- Bundle carries its own `libatomic.so.1` in `lib/` (Node.js 25+ Linux binaries link against it; minimal distros may lack it) — `launch.sh` prepends it to `LD_LIBRARY_PATH`, CI fetches a pinned `libatomic1` `.deb` (SHA256-verified) at bundle time. `tests/quality.test.mjs` enforces both halves.

### Windows tray app (`winapp/`)

- C# on .NET 10, WPF windows, WinForms `NotifyIcon` for the tray. Zero NuGet dependencies. `EnableWindowsTargeting` in the csproj means `dotnet build winapp/JellyfinMpvPlay.csproj` compile-checks from macOS/Linux too.
- App data dir: `%APPDATA%\JellyfinMpvPlay` (config.js user data, `settings.json` selects the active config, `data/` shim state). `shim.js`/`package.json`/`config.example.js` are overwritten from the bundle on every start (macOS pattern); the shim finds deps via `NODE_PATH` pointing at the bundle's `node_modules`.
- Tray strings, menu structure, and the log-line contract are identical to macOS/Linux. `tests/log-contracts.test.mjs` pins the contract strings in all three parsers (`winapp/Core/NodeProcessManager.cs`, `macapp/Sources/NodeProcessManager.swift`, `linuxapp/src/node_manager.py`).
- The app talks to mpv over the named pipe (per-config default `\\.\pipe\mpv-ipc-<config>`) directly (pause/stop). The .NET pipe client wants the bare name, so `winapp` strips the `\\.\pipe\` prefix from `ipcSocketPath`.
- Graceful shim stop: attach to the child's hidden console and send `CTRL_C_EVENT` (node turns it into SIGINT, the shim runs `shutdown()`), then hard-kill after 5s. Do not swap this for `Process.Kill()`: the shim's stop report to Jellyfin and position save need the graceful path.
- Fernet key material uses `Dns.GetHostName()`, never `Environment.MachineName` (they differ on macOS). Since v1.19.3 the hostname is canonicalized (short form, `.local` stripped) on **write**, and decryption tries **every** hostname form — the macOS `.local` flap can no longer break stored secrets (`CanonicalHost`/`HostForms` in `winapp/Core/Fernet.cs`). `tests/fernet-interop.test.mjs` round-trips both directions against the `fernet` npm package.
- Settings follows the secret round-trip rule: decrypt `enc:` values on load, and on save re-emit an untouched field's stored token instead of re-encrypting. All three settings windows implement it (`tests/config.test.mjs` pins it); before the Windows port the macOS window could double-encrypt a stored token on save-without-retype.
- Start with Windows writes the HKCU `Run` key. A named mutex makes the second launch exit with a message (deliberate deviation: macOS/Linux allow double-launch).
- `winapp/build.ps1` assembles the bundle (Node pin from `.node-version`, SHA-verified like the other platforms); `winapp/installer.iss` is the per-user Inno Setup installer. `winapp/tools/make-icons.mjs` (macOS-only maintainer tool) regenerates `winapp/Assets` from the repo SVGs.
- Windows testing runs through `winapp/TEST-PLAN.md` (step IDs T01-T23) with `winapp/tests/smoke.ps1` collecting evidence. A scheduled automation in the maintainer's OpenCode session watches PR reports from the Windows machine and reacts; the test loop protocol is in the plan.
- Windows rendering gotchas (found in the test rounds, verified on Windows 11):
    - WinForms `ToolStrip` ignores `ThemeMode` entirely; the tray menu needs an explicit renderer (`winapp/Tray/DarkMenuRenderer.cs`). The base renderer paints hover/selection from the OS accent regardless of any color table.
    - Win11 WPF theme parts paint checked fills from the OS accent and `SystemColors` overrides leak into borders; re-templating check box/radio (`winapp/App.xaml`) was the only reliable fix.
    - GDI+ ClearType text on transparent bitmaps renders ghosted, and GDI `TextRenderer` smears icon fonts at small sizes. Vector-draw menu glyphs at 4x and downscale.
    - Native ToolStrip check glyphs clip at display scaling. Show state as `Image`, keep `Checked` set for UIA, and suppress the native glyph in `OnRenderItemCheck`.
    - Shell-executing `config.js` runs it in Windows Script Host. Use `ShellOpen.TextFile` (notepad) for config and log files.
    - PID liveness lies after force-kills (Windows reuses PIDs). The shim's instance lock trusts a heartbeat (`shim.js`, touched every 5s, stale after 25s) in addition to the PID.

### Windows CLI (`windows/`)

- `launch.bat` supports `--headless` flag and auto-detection from config.js via node (`require(config).headless`) — never text matching, comments in the config can't false-positive
- IPC socket path defaults to the per-config named pipe `\\.\pipe\mpv-ipc-<config>`
- Line endings should be CRLF
- Path quoting matters for special characters

## Error handling patterns

### IPC connection failure

`connectToMpvIpc()` retries up to 10 times with 500ms delay (via `attemptConnection()`). If all retries fail, `pendingStreamUrl` is set and `playMedia()` will spawn a fresh MPV when the next command arrives.

**IPC socket drops during shutdown are expected.** When mpv closes directly (window X button, not through the app's Stop/Quit), the socket gets `ECONNRESET` before the process exit event fires — state flags (`isStoppingPlayback`, `isShuttingDown`, `mpvProcess.exitCode`) are all still false at that moment. The error handler matches connection-reset codes (`ECONNRESET`, `EPIPE`, `EOF`, `ERR_STREAM`) alongside the state flags and logs `🔌 IPC socket closed` (info) instead of `⚠️ IPC error` (error). The "MPV not running, canceling IPC connection" retry message is also info-level. This prevents spurious error notifications on both macOS and Linux when the user closes mpv directly.

### WebSocket disconnect

`scheduleReconnect(sock)` starts a per-socket 1s probe loop (`GET /System/Info`, 800ms timeout) that connects the moment the server answers; WS connect attempts within it are paced 1s × 1.5 (30s cap). Logs "Server unavailable" only on the down-transition (no 1Hz spam). 401 from the probe triggers reauth (guarded by `reauthInFlight`) then `ensureSocketsConnected()`. OSDs only announce a lost connection when NO socket is open — single-socket swaps are silent.

### MPV process crash

`killMpv()` cleans up IPC client, resolves all `pendingQueries` with null, clears intervals. If `autoClose` is enabled, `shutdown()` is called.

### Pending queries timeout

`queryProperty()` has a default 5s timeout. If a query times out, it resolves with null and is removed from `pendingQueries`. `killMpv()` also resolves all pending queries on cleanup.

### Episode transition guard

`isPlayingNext` flag prevents double-triggering. Has a 30s timeout fallback: if `isPlayingNextTimestamp` is older than 30s, the flag is cleared and the transition proceeds.

### Duplicate API calls

- `markedWatched` Set prevents duplicate "mark as watched" calls (cleared on each new file load)
- `isReportingStop` flag prevents duplicate stop reports
- `isSettingSubtitleFromJellyfin` flag with 5s timeout prevents subtitle echo

### Stop report vs. progress report ordering

mpv emits a phantom `pause=false` ("Playback resumed") **while exiting** — the pause observer turns every pause change into a `POST /Sessions/Playing/Progress`, which can land AFTER `POST /Sessions/Playing/Stopped` (fire-and-forget over separate connections). Jellyfin's progress handler then re-stamps the session as playing and the server "disagrees" that playback stopped — intermittent, purely request-ordering. Defenses (all three needed):

- `isStoppingPlayback` set at quit-initiation (`shim-close`, `unwatched-quit`, `shutdown`, auto-close quits, mpv close handler) suppresses further progress reports
- `isReportingStop` stays set until the next `reportPlaybackStart()`/`file-loaded` — never clear it when the stop POST lands
- all playback reports serialize through `chainReport` (`reportChain`) so the server always processes progress before stop — and so a transition's `start(new)` can never overtake `stop(old)`
- **manual transitions must report start explicitly**: any path that pre-updates `queuePosition`/`currentItemId` before sending `playlist-next`/`playlist-prev`/`playlist-play-index` (playNextEpisode queue-advance / in-season / NextUp, playPreviousEpisode queue path) bypasses the `playlist-pos` handler's transition block — its guard is `newPos !== queuePosition`, already false by the time the event lands. Those paths call `beginPlaybackReporting()`; without it the server hears STOP for the old item and only PROGRESS for the new one (scrobblers miss the start, `playSessionId` goes stale). The `playlist-pos` `.catch` must call it too — reporting must never depend on the info fetch succeeding.

### Completed items leave NO resume position

A finished episode must end `Played=true` with zero `PlaybackPositionTicks`, locally and server-side. Jellyfin's stop handler runs `UpdatePlayState`, which writes `PlaybackPositionTicks` verbatim unless the reported position is past **its** `MaxResumePct` of **its** `RunTimeTicks` — with wrong runtime metadata a 99%-watched episode lands in the resume band, so the stop report re-writes a resume position _after_ `markItemAsWatched`'s `MarkPlayed(resetPosition:true)` cleared it: `Played=true + position>0`, which sticks in Continue Watching forever (jellyfin/jellyfin#17102). Defenses (all four needed):

- `reportPlaybackStop` reports `max(positionTicks, itemRuntimeTicks)` for completed items — i.e. at/over the item's own `RunTimeTicks`. That satisfies `pctIn > MaxResumePct || positionTicks >= RunTimeTicks - 1s` **regardless of whether the metadata matches the file**, so `UpdatePlayState` zeroes the position AND sets `playedToCompletion=true` on the `PlaybackStopped` event. Do NOT report 0 for completed items: `UpdatePlayState` skips every branch at 0 ticks and `playedToCompletion` stays false — scrobblers (jellyfin-ani-sync and friends) gate their entire sync on that flag and would silently never sync
- **Server-side resume points vanish below 5% of runtime — `UpdatePlayState`'s `MinResumePct` gate** (verified live 2026-12-24: stops at 4% land `PlaybackPositionTicks=0`, at 6% they save; `MinResumePct` default 5). "Ignore progress during the beginning" is deliberate Jellyfin design, so a watch under ~5% of the runtime (7:14 of a 2.4h film) keeps NO server resume point and that is correct behavior, not a bug — the shim's local store is the resume source of truth for short watches (other clients restart such items from 0). Two more branches of the same function: `pctIn > MaxResumePct` (default 90 — some servers raise it) or within 1s of runtime marks completed; and an item whose total runtime is under `MinResumeDurationSeconds` (300s) is marked PLAYED in the middle band (short videos get no resume at all)
- `isItemCompleted()` uses `markedWatched` OR 90% of the **effective runtime** (`effectiveRuntimeSeconds()`: the LONGER of mpv's measured `currentDuration` and the item's `itemRuntime`) — biased deliberately: false-unwatched leaves the item resumable, false-watched destroys the resume point. The played file decides completion against that ground truth; metadata can only make the bar higher, never lower
- `eof-reached` marks watched + reports stop for **every** finished file, not just the last in the playlist (the `playlist-pos` transition thresholds now call `isItemCompleted` too)
- no `savePlaybackPosition` for completed items — the mpv close handler used to re-save locally right after the watched-mark cleared the entry

### Stale-async guards (generation tokens)

Any async continuation that outlives the file or command it was started for must be generation-guarded, or it mutates state for the wrong item:

- `fileLoadGeneration` (bumped on `file-loaded` AND at navigation via `invalidateFileGeneration()`) guards `loadExternalStreams` and the track-setup IIFE — without it a skip during the item-info fetch `sub-add`s the OLD item's external subs into the NEW file and rebuilds `streamIndexMap` from mismatched streams/tracks (wrong `aid`/`sid` thereafter). Check after **every** await, including inside the deferred post-add callback. Bumping at navigation time matters: the replacement stream takes seconds to load over HTTP, so a stale callback can fire long before the next `file-loaded` (verified live — a skip in the post-add window applied the old item's requested subtitle to the new file).
- `queueLoadGeneration` (bumped per `loadNewQueue`) stops two rapid Play commands from interleaving playlist sends — the older run's `insert-at` chunks would land AFTER the newer run's `replace`.
- `playbackGeneration` (bumped in `playMedia`) guards the same way for the spawn path.

Pattern: `const gen = ++XGeneration;` at entry, `if (gen !== XGeneration) return;` after each await and before each side effect. Same class of bug: fire-and-forget writes whose order matters (unwatched-quit's DELETE vs the stop report's UserData write) must be sequenced on `chainReport`, not left to chance.

### Uncaught exceptions

Both `uncaughtException` and `unhandledRejection` handlers call `shutdown()` to ensure clean exit.

## Testing approach

**Run the suites as-is and read their own reporting.** `tests/e2e.live.mjs`
prints `✅ PASS`/`❌ FAIL` per test, then `========== SUMMARY: X passed, Y
skipped, Z failed ==========`, then `SKIPPED:`/`FAILED:` lists, and exits
nonzero on any failure. That SUMMARY line and the exit code are the verdict —
capture both. Never regex-filter or re-parse test output: a filter that
cannot match the word "passed" hides the tally, and `Select-Object -Last N`
hides middle failures. For long output, write it to a file and read the tail.

**WS resilience tests**: test 33 proves the server mechanism with raw sockets (two sockets = one session; session survives one close, dies with the last); test 34 is the user-visible acceptance test — the shim runs behind a TCP proxy in the suite and one connection is killed mid-flight while `/Sessions` is polled continuously (it must never blip). The proxy (`startWsProxy`) is also the pattern to reuse for any future network-glitch simulation — its `{ stallUpgrades: true }` mode keeps client sockets CONNECTING forever (test 37's shutdown regression: closeAllWs must not crash on them). Test 35 covers the apiKey URL/redaction contract; test 36 revokes the shim's token via a same-device re-login and asserts reauth recovery.

**Test-run hygiene**: every shim the suite spawns gets `JELLYFIN_MPV_NO_DIALOGS=1` — a test with a broken config must never raise the native error dialog on the user's desktop (it once did: a misconfigured proxy test popped "Authentication Failed"). Ad-hoc test shims must set it too. Identity checks in the suite must use mpv's `path` (never `filename` — for stream URLs that is just `stream?static=true&ApiKey=…` and cannot contain the item id).

**Scrobble isolation — the e2e suite must NEVER run as your real Jellyfin user.** Completed items report `PlaybackStopped` with `playedToCompletion=true` (the scrobbler contract — see below), and the jellyfin-ani-sync plugin syncs exactly those events (plus `TogglePlayed` saves when its `watchedTickboxUpdatesProvider` is on) to AniList/MAL for every user listed in its `UserConfig`. Running the suite as a scrobbling user leaks test watches to the tracker (observed live 2026-10-24: suite completions appeared on AniList). The suite therefore auto-provisions a dedicated user `jellyfin-mpv-play-e2e` (override with `E2E_USERNAME`/`E2E_PASSWORD`; password kept in `data/e2e-test-user.json`, created once via admin `POST /Users/New`, policy `EnableAllFolders`+`IsHidden`) and runs the shim AND all test API calls as it. Any user absent from the plugin's `UserConfig` is skipped by every sync path ("user does not exist in the plugins config file"). A preflight check refuses to start if the test user ever appears in that config. `cfg.username` is used ONLY for admin work: provisioning, test 35's `/Auth/Keys`, and the cross-user busy check (`GET /Sessions` shows other users' sessions only to admins). Side benefit: the suite never mutates the owner's UserData at all. **Do not add the test user to jellyfin-ani-sync.**

**Never run the live suite (or probes) while the owner is using the server** — it streams real library items and competes for remote bandwidth/transcode slots on a live viewer's stream. The suite refuses to start when any session has `NowPlayingItem` set (`--force` overrides). Ad-hoc probe scripts must use their own throwaway `DeviceId` AND their own throwaway user where they trigger playback — authenticating with the real device's id (e.g. the shim's `Matteo-Mac`) invalidates that device's live token and kicks its sockets ("System Shutdown" + reauth storms mid-playback), and completing playback as a scrobbling user leaks to AniList. Never log plugin configuration in probes — jellyfin-ani-sync's config contains provider API tokens.

**Automated tests** (`npm test`):

- `tests/log-contracts.test.mjs` — verifies macOS app contract patterns exist in shim.js, error patterns present, log function signature, no conflicts between new and existing log lines, and that all three platform parsers (macOS, Linux, Windows) contain every contract string
- `tests/config.test.mjs` — verifies config.example.js is valid JavaScript, all required options present, CONFIG object has all expected properties, all options documented, that every platform settings window manages every documented key (incl. `apiKey` and `wsPresenceSocket`), the secret round-trip rule, the per-config IPC socket derivation, and that the setup gate accepts passwordless configs
- `tests/quality.test.mjs` — verifies no duplicate keyboard shortcuts, all PlaystateCommand/GeneralCommand types handled, no hardcoded secrets, version consistency, SupportedCommands enum names, the generation/supersession pins, the e2e test-40 marker pair, and that prettier/gitattributes state is machine-stable
- `tests/fernet-interop.test.mjs` — round-trips Fernet config secrets between the C# `Fernet.cs` and the `fernet` npm package the shim uses (both directions plus a tamper check). Skips without a .NET 10+ SDK; CI's Windows job runs it unskipped
- `tests/enc-prefix.test.mjs` — behavioral pins that no config writer double-prefixes the `enc:` marker
- `tests/shim-runtime.test.mjs` — extracts the real `decryptConfigValue` from shim.js and executes it (passthrough, valid decrypt, doubled-prefix healing, corrupted/foreign tokens fail closed with a warning)
- `tests/config-parsers.test.mjs` — behavioral suite for the three config parsers through their public API (comment stripping, value forms, quote round-trip, field split/join, macOS crypto guards). Python runs everywhere; the C# (InteropCheck) and Swift (compiled driver) runners are skip-guarded on their toolchains
- `tests/linux-integrity.test.mjs` — drives the real Linux Python sources (self-call signatures, import hygiene); skip-guarded on Python
- `tests/linux-restart.test.mjs` — drives the real `node_manager.py` restart mechanics with a harness (the kill-fallback-must-not-hit-the-replacement bug is mutation-proven here); skip-guarded on Python
- `tests/probe-policy.test.mjs` — mirror + source pins for the Node-probe selection model shared by winapp/macapp (first success in priority order, bounded deadline, kill-on-timeout)
- `tests/launch-bat-probe.test.mjs` — runs the real `launch.bat` node probe under cmd.exe against a spaced path; Windows-only, skips elsewhere

**Manual testing** with a real Jellyfin server:

1. Starting the shim (`npm start`) and connecting from Jellyfin web UI
2. Testing Play/PlayNext/PlayLast queue behavior
3. Testing Playstate commands (Pause, Seek, Next/Prev track)
4. Testing DisplayMessage from Jellyfin dashboard
5. Testing subtitle switching from both sides
6. Testing headless mode (`headless: true` in config, check `data/shim-<configname>.log`)
7. Testing auto-close (`autoClose: true` in config)
8. Testing fullscreen (`fullscreen: true` in config)
9. On macOS: building the app and testing from the menubar
10. On Linux: testing `launch.sh --install-service` and systemd service
11. On Windows: testing `launch.bat --headless`

## Security considerations

- `config.js` is gitignored — contains server credentials
- **Config.js passwords and API keys are encrypted at rest** — Fernet (AES-128-CBC + HMAC-SHA256) with PBKDF2 key derivation (390k iterations, OWASP). Key derived from machine identity (canonical short hostname:username:jf-mpv-play; reads try every hostname form because macOS flaps to the `.local` mDNS name). Encrypted values start with `enc:`. Backward compatible — plain text still works. All platforms encrypt (macOS Swift `ConfigParser.encryptValue`, Linux Python `get_fernet().encrypt`, Windows `encrypt-config.js` script) and shim.js decrypts via `fernet` npm package. Written with `chmod 0o600` after saving.
- `data/jellyfin_token_{deviceId}.json` contains JWT tokens — never commit
- `data/.device-id` is machine-specific — never commit
- API tokens are logged in `getAuthHeaders()` debug output — be careful with logging
- `shim.js` reads `package.json` at runtime for version — never hardcode version strings
- The shim connects to Jellyfin over HTTP by default — HTTPS requires correct `serverUrl`
- `mpvFlags` user config is passed directly to MPV as command-line arguments — no sanitization (intentional, user controls their own machine)
- **Secrets redaction**: `redact()` function masks `api_key` and `X-Emby-Token` in log output. It is also the CodeQL `js/clear-text-logging` taint barrier — its name matches the sanitizer regex, and the barrier is the explicit `redact(...)` call node AT the log sink (a runtime `includes()` guard is not one). Any log interpolating env-derived values (e.g. `E2E_USERNAME`/`E2E_PASSWORD` in the e2e suite) must go through it; `tests/quality.test.mjs` pins both the shim and e2e call shapes
- **Token file permissions**: Data directory created with `chmod 0o700`, token files with `chmod 0o600`
- **Stale IPC socket cleanup**: `fs.unlinkSync()` called before spawning mpv to clean up stale sockets from previous crashes

## Log line contracts

`NodeProcessManager.swift:processLogLine` parses stdout from shim.js. It runs on the **main thread** (dispatched from background readability handler). Changing these patterns breaks the macOS app silently:

| Pattern in stdout                                                   | What Swift code does                                                                                       |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `WebSocket connection established`                                  | Status → connected, notification                                                                           |
| `Episode detected: <title>`                                         | Sets now-playing title, status → playing                                                                   |
| `Starting next episode: <title>`                                    | Updates now-playing title                                                                                  |
| `Starting previous episode: <title>`                                | Updates now-playing title                                                                                  |
| `Starting episode: <title>`                                         | Updates now-playing title (emitted for movies/music — non-episode items)                                   |
| `File loaded by MPV`                                                | Status → playing (fallback)                                                                                |
| `Playback paused`                                                   | Pause state on                                                                                             |
| `Playback resumed`                                                  | Pause state off                                                                                            |
| `No more episodes`                                                  | Clears now-playing, status → connected                                                                     |
| `Closing application` / `MPV closed` / `Process terminated`         | Clears now-playing, status → connected (`Process terminated` is logged by the macapp itself, not the shim) |
| Lines containing `error` (case-insensitive) / `fatal` / `❌` / `⚠️` | Error notification (throttled to one per 30s)                                                              |

stderr is also routed through `processLogLine` (prefixed with `STDERR:`), so error markers in stderr trigger error notifications.

Only the **primary** socket emits `WebSocket connection established` (contract line) and `Connected to Jellyfin`; the presence socket logs `Presence WebSocket established` / `Presence socket disconnected` — deliberately NOT containing any contract pattern so the macapp state is driven by the primary alone.

Title format for `Episode detected`: `SeriesName - SxEp - EpisodeName` (assembled at the call site in `getEpisodeInfo()`). Next/prev episode logs use the same format. `Starting episode:` carries the bare item title (movies/music).

## Gotchas

- `config.js` is gitignored. Missing file → `MODULE_NOT_FOUND` on start.
- `deviceId` must differ from `deviceName` per Jellyfin's device registration.
- `setupApplicationSupport()` always overwrites `shim.js` from the bundle on launch. This ensures rebuilds take effect.
- The bundled Node.js is arm64 or x64 depending on build machine — not universal.
- `processLogLine` mutates `isPlaying`, `isPaused`, `nowPlaying` — always runs on main thread (dispatched from GCD background thread in readability handler).
- `isStoppingPlayback` flag prevents stale log lines from corrupting state after user clicks Stop. Cleared when MPV closes.
- `pendingQueries` Map must resolve all promises before clearing — otherwise poll timer hangs forever.
- `isPlayingNext` flag prevents double-triggering of episode transitions. Has a 30s timeout fallback in case `loadfile` silently fails.
- `markedWatched` Set prevents duplicate "mark as watched" API calls. Cleared on each new file load.
- MPV args are minimal. User's `~/.config/mpv/mpv.conf` handles vo, hwdec, ao, cache, etc.
- **Stays in the fork network deliberately** — GitHub's "Leave fork network" drops issues, PRs and "other metadata" (that means the 350+ PR record and likely the release assets), which outweighs the cosmetic "forked from" tag.
- `gh` CLI defaults to upstream repo (JohnGlaus), not the fork. Run `gh repo set-default MrGameVlogger/jellyfin-mpv-play` or use `-R MrGameVlogger/jellyfin-mpv-play` with release commands.
- **`GITHUB_TOKEN` can never push workflow-file edits** — a push whose diff touches `.github/workflows/*` is rejected server-side ("refusing to allow a GitHub App to create or update workflow ... without `workflows` permission"), and `workflows: write` in a `permissions` block makes the whole workflow FAIL TO PARSE (422 "Unexpected value 'workflows'" — it is not in the schema). `contents: write` is not enough. This is why the bundled Node.js pin lives in `.node-version`, outside the workflow files. Any automation that must edit workflow files needs a PAT/App token with the workflows scope wired into `actions/checkout`'s `token:` input.
- **PRs created with `GITHUB_TOKEN` get no workflow runs** — the `pull_request` event lands in an approval-required state ("Approve workflows to run" banner in the merge box), and merging the PR without approving concludes the run as `failure` with **zero jobs** and no logs (looks like a workflow bug; it is the approval gate). A `GITHUB_TOKEN` push triggers nothing at all. Any workflow that opens PRs (currently `node-lts-bump.yml`) must create them with a PAT or GitHub App token so labeler/CI run normally.
- All windows use standard layering (no `.floating`). Status bar icons are template images — they adapt to light/dark mode automatically.
- `ConfigParser.swift` is the shared utility for config file parsing and Application Support paths. Used by AppDelegate, NodeProcessManager, and PreferencesWindowController.
- `Info.plist` has TWO version keys: `CFBundleVersion` (build number) and `CFBundleShortVersionString` (display version). Both must be updated when testing locally.
- `Info.plist` version is auto-synced by CI — don't edit manually for release builds. For local builds, use `sed -i '' 's/old/new/g' macapp/Info.plist`.
- Config file location: `~/Library/Application Support/JellyfinMpvPlay/config.js`
- Log file location: `~/Library/Application Support/JellyfinMpvPlay/data/jellyfin-mpv-play-*.log` (timestamped)

## Jellyfin API compliance

The shim handles three WebSocket message types: `Play`, `Playstate`, `GeneralCommand`.

**PlaystateCommand** — all 9 handled: Stop, Pause, Unpause, PlayPause, NextTrack, PreviousTrack, Seek, Rewind, FastForward.

**GeneralCommand** — SetAudioStreamIndex, SetSubtitleStreamIndex, SetVolume, VolumeUp/Down, Mute/Unmute/ToggleMute, SetRepeatMode, SetPlaybackOrder, DisplayMessage, PlayNext, ToggleFullscreen, SetShuffleQueue. (SkipIntro, SetSubtitleDelay and SetAudioDelay are ALSO handled, but they are NOT part of Jellyfin's `GeneralCommandType` enum as of Jellyfin 12.2 — the server can never send them; the handlers are kept only for forward compatibility and are reachable via the S key / jf-mpv-osc.)

**SyncPlay** — Full support:

- SyncPlayCommand: Unpause, Pause, Stop, Seek, SetPlaylistOrder, SetRepeatMode, SetShuffleMode
- SyncPlayGroupUpdate: GroupJoined, GroupLeft, GroupDoesNotExist, NotInGroup, LibraryAccessDenied, PlayQueue, StateUpdate (waiting/ready states)
- GetUTCTime: responds with UTC time for clock synchronization
- Group tracking: currentSyncPlayGroupId, currentSyncPlayGroupName

**PlayRequest fields used**: ItemIds, StartPositionTicks, PlayCommand (PlayNow/PlayShuffle), StartIndex, AudioStreamIndex, SubtitleStreamIndex.

**Progress reports include**: ItemId, PositionTicks, IsPaused, IsMuted, VolumeLevel, PlayMethod, PlaySessionId, CanSeek, RepeatMode, PlaybackOrder, MediaSourceId.

**SupportedCommands** must use exact `GeneralCommandType` enum names from Jellyfin source (`MediaBrowser.Model/Session/GeneralCommandType.cs`). Wrong names cause 400 errors. `tests/quality.test.mjs` validates every advertised name against the Jellyfin 12.2 enum. Note: `ClientCapabilitiesDto` has no `SupportsSync`/`SupportsRemoteControl`/`SupportsContentUploading` fields (Jellyfin discards them) — SyncPlay works purely via WebSocket messages.

**Shutdown**: Sends `SessionsStop` message before closing WebSocket to prevent zombie sessions.

**Jellyfin 12 notes** (verified against a live 12.x server): stream URLs use `ApiKey=` casing (thumbfast parses both); `GET /Users` returns ALL users to any authenticated caller (use `/Users/Me` when you want the caller's own user — an old `users[1]` pick would grab the wrong one); Trickplay metadata is nested `{itemId: {width: info}}` (≤10.9 sent `{width: [info]}`) — thumbfast-jellyfin v1.1.3+ parses both; a session disappears from `/Sessions` only when ALL of its WebSockets are down and reappears with the same id once any reconnects (the e2e suite's findSession waits for exactly that; tests 33-34 pin the dual-socket behavior).

**External (sidecar) stream delivery** (verified live): text subs at `/Videos/{itemId}/{mediaSourceId}/Subtitles/{index}/Stream.{format}` (srt/ass/vtt convert fine; bitmap formats like sup/pgs return 400 — no text conversion path, skip those); audio at `/Audio/{itemId}/stream?audioStreamIndex={index}&mediaSourceId={...}` — there is NO `/Videos/{id}/{ms}/Audio/{index}/stream` path (404).

## Historical context

This project started as a simple MPV shim for Jellyfin and grew significantly:

- **v1.0-v1.7**: Basic shim with manual episode navigation, no queue, no OSD, no headless mode
- **v1.8.0**: Major feature release — queue system, DisplayMessage OSD, subtitle sync, headless mode (Linux systemd), custom MPV flags, fullscreen, auto-close. All features built from scratch in `shim.js`.
- **v1.8.1**: Pre-release (no assets — CI failed due to missing sync-output directory)
- **v1.8.2**: Bug sweep — CI fix, Info.plist version stuck at 1.7.6, security audit, documentation overhaul
- **v1.8.3**: Documentation polish — README troubleshooting expanded, CONTRIBUTING architecture docs, AGENTS.md audit checklist, .editorconfig, signed commits
- **v1.9.0**: Feature release — auto-skip intros/outros, error OSD messages, next-up notification, better logging with structured format, automated tests, comprehensive bug audit (24+ fixes)
- **v1.9.1**: Bug fixes — audio loss on resume, seek race condition, error propagation, disableSkipIntro config option
- **v1.9.2**: Bug fixes — ConfigParser URL parsing, Preferences UI, queue load counter, headless detection, MPV stderr
- **v1.10.0**: Feature release — full season queue, NextUp for specials, playlist-pos observer, jf-mpv-osc integration (Tier 0-3), audit fixes (12 bug fixes, 8 audit fixes, 7 new tests)
- **v1.11.0**: Feature release — full SyncPlay support (commands, group updates, waiting/ready states, UTC time sync, OSC integration), SetShuffleQueue, SetSubtitleDelay, SetAudioDelay, ActivityLogEntry

Key architectural decisions:

- **No classes, no modules** — entire app is one procedural file with module-level state. This was intentional for simplicity and easy deployment (single file).
- **MPV native playlist** — leveraging MPV's built-in playlist rather than manual loadfile calls for each transition.
- **Log line contracts** — stdout parsing by macOS app created a hard API surface that must never change.
- **`package.json` as version source** — CI syncs versions to Info.plist and SECURITY.md automatically.

## Release workflow

1. Increment version in `package.json` (use `npm version X.Y.Z --no-git-tag-version`)
    - **Important:** `npm version` automatically updates both `package.json` and `package-lock.json`. Always use this command instead of manually editing version numbers. `--no-git-tag-version` is required — the tag is created manually in step 6 (`git tag -a`) and npm's auto-tag would collide.
2. Update `macapp/Info.plist` version to match:
    - Use `sed -i '' 's/old-version/new-version/g' macapp/Info.plist` (preserves formatting)
    - **Do NOT use PlistBuddy** — it reorders keys and changes indentation
    - Update both `CFBundleVersion` and `CFBundleShortVersionString`
3. Update `CHANGELOG.md` with release notes
4. Update `README.md` "Recent Releases" section:
    - Add the new version at the top of the list
    - Keep only the latest 4 releases in "Recent Releases"
    - **Move** the 5th release into the `<details><summary><b>Older releases</b></summary>` collapsible section
    - **NEVER delete a release entry** — always move it to the collapsible section
    - Place it at the top of the older releases list (before the previous older release)
5. Commit, push to a branch, and merge via PR
6. Create and push a version tag: `git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z`
7. The CI workflow (`.github/workflows/build.yml`) automatically:
    - Reads version from `package.json`
    - Generates release notes from CHANGELOG.md entries
    - Attests every release asset (SLSA build provenance + SPDX SBOM via
      `actions/attest@v4`) - the release round verifies each asset with
      `gh attestation verify <asset> -R MrGameVlogger/jellyfin-mpv-play` and
      the same command with `--predicate-type https://spdx.dev/Document/v2.3`
      for the SBOM, keeping the two-source digest record as the second layer

    - Builds macOS `.app` bundle (runs on `macos-latest`)
    - Builds Linux bundle with bundled Node.js (runs on `ubuntu-latest`)
    - Builds Windows bundle with bundled Node.js (runs on `windows-latest`)
    - Creates a GitHub Release with auto-generated notes and all 3 platform artifacts

### Release command gotchas

- `gh release create` needs explicit notes: `--notes-file` (or `-m`/`-F`).
  In non-interactive terminals it fails with "Terminal is dumb, but EDITOR
  unset / Please supply the message using either -m or -F option". Extract
  the CHANGELOG section into a file and pass it with `--notes-file`.
- Tag with `git tag -a vX.Y.Z -m "vX.Y.Z"` (step 6). A bare `git tag vX.Y.Z`
  fails in dumb terminals. If a tag is missing, `gh release create` will
  create it at the target commit.
- After the release lands, rebuild and deploy locally (`cd macapp && ./build.sh`)
  so /Applications matches the released revision. The running menubar app
  copies `shim.js` from the bundle at launch — a restart picks up the new
  code; the running mpv session can be left alone.

### PR description gotchas

When using `gh pr create --body`, the shell will interpret backticks, `$()`, and other special characters. Use one of these approaches:

- **Single quotes** around the entire body: `--body 'description with \`backticks\` and $(stuff)'`
- **Heredoc**: `--body "$(cat <<'EOF' ... EOF)"`
- **No backticks in body** — use plain text instead of inline code formatting

Example of what **NOT** to do (zsh will try to execute backtick contents):

```
gh pr create --body "Fixed `loadfile` command"  # BROKEN — zsh runs "loadfile" as a command
```

Example of correct approach:

```
gh pr create --body 'Fixed loadfile command'    # OK — plain text
```

`package.json` is the single source of truth for version. `shim.js` reads it at runtime. CI auto-syncs `Info.plist` into release artifacts, but **local builds require manual Info.plist updates**. The test `package.json version matches Info.plist version` will catch mismatches if Info.plist is included in the PR.

**Important**: `gh` may default to the upstream repo (JohnGlaus). Always use `-R MrGameVlogger/jellyfin-mpv-play` with release commands, or run `gh repo set-default MrGameVlogger/jellyfin-mpv-play` once.

### When to build locally

After making changes to `shim.js` (or any code), **always build and test locally before pushing**:

```bash
cd macapp && ./build.sh    # builds AND deploys to /Applications
open "/Applications/Jellyfin MPV Play.app"
```

- **Do NOT use `CI=true` for local testing** — that's only for CI pipelines. Local builds should deploy to `/Applications` so you can actually run and test the app.
- **Test the built app** — Launch it, connect to Jellyfin, play an episode, verify the fix works.
- **`npm test` is not enough** — Tests check syntax and contracts, but don't verify runtime behavior. A local build + manual test catches what tests can't.
- **After merging, redeploy** — `./build.sh` keeps `/Applications` current with main; the deployed bundle can run ahead of the latest _release_ (that is expected while fixes accumulate before tagging).

**⚠️ Never delete releases to reorder them** — GitHub release assets (zip files, etc.) are permanently deleted when a release is deleted. If you need to reorder releases, use the GitHub API to update `published_at` dates instead. Always download assets before deleting a release.

**⚠️ Don't be release-happy** — Batch related fixes into a single release. Do NOT release each individual fix as its own version. Investigate, test, and iterate BEFORE tagging. A release should be a coherent set of changes, not a trail of trial-and-error. If you make a fix that turns out to be wrong and needs reverting, that should happen in development — not as separate releases.

## GitHub workflow

- **Branch protection**: `main` requires PRs (force pushes and deletions blocked)
- **Merge strategy**: Squash merge (`--squash`) — one commit per PR
- **PR workflow**: Create branch → commit → push → `gh pr create` → `gh pr merge --squash` → delete branch
- **⚠️ NEVER push directly to `main`** — always create a branch and open a PR, even for docs or small fixes. The branch protection allows maintainer bypass but this should not be used.
- **Make PRs frequently during development** — Each logical change (bug fix, feature, docs update) should be its own PR. Don't batch everything into one giant PR at release time. Small, focused PRs are easier to review and merge. When you finish a fix or feature, commit it and make a PR immediately before moving on to the next task.
- **Dependabot**: Weekly npm dependency updates on Mondays
- **Node LTS bump** (`.github/workflows/node-lts-bump.yml`): Weekly check of the bundled Node.js pin (`.node-version` — the single source of truth read at build time by `macapp/build.sh` and `.github/workflows/build.yml`; `tests/quality.test.mjs` enforces the consumers). Same-major LTS patches open an auto-PR editing only `.node-version`; a new LTS major opens an evaluation issue (major runtime moves are deliberate). **The bump PR is created with the `jellyfin-mpv-play-bot` GitHub App token** (`actions/create-github-app-token@v3`; repo variable `APP_CLIENT_ID` + secret `APP_PRIVATE_KEY`), never the default `GITHUB_TOKEN` — PRs created with `GITHUB_TOKEN` land their `pull_request` workflows behind an "Approve workflows to run" gate, and merging one unapproved concludes the run as a zero-job failure. With the App token the labeler labels bot PRs like any other PR. The pin deliberately lives OUTSIDE `.github/workflows/` — `GITHUB_TOKEN` can never push workflow-file edits (see Gotchas).
- **Auto-labeler**: PRs auto-labeled by file paths (macos, shim, documentation, ci, dependencies, images, linux, windows)
- **Signed commits and tags**: SSH signing configured in global git config — all commits and tags should be signed

## Running a comprehensive audit

When asked to audit the entire project, run ALL of the following checks. Fix everything through PRs, never push directly to main.

### 1. Code audit

Read EVERY file completely. Do not skip or summarize. Check for:

**shim.js:**

- Race conditions (state mutated across async boundaries)
- Error handling gaps (silent catches, missing error paths)
- Dead code, unused variables, unreachable branches
- Platform issues (Windows paths, IPC socket cleanup)
- Memory leaks (event listeners, intervals, sets never cleared)
- Log message consistency (these are parsed by the macOS app — see "Log line contracts" above)
- Security (API keys in logs, token file permissions)
- Version consistency (`clientVersion` vs `package.json`)

**macapp/Sources/\*.swift (all 11 files):**

- NSObject inheritance for classes using @objc selectors
- Thread safety (properties mutated from multiple threads)
- Memory leaks (retain cycles in closures, missing [weak self])
- Missing error handling
- Deprecated APIs vs minimum macOS version
- Duplicate code across files (shared utilities)
- Logic bugs (state desync, unreachable code)

**macapp/build.sh:**

- curl flags (-f for fail on HTTP errors)
- Architecture handling
- Missing error messages

**linuxapp/headless/launch.sh:**

- Symlink resolution
- Error handling (set -e interactions)
- Exit codes on signals
- File existence checks

**windows/launch.bat:**

- Path quoting (special characters)
- Error handling
- Line endings (should be CRLF)

**linuxapp/headless/jellyfin-mpv-play.desktop:**

- Exec line correctness (test with $0 = _)
- Icon reference
- Spec compliance (Version field, Categories)

**config.example.js:**

- Platform-specific defaults
- Comment accuracy

### 2. Documentation audit

Read ALL docs completely. Check for:

**README structure:**

- "Recent Releases" section shows only the latest 4 releases
- All older releases are inside the `<details><summary><b>Older releases</b></summary>` collapsible section
- Broken/superseded releases have strikethrough (`~~text~~`)
- Never delete release entries — move them to the collapsible section
- Never create duplicate collapsible sections

**Version consistency:**

- package.json version matches Info.plist (auto-synced by CI)
- shim.js reads from package.json (no hardcoded version)
- CHANGELOG.md has entry for current version
- README.md "Recent Releases" lists current version
- SECURITY.md supported versions table is current
- CONTRIBUTING.md references are accurate

**Content accuracy:**

- Line counts match actual file sizes
- Release workflow matches actual CI behavior
- All links are valid (format-wise)
- No stale information from previous versions
- Platform-specific instructions are correct

**Files to check:**

- README.md
- AGENTS.md
- CHANGELOG.md
- SECURITY.md
- CONTRIBUTING.md
- CODE_OF_CONDUCT.md
- config.example.js
- .github/pull_request_template.md
- .github/ISSUE_TEMPLATE/*.md
- .github/copilot-instructions.md
- .github/skills/code-review/SKILL.md

### 3. CI/CD audit

Check all GitHub features:

**Workflows:**

- Build & Release: does it trigger on tags? Does it build all 3 platforms? Are release notes correct?
- Labeler: are all file patterns correct? Any overlaps? Any missing patterns?
- CodeQL: is it running? 0 alerts? Correct languages?
- Dependabot: correct ecosystems (npm + github-actions)?

**Run these commands:**

```
gh api repos/MrGameVlogger/jellyfin-mpv-play/actions/workflows -q '.workflows[] | "\(.name) [\(.state)]"'
gh run list -R MrGameVlogger/jellyfin-mpv-play --limit 10
gh api repos/MrGameVlogger/jellyfin-mpv-play/code-scanning/default-setup -q '{languages: .languages, state: .state}'
gh api repos/MrGameVlogger/jellyfin-mpv-play/code-scanning/alerts -q 'length'
gh api repos/MrGameVlogger/jellyfin-mpv-play -q '.security_and_analysis'
```

**Check for:**

- Stale branches (should only be `main`)
- Open PRs (should be none unless work is in progress)
- Failed workflow runs and their error logs
- Release assets (all 3 platforms present)
- Release notes quality (no CI noise, correct categorization)

### 4. Version release check

If a release was recently created, verify:

- Tag points to the correct commit
- Release notes match what's actually in the build
- All 3 platform bundles are present
- No code fixes listed that aren't in the build
- Downloads table has correct version-specific filenames

### 5. Post-audit

After fixing everything:

- All fixes go through PRs (never push to main)
- Update CHANGELOG.md if code changes were made
- If version was bumped, update Info.plist, CHANGELOG.md, README.md in the same PR
- Clean up any stale local branches
- Run `git status` to verify clean working directory
