import { test } from 'node:test';

// Whitespace-tight view of a source file: pins below match code SHAPES, and a
// formatter re-wrap must never flip a pin's verdict (nor let a negative pin
// silently become vacuous).
const tight = (s) => s.replace(/\s+/g, '');
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

test('no duplicate keyboard shortcuts in Swift files', () => {
    const sourcesDir = 'macapp/Sources';
    const swiftFiles = fs
        .readdirSync(sourcesDir)
        .filter((f) => f.endsWith('.swift'))
        .map((f) => path.join(sourcesDir, f));

    for (const file of swiftFiles) {
        const content = fs.readFileSync(file, 'utf8');
        const keyEquivs = [];
        const regex = /keyEquivalent:\s*"([^"]*)"/g;
        let match;
        while ((match = regex.exec(content)) !== null) {
            if (match[1] !== '') {
                // ignore empty key equivalents
                keyEquivs.push({
                    key: match[1],
                    line: content.substring(0, match.index).split('\n').length,
                });
            }
        }

        // Same key with DIFFERENT modifier masks is legal (e.g. Hide ⌘H and
        // Hide Others ⌘⌥H — the standard macOS pair). Only identical (key, mask)
        // pairs are duplicates; a keyEquivalentModifierMask set within a few lines
        // of the keyEquivalent distinguishes them.
        const lines = content.split('\n');
        const maskOf = (line) => {
            // only a mask assigned to the same variable counts — otherwise a nearby
            // mask (e.g. Hide Others ⌘⌥H next to Hide ⌘H) would be attributed twice
            const varMatch = (lines[line] || '').match(
                /(?:let|var)\s+(\w+)\s*=/,
            );
            if (varMatch) {
                for (
                    let i = line + 1;
                    i < Math.min(line + 3, lines.length);
                    i++
                ) {
                    const m = lines[i].match(
                        /^\s*(\w+)\.keyEquivalentModifierMask\s*=\s*(.*)/,
                    );
                    if (m && m[1] === varMatch[1]) return m[2].trim();
                }
            }
            return '.command'; // NSMenuItem default
        };
        const seen = new Map();
        for (const { key, line } of keyEquivs) {
            const id = key + '|' + maskOf(line - 1);
            if (seen.has(id)) {
                assert.fail(
                    `Duplicate keyEquivalent "${key}" in ${file} (lines ${seen.get(id)} and ${line})`,
                );
            }
            seen.set(id, line);
        }
    }
});

test('all PlaystateCommand types are handled', () => {
    const shim = fs.readFileSync('shim.js', 'utf8');

    const playstateCommands = [
        'Stop',
        'Pause',
        'Unpause',
        'PlayPause',
        'NextTrack',
        'PreviousTrack',
        'Seek',
        'Rewind',
        'FastForward',
    ];

    for (const cmd of playstateCommands) {
        assert(
            shim.includes(`'${cmd}'`) || shim.includes(`"${cmd}"`),
            `PlaystateCommand not handled: "${cmd}"`,
        );
    }
});

test('all GeneralCommand types are handled', () => {
    const shim = fs.readFileSync('shim.js', 'utf8');

    const generalCommands = [
        'SetAudioStreamIndex',
        'SetSubtitleStreamIndex',
        'SetVolume',
        'VolumeUp',
        'VolumeDown',
        'Mute',
        'Unmute',
        'ToggleMute',
        'SetRepeatMode',
        'DisplayMessage',
        'PlayNext',
        'ToggleFullscreen',
    ];

    for (const cmd of generalCommands) {
        assert(
            shim.includes(`'${cmd}'`) || shim.includes(`"${cmd}"`),
            `GeneralCommand not handled: "${cmd}"`,
        );
    }
});

test('no hardcoded secrets in source files', () => {
    const secretPatterns = [
        /api_key=[a-f0-9]{32}/i, // Full API keys in URLs
        /password:\s*'[^\s']{12,}'/, // hardcoded passwords (12+ chars, no spaces)
        /Bearer\s+[A-Za-z0-9\-._~+\/]{40,}/, // Bearer tokens (40+ chars)
    ];
    // Positive controls: each pattern must still detect a known-bad sample, so
    // an accidental weakening cannot pass the scan by going vacuous.
    const secretProbes = [
        'api_key=0123456789abcdef0123456789abcdef',
        "password: 'hunter2hunter2'",
        `Bearer ${'A'.repeat(40)}`,
    ];
    secretPatterns.forEach((pattern, i) =>
        assert(
            pattern.test(secretProbes[i]),
            `secret pattern ${i} has gone vacuous; it no longer detects its probe sample`,
        ),
    );

    const filesToCheck = ['shim.js', 'config.example.js'];

    for (const file of filesToCheck) {
        const content = fs.readFileSync(file, 'utf8');
        for (const pattern of secretPatterns) {
            const match = content.match(pattern);
            assert(
                match === null,
                `Potential hardcoded secret in ${file}: ${match?.[0]?.substring(0, 50)}...`,
            );
        }
    }
});

test('package.json version matches Info.plist version', () => {
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    const plist = fs.readFileSync('macapp/Info.plist', 'utf8');

    const plistVersionMatch = plist.match(
        /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/,
    );
    assert(
        plistVersionMatch,
        'CFBundleShortVersionString not found in Info.plist',
    );

    assert.strictEqual(
        pkg.version,
        plistVersionMatch[1],
        `Version mismatch: package.json has ${pkg.version}, Info.plist has ${plistVersionMatch[1]}`,
    );
});

test('bundled Node.js pin is a single source of truth in .node-version', () => {
    const pinFile = fs.readFileSync('.node-version', 'utf8').trim();
    assert(
        /^\d+\.\d+\.\d+$/.test(pinFile),
        `.node-version pin "${pinFile}" is not a concrete x.y.z version`,
    );

    const buildSh = fs.readFileSync('macapp/build.sh', 'utf8');
    const workflow = fs.readFileSync('.github/workflows/build.yml', 'utf8');

    assert(
        buildSh.includes('.node-version'),
        'macapp/build.sh must read the pin from .node-version',
    );
    assert(
        !/^NODE_VERSION="\d/m.test(buildSh),
        'macapp/build.sh must not hardcode NODE_VERSION',
    );

    assert(
        workflow.includes('.node-version'),
        '.github/workflows/build.yml must read the pin from .node-version',
    );
    assert(
        !/NODE_VERSION:\s*'\d/.test(workflow),
        '.github/workflows/build.yml must not hardcode NODE_VERSION (GITHUB_TOKEN cannot push workflow-file edits, so the pin must live outside .github/workflows/)',
    );
});

test('macOS deployment floor is consistent across Info.plist and build.sh', () => {
    const plist = fs.readFileSync('macapp/Info.plist', 'utf8');
    const buildSh = fs.readFileSync('macapp/build.sh', 'utf8');

    const plistMatch = plist.match(
        /<key>LSMinimumSystemVersion<\/key>\s*<string>([\d.]+)<\/string>/,
    );
    const envMatch = buildSh.match(/MACOSX_DEPLOYMENT_TARGET=([\d.]+)/);
    const targetMatch = buildSh.match(/-target "\$ARCH-apple-macos([\d.]+)"/);

    assert(plistMatch, 'LSMinimumSystemVersion not found in Info.plist');
    assert(envMatch, 'MACOSX_DEPLOYMENT_TARGET not found in build.sh');
    assert(targetMatch, 'swiftc -target macos floor not found in build.sh');

    assert.strictEqual(
        plistMatch[1],
        envMatch[1],
        `macOS floor mismatch: Info.plist says ${plistMatch[1]}, build.sh MACOSX_DEPLOYMENT_TARGET says ${envMatch[1]}`,
    );
    assert.strictEqual(
        plistMatch[1],
        targetMatch[1],
        `macOS floor mismatch: Info.plist says ${plistMatch[1]}, swiftc -target says ${targetMatch[1]}`,
    );
});

test('Linux bundle ships its own libatomic and launch.sh exports LD_LIBRARY_PATH', () => {
    const workflow = fs.readFileSync('.github/workflows/build.yml', 'utf8');
    const launchSh = fs.readFileSync('linuxapp/headless/launch.sh', 'utf8');

    assert(
        workflow.includes('libatomic1_') && workflow.includes('libatomic.so.1'),
        'build.yml must bundle a pinned libatomic1 into the Linux bundle (Node.js 25+ Linux binaries link against libatomic.so.1)',
    );
    assert(
        /LIBATOMIC_SHA256="[0-9a-f]{64}"/.test(workflow),
        'the bundled libatomic .deb must be pinned by SHA256',
    );
    assert(
        launchSh.includes('LD_LIBRARY_PATH') &&
            launchSh.includes('"$SCRIPT_DIR/lib"'),
        'linuxapp/headless/launch.sh must export LD_LIBRARY_PATH pointing at the bundled lib/ dir',
    );
});

test('SupportedCommands uses exact Jellyfin enum names', () => {
    const shim = fs.readFileSync('shim.js', 'utf8');

    // Complete GeneralCommandType enum from Jellyfin 12.2 (/api-docs/openapi.json).
    // Any other name makes POST /Sessions/Capabilities/Full fail with 400 and the
    // server then never sends us commands.
    const jellyfinGeneralCommandTypes = [
        'MoveUp',
        'MoveDown',
        'MoveLeft',
        'MoveRight',
        'PageUp',
        'PageDown',
        'PreviousLetter',
        'NextLetter',
        'ToggleOsd',
        'ToggleContextMenu',
        'Select',
        'Back',
        'TakeScreenshot',
        'SendKey',
        'SendString',
        'GoHome',
        'GoToSettings',
        'VolumeUp',
        'VolumeDown',
        'Mute',
        'Unmute',
        'ToggleMute',
        'SetVolume',
        'SetAudioStreamIndex',
        'SetSubtitleStreamIndex',
        'ToggleFullscreen',
        'DisplayContent',
        'GoToSearch',
        'DisplayMessage',
        'SetRepeatMode',
        'ChannelUp',
        'ChannelDown',
        'Guide',
        'ToggleStats',
        'PlayMediaSource',
        'PlayTrailers',
        'SetShuffleQueue',
        'PlayState',
        'PlayNext',
        'ToggleOsdMenu',
        'Play',
        'SetMaxStreamingBitrate',
        'SetPlaybackOrder',
    ];

    // Find the SupportedCommands block (may span multiple lines)
    const startIdx = shim.indexOf('SupportedCommands:');
    assert(startIdx !== -1, 'SupportedCommands not found');
    const endIdx = shim.indexOf(']', startIdx);
    const block = shim.substring(startIdx, endIdx);

    const advertised = [...block.matchAll(/['"]([A-Za-z]+)['"]/g)].map(
        (m) => m[1],
    );
    assert(advertised.length > 0, 'no SupportedCommands parsed');

    for (const cmd of advertised) {
        assert(
            jellyfinGeneralCommandTypes.includes(cmd),
            `SupportedCommands contains "${cmd}" which is not a Jellyfin GeneralCommandType — the server will reject the capabilities request with 400`,
        );
    }

    // Commands the shim implements — must be advertised or the server never sends them
    for (const cmd of [
        'Play',
        'PlayState',
        'PlayNext',
        'SetShuffleQueue',
        'SetAudioStreamIndex',
        'SetSubtitleStreamIndex',
        'SetRepeatMode',
        'SetPlaybackOrder',
        'Mute',
        'Unmute',
        'ToggleMute',
        'VolumeUp',
        'VolumeDown',
        'SetVolume',
        'DisplayMessage',
        'ToggleFullscreen',
    ]) {
        assert(advertised.includes(cmd), `SupportedCommands missing: "${cmd}"`);
    }
});

test('regression guards for verified mpv and Jellyfin semantics', () => {
    const shim = fs.readFileSync('shim.js', 'utf8');

    // mpv playlist-clear keeps the currently played file — rebuilding with
    // playlist-clear + playlist-play-index plays the wrong entry. Verified on
    // mpv 0.41. Use loadfile replace + insert-at (loadNewQueue) or keep the
    // current entry and insert around it (SetShuffleQueue).
    assert(
        !tight(shim).includes("set_property',['playlist-pos'"),
        'set_property playlist-pos is not guaranteed to start playback — use playlist-play-index',
    );

    // mpv has no runtime shuffle property; --shuffle only applies at load time.
    // Verified on mpv 0.41: playlist-shuffle / playlist-unshuffle do the work.
    assert(
        !tight(shim).includes("set_property',['shuffle'"),
        'set_property shuffle is a no-op — use playlist-shuffle / playlist-unshuffle',
    );

    // axios serializes array params with PHP-style brackets which ASP.NET does
    // not bind — Jellyfin then ignores the includeSegmentTypes filter. Verified
    // against a live Jellyfin 12.2 server.
    assert(
        tight(shim).includes('paramsSerializer:{indexes:null}'),
        'MediaSegments query must use repeated keys (paramsSerializer indexes: null)',
    );

    // Jellyfin stream indices are global ff-indices; mpv aid/sid are per-type ids.
    assert(
        shim.includes('function jellyfinStreamIndexToMpvId') &&
            shim.includes('function mpvTrackIdToJellyfinIndex'),
        'stream index <-> mpv track id mapping helpers must exist',
    );

    // Verified on mpv 0.41: playlist/N/title is read-only and loadfile's per-file
    // force-media-title only lands after an entry opens. In-memory M3U entries via
    // loadlist are the only way to show names instead of raw stream URLs (which
    // carry the ApiKey token) in the stock OSC playlist.
    assert(
        shim.includes('function buildQueueM3u') &&
            tight(shim).includes("sendMpvCommand('loadlist'"),
        'queue loads must go through titled M3U playlists (loadlist) for the stock OSC',
    );

    // External (sidecar) streams are not in the static container stream — without
    // sub-add/audio-add a movie whose subs are all external has no subtitle tracks
    // in mpv at all.
    assert(
        tight(shim).includes("sendMpvCommand('sub-add'") &&
            tight(shim).includes("sendMpvCommand('audio-add'"),
        'external streams must be added to mpv via sub-add/audio-add',
    );

    // Jellyfin Index is not the container ff-index when external streams exist
    // (externals are numbered first) — mapping must be explicit, not ff-index only.
    assert(
        shim.includes('function buildStreamIndexMap'),
        'explicit Jellyfin<->mpv stream index map must exist',
    );

    // mpv emits a phantom pause=false while exiting; the resulting progress POST
    // can land AFTER the stop POST and Jellyfin then re-marks the session as
    // playing. Progress must be suppressed once stopping, the stopped state must
    // persist until the next playback starts, and the stop must chain behind any
    // in-flight progress POST. Verified in a live session: the server kept showing
    // the movie as playing after a clean quit.
    assert(
        /function reportPlaybackProgress[\s\S]{0,400}isStoppingPlayback/.test(
            shim,
        ),
        'reportPlaybackProgress must be suppressed while stopping',
    );
    assert(
        shim.includes('function chainReport') &&
            shim.split('function chainReport').length - 1 === 1 &&
            (shim.match(/chainReport\(/g) || []).length >= 3,
        'playback reports must be serialized through the shared chain',
    );
    assert(
        !/Playback stop reported correctly';\s*\n\s*isReportingStop = false;/.test(
            shim,
        ),
        'isReportingStop must NOT be cleared when the stop report lands (it resurrects the session)',
    );
    assert(
        shim.includes('Playback stop reported correctly'),
        "the isReportingStop negative pin's anchor is gone from shim.js; update the pin",
    );

    // Paths that pre-update queuePosition/currentItemId before navigating mpv
    // bypass the playlist-pos handler's transition block (its guard is
    // newPos !== queuePosition) — without an explicit start report the server
    // hears STOP for the old item and only PROGRESS for the new one. Verified
    // against live logs: native auto-advance reports start, manual skips did not.
    const transitionBlock = shim.slice(
        shim.indexOf('async function playNextEpisode'),
    );
    const beginCount = (
        transitionBlock.match(/beginPlaybackReporting\(/g) || []
    ).length;
    assert(
        shim.includes('function beginPlaybackReporting') && beginCount >= 4,
        'every manual transition (queue next/prev, in-season advance, NextUp) must call beginPlaybackReporting',
    );

    // Async continuations that outlive the file/play they were started for must
    // be generation-guarded: without it, a skip during an item-info fetch adds
    // the OLD item's external subs to the NEW file and rebuilds the index map
    // from mismatched streams/tracks (and two rapid Plays interleave playlist
    // sends). Verified live: fast-skip corrupted the new file's track list.
    assert(
        /fileLoadGeneration/.test(shim) &&
            /loadExternalStreams\(itemId,fileGen\)/.test(tight(shim)) &&
            shim.split('invalidateFileGeneration()').length - 1 >= 5,
        'external stream loading must be generation-guarded AND invalidated at navigation time',
    );
    assert(
        /queueLoadGeneration/.test(shim) &&
            /qgen !== queueLoadGeneration/.test(shim),
        'loadNewQueue must be superseded by a newer Play (generation check)',
    );
    // e2e test 40 waits for this marker to prove the two rapid Plays really
    // interleaved. Marker + wait must exist as a pair: without them the live
    // test passes vacuously (both Plays simply load in turn and the guard is
    // never exercised).
    // The marker must exist at BOTH supersession layers: the handler-level
    // generation checks cancel two rapid Plays before loadNewQueue is usually
    // entered (verified live - the loadNewQueue-only marker never fired), so a
    // marker only at loadNewQueue's windows cannot prove the interleaving.
    assert(
        shim.includes(
            "log('debug', 'queue', 'Queue load superseded by a newer Play')",
        ) &&
            shim.includes(
                "log('debug', 'queue', 'Play command superseded by a newer Play')",
            ) &&
            fs
                .readFileSync('tests/e2e.live.mjs', 'utf8')
                .includes("'superseded by a newer Play'"),
        'both supersession layers must log the marker e2e test 40 waits for (and the test must wait for the shared substring)',
    );
    // The IPC-connect loader must supersede against a loadNewQueue too: that
    // path bumps queueLoadGeneration (not playbackGeneration) and installs its
    // own queue playlist, so a stale post-fetch append would duplicate it.
    assert(
        tight(shim).includes(
            '!pendingStreamUrl||gen!==playbackGeneration||qgen!==queueLoadGeneration',
        ),
        'the IPC-connect loader must re-check queueLoadGeneration after its info fetch',
    );
    assert(
        /transitionGeneration/.test(shim) &&
            /tgen !== transitionGeneration/.test(shim),
        'transition continuations must be supersession-guarded (generation check)',
    );
    assert(
        /playCommandGeneration/.test(shim) &&
            /playSuperseded\(gen\)/.test(shim),
        'the Play handler must be supersession-guarded (generation check)',
    );
    // Count floors (audit F-2/F-3 completion): existence pins cannot tell one
    // guarded continuation from all of them. These floors must never drop;
    // grow guards and their floor together.
    assert(
        (shim.match(/tgen !== transitionGeneration/g) || []).length >= 16,
        'every transition continuation must bail when superseded (guard-count floor: playlist-pos chains, playNext queue and nextEpisode, NextUp, playPrev queue and cross-season)',
    );
    assert(
        (shim.match(/\+\+transitionGeneration/g) || []).length >= 6,
        'every navigation path must bump transitionGeneration (bump-count floor: playlist-pos, playNext queue, playNext nextEpisode, NextUp, playPrev queue, playPrev cross-season)',
    );
    assert(
        (shim.match(/playSuperseded\(gen\)/g) || []).length >= 4,
        'the Play handler must re-check its generation after each await AND on the rejection path',
    );
    // The instance lock must not trust mtime alone (sleep/wake makes a live
    // owner's lock look stale) and must not clobber a live owner's lock. These
    // pins match the guard shapes at their CALL SITES (whitespace-tight): the
    // bare identifiers also match the isSameProcess definition and the
    // ownsLock declarations, so a polarity flip or a deleted check must fail
    // here rather than slip past a definition-only match.
    const tShim = tight(shim);
    assert(
        tShim.includes('functionisSameProcess(lockData){'),
        "isSameProcess must be defined (proves the lock's PID still belongs to the process that wrote it)",
    );
    assert(
        /if\(lockAge>LOCK_STALE_MS&&!isSameProcess\(lockData\)&&lockData\.pid!==process\.pid\)\{[\s\S]{0,420}?fs\.unlinkSync\(lockFile\);\}elseif\(lockAge>LOCK_STALE_MS&&lockData\.pid===process\.pid\)\{/.test(
            tShim,
        ),
        'the stale-lock steal must require !isSameProcess(lockData) (proven PID reuse) before fs.unlinkSync(lockFile), never mtime alone',
    );
    assert(
        (tShim.match(/ownsLock=false;/g) || []).length >= 2,
        'both duplicate-instance paths (allow-duplicates and chosen-to-continue) must set ownsLock = false',
    );
    assert(
        tShim.includes('if(ownsLock){try{fs.writeFileSync(lockFile,'),
        "only the lock owner may write the lock file (a duplicate must not clobber the running owner's lock)",
    );
    assert(
        /lockHeartbeat=setInterval\(\(\)=>\{if\(!ownsLock\)(\{return;\}|return;)/.test(
            tShim,
        ),
        'the lock heartbeat must early-return on !ownsLock (a non-owner must never touch the owner lock)',
    );
    // An aborted Play must re-anchor reporting to the still-playing previous
    // item instead of leaving a dead session (audit F-5). Pinned as a shape on
    // a comment-stripped view: a comment carrying the literal satisfied the
    // old regex (mutation-proven), so the call must live inside the closure.
    const tightNoComment = tight(
        shim.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' '),
    );
    assert(
        (tightNoComment.match(/abortToPrevious\(\);/g) || []).length >= 3,
        'loadNewQueue aborts must route through abortToPrevious (call-count floor: fetch failure, not-found, non-playable)',
    );
    assert(
        /constabortToPrevious=\(\)=>\{[\s\S]{0,800}?reportPlaybackStart\(previousItemId\);/.test(
            tightNoComment,
        ),
        'loadNewQueue aborts must re-anchor reporting to the previous item (reportPlaybackStart(previousItemId) inside the closure)',
    );

    // "Quit and Mark Unwatched" must DELETE user data AFTER the stop report —
    // Jellyfin's stop handler writes UserData, so a racing fire-and-forget delete
    // gets undone and the item is left with progress again.
    assert(
        /chainReport\(\s*\(\)\s*=>\s*markItemAsUnwatched/.test(shim),
        'unwatched-quit delete must be chained after the stop report',
    );

    // The WebSocket is authorized only at handshake and never re-checks the
    // token, so a revoked token leaves the session "alive" while every HTTP
    // report 401s — the server keeps a stale playing session. All authenticated
    // HTTP must flow through apiRequest: one coalesced reauth + one retry.
    assert(
        shim.includes('function apiRequest') &&
            shim.includes('function reauthenticate'),
        'authenticated requests must share the 401-reauth retry path (apiRequest)',
    );
    assert(
        !shim.includes('reauthInFlight'),
        'reauth must be coalesced via a shared promise, not a boolean guard',
    );
    const rawSessionsPosts = (
        shim.match(
            /axios\.post\(`\$\{CONFIG\.serverUrl\}\/Sessions\/Playing/g,
        ) || []
    ).length;
    assert(
        /axios\.post\(`\$\{CONFIG\.serverUrl\}\/Sessions\/Playing/g.test(
            'axios.post(`${CONFIG.serverUrl}/Sessions/Playing?playCommand=`',
        ),
        'the rawSessionsPosts pattern has gone vacuous; update it to the code shape it guards',
    );
    assert(
        rawSessionsPosts === 0,
        'playback reports must go through apiPost (401 recovery), not raw axios',
    );
});

test('media stream URLs carry a stable credential, not the session token', () => {
    const shim = fs.readFileSync('shim.js', 'utf8');

    // Media URLs are handed to mpv and fetched later (auto-advance through the
    // queue M3U, thumbfast, external subs) without asking the shim — they must
    // NOT depend on the session token, which can be invalidated mid-binge
    // (password change, admin revoke). config.apiKey (with the token as
    // fallback) is the only acceptable credential there. Verified against a
    // live log: an invalidated token 401'd every remaining queue entry.
    assert(
        /function\s+mediaApiKey[\s\S]{0,400}CONFIG\.apiKey\s*\|\|\s*accessToken/.test(
            shim,
        ),
        'media URLs must use mediaApiKey() (config.apiKey with token fallback)',
    );
    assert(
        (shim.match(/ApiKey=\$\{mediaApiKey\(\)\}/g) || []).length >= 3,
        'queue, external-stream and pending stream URLs must all use mediaApiKey()',
    );
});

test('fetchEpisodeInfo returns the full payload for every item type', () => {
    const shim = fs.readFileSync('shim.js', 'utf8');
    const start = shim.indexOf('async function fetchEpisodeInfo');
    assert(start !== -1, 'fetchEpisodeInfo not found');
    const end = shim.indexOf('\nasync function ', start + 1);
    const body = shim.slice(start, end === -1 ? undefined : end);

    // Both item-type branches must share one payload — mediaStreams in
    // particular, since pushOscState and the stream index mapping read it.
    // Movies once omitted it, which hid every audio/subtitle option in the OSC.
    assert(
        body.includes('mediaStreams: item.MediaStreams || []'),
        'fetchEpisodeInfo must populate mediaStreams for all item types',
    );
    assert(
        body.includes('...info,'),
        'fetchEpisodeInfo episode branch must spread the shared payload',
    );
    assert(
        body.includes('return info;'),
        'fetchEpisodeInfo non-episode branch must return the shared payload',
    );
});

test('macos app matches the shim log contracts', () => {
    const shim = fs.readFileSync('shim.js', 'utf8');
    const npm = fs.readFileSync(
        'macapp/Sources/NodeProcessManager.swift',
        'utf8',
    );

    // Every title contract the shim emits must have a matcher in the macapp
    for (const marker of [
        'Episode detected: ',
        'Starting next episode: ',
        'Starting previous episode: ',
        'Starting episode: ',
    ]) {
        assert(
            shim.includes(marker),
            `shim.js missing title contract: "${marker}"`,
        );
        assert(
            npm.includes(marker),
            `NodeProcessManager missing matcher for: "${marker}"`,
        );
    }
});

test('mpv command logging cannot leak the ApiKey', () => {
    const shim = fs.readFileSync('shim.js', 'utf8');

    // CodeQL js/clear-text-logging: the ternary in logArgs passed raw args
    // whenever they didn't literally contain "ApiKey=" — taint tracking explores
    // both branches regardless, so queue M3U / sub-add URLs carried CONFIG.apiKey
    // straight to the log() sink. redact() is the barrier (its name matches
    // notSensitiveRegexp), and it must be invoked as a plain call —
    // args.map(redact) has no "redact" callee node for the barrier to attach to.
    // Whitespace- and paren-normalized so formatting changes cannot break the
    // pin (prettier parenthesizes single arrow parameters).
    const sendMpvCommand = shim.slice(shim.indexOf('function sendMpvCommand'));
    const logArgs = sendMpvCommand
        .slice(0, sendMpvCommand.indexOf('function queryProperty'))
        .replace(/\s+/g, ' ');
    assert(
        /const logArgs = args\.map\( ?\(?arg\)? ?=> ?redact\(arg\) ?\)/.test(
            logArgs,
        ),
        'sendMpvCommand must redact every logged arg via a direct redact() call',
    );
    assert(
        !/arg\.includes\(/.test(logArgs),
        'sendMpvCommand logging must not branch on arg content (not a taint barrier)',
    );
});

test('e2e logs the test-user identity only through redact()', () => {
    const e2e = fs
        .readFileSync('tests/e2e.live.mjs', 'utf8')
        .replace(/\s+/g, ' ');

    // CodeQL js/clear-text-logging: the e2e test user's name/password come from
    // process.env (E2E_USERNAME/E2E_PASSWORD), so every console sink that
    // interpolates the identity must go through an explicit redact() call node —
    // the same barrier as sendMpvCommand above (a runtime guard is not one).
    // Each console call is matched whole (balanced parens) on whitespace-
    // normalized source, so line wrapping cannot move a sink out of its call.
    const calls = e2e.match(
        /console\.(?:log|error)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g,
    );
    const identitySinks = (calls ?? []).filter((c) =>
        /testUser\.|E2E_USERNAME/.test(c),
    );
    assert(
        identitySinks.length >= 4,
        `expected env-identity log sinks in e2e.live.mjs, found ${identitySinks.length}`,
    );
    for (const c of identitySinks) {
        assert(
            c.includes('redact('),
            `e2e log sink must wrap env-derived identity in redact(): ${c.slice(0, 120)}`,
        );
    }
});

test('shim.js has no unresolved identifiers (ESLint no-undef)', (t) => {
    // A variable reference in a module-level function can resolve to nothing:
    // the file still parses (`node --check` passes) and every shape pin above
    // still matches, but the reference throws ReferenceError the first time
    // the function runs. no-undef names that identifier statically. Skips -
    // like the Python check in linux-integrity.test.mjs - when ESLint cannot
    // be launched at all (npx/network unavailable); the first run may spend a
    // minute downloading eslint@8.
    const result = spawnSync(
        'npx.cmd',
        [
            '-y',
            'eslint@8',
            '--no-eslintrc',
            '--env',
            'node',
            '--env',
            'es2022',
            '--parser-options',
            '{"ecmaVersion":2022,"sourceType":"script"}',
            '--rule',
            '{"no-undef":"error"}',
            'shim.js',
        ],
        { shell: true, encoding: 'utf8', timeout: 300000 },
    );
    const output = `${result.stdout || ''}${result.stderr || ''}`;
    // ESLint exits 0 (clean) or 1 (lint problems). Anything else - spawn
    // failure, no network for the npx download - means ESLint never linted.
    const eslintRan =
        result.status === 0 ||
        (result.status === 1 && /\d+\s+problems?\s*\(/.test(output));
    if (!eslintRan) {
        t.skip(
            `ESLint could not be launched (npx/network unavailable) - skipping the no-undef scope check:\n${output}`,
        );
        return;
    }
    assert(
        result.status === 0,
        `shim.js must have no unresolved identifiers (each one throws ReferenceError at runtime). ESLint no-undef output:\n${output}`,
    );
});

test('prettier ignores every build output a test run leaves behind', () => {
    // `prettier --check .` must be tree-state independent (issue #498): a
    // test or build run leaves dotnet/app outputs that git ignores but a
    // directory-wide prettier walk would not. Parse EFFECTIVE entries only:
    // a substring check passes when the entry is commented out or quoted
    // dead (both mutations proven against the naive pin), and quotes are
    // literal in this syntax - a quoted entry matches nothing.
    const effective = fs
        .readFileSync('.prettierignore', 'utf8')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l !== '' && !l.startsWith('#'));
    for (const dir of [
        'winapp/bin/',
        'winapp/obj/',
        'winapp/InteropCheck/bin/',
        'winapp/InteropCheck/obj/',
        'Jellyfin MPV Play.app/',
        'sync-output/',
    ]) {
        assert(
            effective.includes(dir),
            `.prettierignore must exclude the build output ${dir} as a live entry (not commented out, not quoted)`,
        );
    }
});

test('Help claims are backed by real keybinds', () => {
    // #523: Help says "S" but the shim bound only lowercase s (mpv keybinds are
    // case-sensitive), and Help advertises media-key navigation the shim never
    // bound. Comment-proof tight view; built fragments so prettier's wrapping
    // and array trailing commas cannot move a match.
    const t = (x) => x.replace(/\s+/g, '');
    const shim = t(
        fs
            .readFileSync('shim.js', 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, ' ')
            .replace(/\/\/[^\n]*/g, ' '),
    );
    const bound = (key, cmd) =>
        shim.includes(t(`'keybind', ['${key}', 'script-message ${cmd}'`));
    assert(
        bound('s', 'jellyfin-skip-intro') && bound('S', 'jellyfin-skip-intro'),
        'the skip key must be bound for both cases (Help says S, plain s must work too)',
    );
    assert(
        bound('NEXT', 'jellyfin-next') &&
            bound('PREV', 'jellyfin-prev') &&
            bound('XF86_NEXT', 'jellyfin-next') &&
            bound('XF86_PREV', 'jellyfin-prev'),
        'the media keys Help advertises must be bound under every name mpv delivers them as (#523/#526)',
    );
    // The skip binds must sit behind the disableSkipIntro gate - an
    // unconditional bind passes everything above (the #526 review's mutation
    // M4 was green on exactly this gap). The pin is CONTIGUOUS through both
    // binds: pinning the gate plus the s bind alone left the S bind free to be
    // hoisted out of the block with every pin still green (found by the
    // post-merge mutation battery on #529).
    assert(
        /if\(!CONFIG\.disableSkipIntro\)\{sendMpvCommand\('keybind',\['s','script-messagejellyfin-skip-intro',?\]\);sendMpvCommand\('keybind',\['S','script-messagejellyfin-skip-intro',?\]\);/.test(
            shim,
        ),
        'both skip keys must sit inside one !CONFIG.disableSkipIntro gate (#489/#493 semantics, #526)',
    );
    // The names must be mpv's own (mpv --input-keylist). XF86AudioNext and
    // XF86AudioPrev are not mpv key names at all: the bind is rejected and the
    // rejection is silent, so the Help claim was false while the pin stayed
    // green (#526). Ban the dead names so they cannot return.
    assert(
        !shim.includes("['XF86Audio"),
        'the XF86Audio* names must not be bound: mpv rejects them silently (#526)',
    );
});

test('every stop path is named and the quit channel is the primary', () => {
    // #532: on Windows signals are TerminateProcess - nothing reached
    // shutdown(), so exits lost the stop report and left the lock stale.
    // The quit channel (a client-message over the mpv IPC) is now the primary
    // stop path for every caller, with the log naming which path worked so a
    // dead primary can never re-darken behind a working fallback.
    const t = (x) => x.replace(/\s+/g, '');
    const shim = t(
        fs
            .readFileSync('shim.js', 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, ' ')
            .replace(/\/\/[^\n]*/g, ' '),
    );
    assert(
        shim.includes(t("event.args[0] === 'jellyfin-quit'")) &&
            shim.includes(t("shutdown('quit-channel')")),
        'the shim must stop gracefully when any IPC holder sends jellyfin-quit (#532)',
    );
    // The shim-owned channel: the mpv route only exists while playing, and
    // idle quit is the common quit (#534 review - tests 24/37 went red).
    assert(
        shim.includes(t('functionctlPathFor(configBase)')) &&
            shim.includes(t('ctlServer.listen(ctlPathFor(configBase))')) &&
            shim.includes(t("shutdown('quit-channel')")),
        'the shim must own a quit channel that works with or without mpv (#532/#534)',
    );
    // The stop-path marker lives on the shim side too.
    assert(
        shim.includes(t('Closing application (${signal})')),
        'the closing line must name the stop path (${signal} marker, #534 review)',
    );
    const win = t(
        fs
            .readFileSync('winapp/Core/NodeProcessManager.cs', 'utf8')
            .replace(/\/\/[^\n]*/g, ' '),
    );
    assert(
        win.includes('jellyfin-quit') &&
            win.includes(t('shim stopped via {stopPath}')) &&
            win.includes('kill-fallback'),
        'the winapp stop chain must lead with the quit channel and name the path that worked (#532)',
    );
    const winRaw = fs.readFileSync('winapp/Core/NodeProcessManager.cs', 'utf8');
    // Ordering must be pinned on the SENDS, not on names: an unnamed premature
    // mpv quit (or a commented-out channel send) sailed past the name-index
    // version of this pin (#535 review follow-up). Comment-stripped so a
    // commented-out channel cannot satisfy it.
    const winCs = t(
        winRaw.replace(/\/\/[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' '),
    );
    const chanSend = winCs.indexOf('SendQuitChannel()');
    const quitCmd = /\[\\"quit\\"\]/.exec(winCs);
    assert(
        chanSend > 0 && quitCmd && quitCmd.index > chanSend,
        'the winapp must send the quit channel BEFORE any mpv quit (the mpv quit tears down the pipe the channel needs, #534 review)',
    );
    const e2e = t(fs.readFileSync('tests/e2e.live.mjs', 'utf8'));
    assert(
        e2e.includes(t('{"command":["script-message","jellyfin-quit"]}')) &&
            e2e.includes(
                t(
                    'check(/Closing application \\(quit-channel\\)/.test(shimOut)',
                ),
            ),
        'the harness must stop via the quit channel and assert the shutdown contract (#532)',
    );
});

test('the e2e harness decrypts secrets with the shim derivation', () => {
    // The harness carries its own copy of decryptConfigValue (it cannot
    // require shim.js). A copy without a drift pin is exactly the
    // "same derivation" claim nobody can keep - so pin the derivation
    // constants in BOTH files and require them equal (#531).
    const derivation = (file) => {
        const src = fs.readFileSync(file, 'utf8');
        return {
            material: /:\$\{os\.userInfo\(\)\.username\}:jf-mpv-play\b/.test(
                src,
            ),
            // The hostname-forms rule: macOS flaps between the short name and
            // its .local mDNS form, and every form must be a valid key (the
            // v1.19.2 release-smoke finding).
            flap: src.includes('.local') && src.includes('Set([host'),
            // The CANONICAL-FORM rule is pinned separately from the forms
            // list: presence of a list says nothing about which form new
            // secrets use. Mutation-proven: a drifted short-rule walked
            // through the presence pin (#541 review).
            shortRule: /host\.replace\(\/\\\.local\$\/, ''\)/.test(src),
            salt: src.includes("'jf-mpv-play-config-key-v1'"),
            rounds: src.includes('390000'),
            digest: src.includes("'sha256'"),
        };
    };
    const shim = derivation('shim.js');
    const e2e = derivation('tests/e2e.live.mjs');
    assert(
        Object.values(shim).every(Boolean),
        'shim.js must keep the documented Fernet derivation constants',
    );
    assert(
        JSON.stringify(e2e) === JSON.stringify(shim),
        'the e2e harness copy of decryptConfigValue must use the shim derivation (constants may never drift apart)',
    );
    // The other four writers must keep the same canonical-form rule: each
    // computes the short hostname by stripping a trailing ".local", and the
    // Node CLI must not pick a form by INDEX (dedup shifts positions when
    // host == short - the trap the #541 fix itself warns about).
    const encCfg = fs.readFileSync('windows/encrypt-config.js', 'utf8');
    assert(
        /host\.replace\(\/\\\.local\$\/, ''\)/.test(encCfg) &&
            !/hostForms\(\)\[/.test(encCfg),
        'the Node CLI must compute the canonical short form and never index the deduped forms (#541 review)',
    );
    const py = fs.readFileSync('linuxapp/src/config_parser.py', 'utf8');
    assert(
        (py.match(/if host\.endswith\("\.local"\) else host/g) || []).length >=
            2,
        'the Python writer must keep the canonical short-form rule at both derivation sites (#541 review)',
    );
    const swift = fs.readFileSync('macapp/Sources/ConfigParser.swift', 'utf8');
    assert(
        (swift.match(/hasSuffix\("\.local"\)/g) || []).length >= 1 &&
            swift.includes('dropLast(6)'),
        'the Swift writer must keep the canonical short-form rule (#541 review)',
    );
    const cs = fs.readFileSync('winapp/Core/Fernet.cs', 'utf8');
    assert(
        cs.includes('EndsWith(".local"') &&
            (cs.match(/\^"\.local"\.Length/g) || []).length >= 2,
        'the C# writer must keep the canonical short-form rule at both derivation sites (#541 review)',
    );
});

test('the duplicate-instance path is safe unattended and name-tolerant', () => {
    // #526 hardware findings: launch.bat hard-erroring on the endorsed bare
    // `mpvPath: 'mpv'` form (headless was broken for installed setups), the
    // orphan dialog rendering both legends concatenated, and headless mode
    // blocking on a modal dialog. Wrap-proof built fragments again.
    const t = (x) => x.replace(/\s+/g, '');
    const shim = t(
        fs
            .readFileSync('shim.js', 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, ' ')
            .replace(/\/\/[^\n]*/g, ' '),
    );
    assert(
        shim.includes(t('if (CONFIG.headless) {')) &&
            shim.includes(t('Headless mode: exiting rather than prompting')),
        'headless must never block on the duplicate dialog (log-and-exit, #526)',
    );
    assert(
        shim.includes(
            t('function showDuplicateInstanceDialog(message, legend)'),
        ) &&
            shim.includes(t('const legend = orphaned')) &&
            shim.includes(t("message + '\\n\\n' + legend")),
        'the dialog legend must be per-mode (one legend per dialog, #526)',
    );
    const bat = t(
        fs
            .readFileSync('windows/launch.bat', 'utf8')
            .replace(/^\s*(::|rem(\s|$))[^\n]*/gim, ' '),
    );
    assert(
        bat.includes(
            t('for /f "delims=" %%P in (\'where "%MPV_CONFIG%" 2^>nul\')'),
        ),
        'launch.bat must resolve a bare mpvPath name through PATH (the endorsed form, #526)',
    );
    // The name-vs-path discriminator must be present AND actually fire: the
    // first fix's /C:"\"" form never matched anything (findstr parses the
    // lone backslash as a regex escape), and deleting the whole check left
    // the pins green. Pin the working shape - a literal class that also
    // catches drive-relative values - and its gate.
    assert(
        bat.includes(t('echo "%MPV_CONFIG%" | findstr /R "[\\\\/:]" >nul')) &&
            bat.includes(t('if not errorlevel 1 goto mpv_config_missing')),
        'launch.bat must discriminate bare names from path-shaped values before hard-erroring (#526)',
    );
    // The unattended guard must stay POSITIVE: `if (false && CONFIG.headless)`
    // keeps the text while silencing the protection, which a presence pin
    // cannot tell apart (found by the post-merge mutation battery on #529).
    // Pinned contiguously and uniquely: shim.js has another CONFIG.headless
    // site (the log-dir setup), so the shape carries the dialog's own message.
    assert(
        /if\(CONFIG\.headless\)\{log\('info','main','[^']{0,80}duplicate\s*instance'/.test(
            shim,
        ),
        'the headless duplicate path must keep its positive no-dialog guard (#526)',
    );
});

test('an upgrade preserves the Start with Windows setting', () => {
    // #517: the uninsdeletevalue registry entries fire on Inno's upgrade path
    // too (the old version's uninstaller runs) and cleared the user's live
    // preference. On an upgrade the captured value is authoritative: restored
    // (re-pointed at this install's exe) when it existed, enforced absent when
    // it did not (#525). A remembered installer task check must never
    // resurrect a setting the user turned off in Settings - the hardware
    // round proved that a task flag cannot express this (dontinheritcheck is
    // documented as a no-op on top-level tasks), so the rule lives in [Code].
    const t = (x) => x.replace(/\s+/g, '');
    // A comment must never satisfy a pin. Inno comments are `;`-prefixed
    // lines (a `;` also terminates Pascal statements, so only whole `;`-lines
    // are stripped); Pascal comments inside [Code] are `//`, `{ }` and
    // `( * * )`. Pascal strings win over comments in the scan, so `{app}` and
    // the GUID constant survive the strip.
    const raw = fs.readFileSync('winapp/installer.iss', 'utf8');
    const codeStart = raw.indexOf('[Code]');
    const stripPascal = (s) =>
        s.replace(
            /'(?:[^']|'')*'|\/\/[^\n]*|\{[^}]*\}|\(\*[\s\S]*?\*\)/g,
            (m) => (m.startsWith("'") ? m : ' '),
        );
    const stripped =
        raw.slice(0, codeStart).replace(/^[ \t]*;[^\n]*/gm, ' ') +
        stripPascal(raw.slice(codeStart));
    const iss = t(stripped);
    assert(
        iss.includes('InitializeSetup():Boolean;') &&
            iss.includes(
                t(
                    "HadRunValue := RegValueExists(HKCU, 'Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'JellyfinMpvPlay');",
                ),
            ) &&
            iss.includes(
                t(
                    "HadPreviousVersion := RegKeyExists(HKCU, 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{82EFFE5E-8F29-4F7C-94A5-58B951187EF0}_is1');",
                ),
            ),
        'the installer must capture the Run value and the previous-install marker before install (#517/#525)',
    );
    assert(
        iss.includes('ifCurStep=ssPostInstallthenifHadRunValuethen') &&
            iss.includes('RegWriteStringValue(') &&
            iss.includes('JellyfinMpvPlay.exe'),
        'the installer must restore the captured value after install (#517)',
    );
    assert(
        /elseifHadPreviousVersionthenRegDeleteValue\(HKCU,'Software\\Microsoft\\Windows\\CurrentVersion\\Run','JellyfinMpvPlay'\)/.test(
            iss,
        ),
        'an upgrade must enforce the captured state: a Run value that was absent must stay absent (#525)',
    );
    // The uninstall cleanup must survive the restore logic: a tray-created
    // value must not outlive the app (the restore is install-step-gated and
    // never fires at uninstall).
    assert(
        /ValueType:none;ValueName:"JellyfinMpvPlay";Flags:uninsdeletevalue/.test(
            iss,
        ),
        'the delete-only registry entry must keep the uninstall cleanup (#473)',
    );
    assert(
        /Name: "startupicon";[^\n]*Flags: unchecked/.test(stripped),
        'the startupicon task must default to unchecked (a fresh install must not force autostart)',
    );
});

test('the lock path logs its owner and handles orphaned instances safely', () => {
    // The v1.19.1 round's lock-race incident: the dialog was the only evidence
    // (the log stopped after "Starting..."), and a live-but-orphaned shim
    // (parent app force-quit) blocked new instances indefinitely. Both fixed:
    // the conflict names the owner in the log, and an app-spawned orphan gets
    // a distinct dialog with a user-authorized take-over that stops the old
    // instance first. Headless shims are user-managed and never orphaned;
    // pid-only parent liveness errs toward today's behavior.
    // Layout-proof view: prettier may re-wrap source lines, so the view and
    // every expected shape are compared with all whitespace removed (the same
    // discipline as the setup-gate pins).
    const t = (x) => x.replace(/\s+/g, '');
    // Comments stripped before tightening: a comment must never satisfy a pin.
    const shim = t(
        fs
            .readFileSync('shim.js', 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, ' ')
            .replace(/\/\/[^\n]*/g, ' '),
    );
    assert(
        shim.includes(
            t('⚠️ Another instance is running (PID: ${lockData.pid}, started:'),
        ),
        'the lock conflict must name the owner in the log before any dialog',
    );
    assert(
        shim.includes(t('parentPid: process.ppid')),
        'the lock file must record its parent pid for the orphan check',
    );

    // BOTH lock writes must carry parentPid (the Windows review's find: the
    // heartbeat fallback rewrite dropped it and the orphan check silently went
    // inert after one failed touch). Floor of 2 = the initial write and the
    // rewrite.
    assert(
        (shim.match(/parentPid:process\.ppid/g) || []).length >= 2,
        'every lock write must record parentPid (initial write and heartbeat fallback rewrite)',
    );
    // EPERM is "alive": only ESRCH (no such process) may mark the parent gone.
    assert(
        shim.includes(t("parentError.code === 'ESRCH'")),
        'the orphan check must treat only no-such-process as parent-gone (EPERM means alive)',
    );
    assert(
        shim.includes(t('!CONFIG.headless && Number.isInteger(parentPid)')) &&
            shim.includes(t('parentPid > 1')),
        'the orphan check must skip headless shims and non-recorded parents',
    );
    assert(
        shim.includes(
            t('An instance from a previous session is still running.'),
        ) && shim.includes(t('Yes = stop the old instance and run this one')),
        'the orphan dialog must name the situation and its button meanings',
    );
    assert(
        shim.includes(t("process.kill(lockData.pid, 'SIGTERM')")) &&
            shim.includes(t('Stopping orphaned instance')),
        'the take-over must stop the orphan before running (never two shims on one socket)',
    );
});

test('the duplicate-instance dialog names what its buttons do', () => {
    // Windows cannot label MessageBox buttons, so the message must carry the
    // legend; macOS/Linux dialogs already name theirs (Stop / Continue). The
    // old "What would you like to do?" with bare Yes/No left the choice
    // unanswerable (reported by the user during the v1.19.1 round).
    const shim = fs.readFileSync('shim.js', 'utf8');
    assert(
        !shim.includes('What would you like to do?'),
        'the duplicate-instance dialog must not ask an open question over unlabeled buttons',
    );
    assert(
        shim.includes('Run this instance alongside it anyway?'),
        'the dialog must ask the actual question (run alongside, or exit)',
    );
    assert(
        shim.includes('Yes = run both instances'),
        'the Windows dialog must spell out what Yes and No do',
    );
});

test('.gitattributes pins LF for every extension the formatter checks', () => {
    // Windows checkouts convert line endings for files with no eol rule, and
    // prettier --check then fails on the EOL alone - the verdict is only
    // machine-stable when every formatted extension has an explicit rule.
    // *.js had one while *.mjs did not, which made the check pass on macOS and
    // fail on Windows for the same commit.
    const attrs = fs.readFileSync('.gitattributes', 'utf8');
    for (const ext of ['js', 'mjs', 'json', 'md', 'yml']) {
        assert(
            new RegExp(`\\*\\.${ext} text eol=lf`).test(attrs),
            `*.${ext} must have an explicit eol=lf rule in .gitattributes`,
        );
    }
});

test('release assets are write-once unless explicitly replaced', () => {
    // v1.19.3 taught this: a post-publish rebuild silently swapped the assets
    // of a published release (same source; 755/758 files byte-identical) and
    // every digest attestation in circulation went stale with nothing on the
    // release page to say so. The release upload must refuse same-named assets
    // by default - gh release upload fails loudly on a collision - and only
    // clobber on the explicit workflow_dispatch override.
    const yml = fs.readFileSync('.github/workflows/build.yml', 'utf8');
    assert(
        yml.includes('replace_assets:') &&
            /inputs\.replace_assets/.test(yml) &&
            /if \[ "\$\{\{ \s*inputs\.replace_assets\s*\}\}" = "true" \]; then CLOBBER="--clobber"/.test(
                yml,
            ),
        'the release upload must gate --clobber on the explicit replace_assets dispatch input (#545 follow-up)',
    );
    assert(
        !/gh release upload[^|]*\\[^\r\n]*--clobber/.test(yml),
        'no unconditional --clobber may reach the release upload (assets are write-once)',
    );
});

test('EOF is not proof of completion, and premature EOF reconnects', () => {
    // #552: a 2h film's stream died at 25 minutes (the same code-1006 network
    // blips the WebSocket layer reconnects through); mpv raised the same
    // eof-reached event and the handler marked the item WATCHED at the FULL
    // runtime ("completed"), zeroing the resume point - the shim logged the
    // true position ("pos=1519.6s/6591.6s") one line before reporting
    // 6591.58s. Now the position decides (the isItemCompleted rule) and a
    // premature EOF reconnects the stream the way the control plane
    // reconnects its sockets: playMedia re-issue at the tracked position,
    // bounded by a per-item budget and refused for user stops.
    const t = (x) => x.replace(/\s+/g, '');
    const shim = t(
        fs
            .readFileSync('shim.js', 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, ' ')
            .replace(/\/\/[^\n]*/g, ' '),
    );
    // Both completion marks (the EOF path and the near-end path) must use the
    // position rule - a count floor, since each site on its own satisfies an
    // includes() (the Python two-site lesson).
    assert(
        (
            shim.match(
                /if\(isItemCompleted\(currentItemId,currentPositionSeconds\)\)\{markItemAsWatched\(currentItemId\);\}reportPlaybackStop\(currentItemId,Math\.round\(currentPositionSeconds\*TICKS_PER_SECOND\),?\);/g,
            ) || []
        ).length >= 2,
        'both completion marks must run through the position rule before the stop report (#552)',
    );
    // Statement-anchored: a silenced call (`if (false) playMedia...`, `void 0;`
    // prefixes) no longer starts at a statement boundary and fails this.
    // The call lives in beginStreamRecovery behind the server gate (#554).
    assert(
        /;playMedia\(itemId,resumeTicks\)\.catch/.test(shim),
        'a premature EOF must re-issue playback at the tracked position (#552)',
    );
    assert(
        /resumeTicks=Math\.round\(currentPositionSeconds\*TICKS_PER_SECOND,?\)/.test(
            shim,
        ),
        'the recovery must resume at the tracked position, not the start (#552)',
    );
    // #553: the runtime ground truth is the MAX of mpv's duration and the item
    // runtime - a loaded-not-the-item file (an error page as a stream) has a
    // tiny duration and would mark the item watched at seconds in. The bias is
    // deliberate: false-unwatched stays resumable; false-watched deletes the
    // user's position (the #552 incident class).
    assert(
        /returnMath\.max\(currentDuration\|\|0,currentEpisodeInfo\?\.itemRuntime\|\|0\)/.test(
            shim,
        ) && /construntime=effectiveRuntimeSeconds\(\);/.test(shim),
        'the completion decision must use the longer of mpv duration and item runtime (#553)',
    );
    // A stream recovery continues the SAME item: no stop report for the
    // interrupted session (a scrobble pair per blip otherwise), and a failed
    // recovery MUST still report the stop with its true position.
    assert(
        /constcontinuing=streamRecoveryInProgress&&currentItemId===itemId;streamRecoveryInProgress=false;if\(currentItemId&&!isReportingStop&&!continuing\)/.test(
            shim,
        ),
        'playMedia must not report a stop when continuing a recovered session (#553)',
    );
    assert(
        /streamRecoveryInProgress=true;playMedia\(itemId,resumeTicks\)\.catch\(\(err\)=>\{streamRecoveryInProgress=false;[\s\S]{0,160}?reportPlaybackStop\(itemId,resumeTicks\)/.test(
            shim,
        ),
        'a failed recovery must report the stop with the true position (#553)',
    );
    // The recovery must come back PLAYING: the reload's resume seek left mpv
    // paused and the user had to press play (observed live, fullscreen).
    // Forced only when the user was playing at the drop - a user pause stays.
    assert(
        /streamRecoveryResumePlay=!isMpvPaused;/.test(shim) &&
            /if\(streamRecoveryResumePlay\)\{streamRecoveryResumePlay=false;sendMpvCommand\('set_property',\['pause',false\]\);/.test(
                shim,
            ),
        'a recovery must auto-resume playback unless the user had paused (#553)',
    );
    // The unrequested-pause auto-resume was TRIED and deliberately removed in
    // review: --keep-open-pause=no fixes the documented cause (keep-open acts
    // like "set pause yes" on EOF), mpv auto-unpauses cache stalls by itself
    // (cache-buffering-state: the level "until the player will unpause"), and
    // space/OSC pauses toggle `pause` inside mpv without ever reaching
    // sendMpvCommand - a grace-period undo un-pauses the USER 1.5s after they
    // pause. The mechanism must not come back.
    assert(
        !/Auto-resumedafteranunrequestedpause/.test(shim) &&
            !/pauseRequested/.test(shim),
        'the unrequested-pause auto-resume must stay out - it un-pauses user pauses and the flag fix covers the real cause (#553 review)',
    );
    // The preempt: ffmpeg's http reconnect heals a network blip at the
    // STREAM layer (stream-lavf-o - documented placement for HTTP reconnects)
    // so mpv never sees eof for the common case (#553). The recovery stays as
    // the backstop. keep-open-pause=no is documented to defeat the EOF pause.
    assert(
        /--stream-lavf-o=reconnect=1,reconnect_on_network_error=1,reconnect_streamed=1,reconnect_delay_max=5,reconnect_delay_total_max=60/.test(
            shim,
        ) && /--keep-open-pause=no/.test(shim),
        'mpv must run with the bounded stream-level reconnect and no EOF pause (#553)',
    );
    assert(
        /premature&&!isStoppingPlayback&&!isReportingStop&&attempts<STREAM_RECOVER_CAP/.test(
            shim,
        ),
        'the premature-EOF recovery must refuse user stops and stay inside its budget (#552)',
    );
});
test('the #547 user-report fixes keep their shape', () => {
    // Four user-visible findings (2026-12-20): mpv opening behind other
    // windows on Windows, clipped macOS Help text, dead space in the tray
    // menu, and log noise. The fixes are small; the pins stop the smallness
    // from regressing silently.
    const shim = fs.readFileSync('shim.js', 'utf8');
    // The raise helper calls execFile: the module import must carry it. The
    // first version of this fix did not - a ReferenceError swallowed by the
    // spawn try-block - and the raise silently never ran (caught live).
    assert(
        /const \{ spawn, execFile \} = require\('child_process'\)/.test(shim) &&
            shim.includes('SetForegroundWindow'),
        'shim.js must import execFile at module level and keep the win32 foreground raise (#547)',
    );
    const tray = fs.readFileSync('winapp/Tray/TrayController.cs', 'utf8');
    assert(
        tray.includes('ShowCheckMargin = false') &&
            !tray.includes('ShowCheckMargin = true'),
        'the tray menu must reserve only the image column - the check margin is a permanently empty band (#547)',
    );
    const help = fs.readFileSync(
        'macapp/Sources/HelpWindowController.swift',
        'utf8',
    );
    assert(
        (help.match(/wrappingLabelWithString/g) || []).length >= 4 &&
            !/width: 400, height: 22/.test(help),
        'the macOS Help rows must wrap and size to content - fixed 400pt labels clipped the text (#547)',
    );
    const npm = fs.readFileSync('winapp/Core/NodeProcessManager.cs', 'utf8');
    assert(
        npm.includes('no mpv running - idle'),
        'the idle quit must not warn about the absent mpv pipe - it is the expected case (#547)',
    );
});

test('every workflow that runs npm test installs dependencies first', () => {
    // The Node LTS Bump run of 2026-12-21 failed inside "Open bump PR" with
    // "Cannot find module 'fernet'": the step ran npm test on a bare checkout.
    // Most tests are dependency-free, so the gap hid until a real bump made
    // the step run - three test files silently failed rather than the suite
    // being obviously incomplete. Any workflow invoking npm test must install.
    const workflows = fs
        .readdirSync('.github/workflows')
        .filter((f) => /\.ya?ml$/.test(f));
    for (const file of workflows) {
        const yml = fs.readFileSync(`.github/workflows/${file}`, 'utf8');
        if (!/npm (run test|test)/.test(yml)) continue;
        assert(
            /npm (ci|install)/.test(yml),
            `${file} runs npm test but never installs dependencies - the suite fails on 'Cannot find module' for every dependency-using test (node-lts-bump 2026-12-21)`,
        );
    }
});

test('the premature-EOF recovery waits behind a server gate (#554)', () => {
    // The server needs time to start answering again after an outage (the
    // 503-through-Apache blips): re-issuing playback instantly burned the
    // whole 3-attempt budget in seconds and ended the film anyway. Recovery
    // now waits behind a server-responding gate - probe /System/Info at the
    // WS hot-probe cadence, re-issue the moment the server answers, and hold
    // a LARGE window before giving up. Either way the item keeps its resume
    // point.
    const t = (x) => x.replace(/\s+/g, '');
    const shim = t(
        fs
            .readFileSync('shim.js', 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, ' ')
            .replace(/\/\/[^\n]*/g, ' '),
    );
    // The window must stay LARGE - that is the entire point of #554. Parse
    // the literal so shrinking it fails here, not in the field.
    const gate = shim.match(/STREAM_RECOVERY_GATE_MS=(\d+)/);
    assert(
        gate && Number(gate[1]) >= 60000,
        'the recovery gate must hold a large window - the server takes seconds to minutes to come back (#554)',
    );
    // The premature branch routes through the gate - never playMedia directly.
    assert(
        /beginStreamRecovery\(currentItemId,resumeTicks,attempts\+1,/.test(
            shim,
        ),
        'a premature EOF must enter the recovery gate, not re-issue playback instantly (#554)',
    );
    // Probe BEFORE re-issue, inside the gate: the server must be answering
    // again before the budget is spent. Order matters - anchored across the
    // function body.
    assert(
        /functionbeginStreamRecovery[\s\S]{0,2000}?System\/Info[\s\S]{0,800}?;playMedia\(itemId,resumeTicks\)/.test(
            shim,
        ),
        'the recovery gate must see the server answer before re-issuing playback (#554)',
    );
    // Cancelation: a pending gate must abort on a new Play or on killMpv
    // (user stop, shutdown, navigation) instead of resurrecting a superseded
    // session - generation guard at the wait loop and both takeover bumps.
    assert(
        (shim.match(/gen!==streamRecoveryGeneration/g) || []).length >= 2 &&
            /streamRecoveries\.clear\(\);streamRecoveryGeneration\+\+;/.test(
                shim,
            ) &&
            /functionkillMpv\(\)\{invalidateFileGeneration\(\);streamRecoveryGeneration\+\+;/.test(
                shim,
            ),
        'a pending recovery gate must abort when playback is taken over (#554)',
    );
    // Both give-up paths (gate timeout, failed re-issue) report the stop at
    // the tracked position - the resume point survives a dead server.
    assert(
        (shim.match(/reportPlaybackStop\(itemId,resumeTicks\)/g) || [])
            .length >= 2,
        'a recovery that gives up must report the stop with the true position (#554)',
    );
    // Cache-first invariant (experiment-proven on mpv 0.42.0): eof-reached
    // fires only when the demuxer cache is FULLY played out (a severed
    // stream's buffer carried playback 29s past the drop, EOF at cache=0.0s),
    // so recovery must engage ONLY from the eof-reached handler - never from
    // pause/property changes, or it could stop a video the cache is carrying.
    assert(
        /event\.name==='eof-reached'&&event\.data===true[\s\S]{0,4000}?beginStreamRecovery\(currentItemId,resumeTicks,attempts\+1,/.test(
            shim,
        ) &&
            (shim.match(/beginStreamRecovery\(currentItemId/g) || []).length ===
                1,
        'the recovery must engage only from eof-reached - the cache carries playback until it (proven cache-first, mpv 0.42.0)',
    );
});

test('the EOF end-clamp must never poison the position (#552 incident class)', () => {
    const t = (x) => x.replace(/\s+/g, '');
    const shim = t(
        fs
            .readFileSync('shim.js', 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, ' ')
            .replace(/\/\/[^\n]*/g, ' '),
    );
    // mpv clamps time-pos to the file end at EOF (keep-open seeks to the last
    // frame). A value AT the end arriving as a jump is the clamp, not
    // playback - accepting it made a dead stream report the FULL runtime as
    // completed (2026-12-23 incident: died at 1519.6s, reported 6591.58s;
    // 404-EOF probe: 8679.1s three seconds in, marked watched, resume
    // cleared). The tracker must reject exactly that.
    assert(
        /functiontrackPlaybackPosition\(pos\)\{if\(typeofpos!=='number'\)return;construntime=effectiveRuntimeSeconds\(\);constatEnd=runtime>0&&pos>=runtime-0\.2;constjumped=Math\.abs\(pos-currentPositionSeconds\)>3;if\(!\(atEnd&&jumped\)\)currentPositionSeconds=pos;\}/.test(
            shim,
        ) && (shim.match(/trackPlaybackPosition\(/g) || []).length >= 3,
        'the position tracker must reject the EOF end-clamp jump (#552 incident)',
    );
    // The premature-EOF decision must use the runtime ground truth (the max
    // of measured and metadata, #553) - currentDuration is still 0 in the
    // fast-death window and made the premature check inert ("pos=.../?s").
    // And the measured end must veto premature: with overshooting metadata a
    // true ending would otherwise churn recovery cycles after the film ends.
    assert(
        /consteofRuntime=effectiveRuntimeSeconds\(\);constpremature=eofRuntime>0[&][&]currentPositionSeconds<eofRuntime\*0\.9[&][&]currentPositionSeconds>5[&][&]!\(currentDuration>0[&][&]currentPositionSeconds>=currentDuration\*0\.9\);/.test(
            shim,
        ),
        'the premature-EOF decision must use the runtime ground truth and never fire at the measured end (#555 follow-up)',
    );
});

test('every release asset is attested and the attested set is the published set', () => {
    // #559: the v1.19.2/v1.19.3 assets were silently swapped after publish;
    // a digest record only helps when someone compares, a signed attestation
    // makes the swap provable. build.yml only runs on tag/override, so this
    // cannot exercise before the next release - the SHAPE is pinned pre-tag.
    const yml = fs.readFileSync('.github/workflows/build.yml', 'utf8');
    // The attested set IS the published set: assemble and upload must use the
    // identical find filter - one side drifting is the hole.
    const finds = yml.match(/find artifacts -type f[^\n]*/g) || [];
    assert(
        finds.length === 2 && finds[0] === finds[1],
        'the attested set must be the published set - assemble and upload need the identical find filter (#559)',
    );
    // Both attestations (SLSA provenance + SBOM) cover every release file.
    assert(
        (yml.match(/uses: actions\/attest@v4/g) || []).length === 2 &&
            (yml.match(/subject-path: 'release-files\/\*'/g) || []).length ===
                2,
        'both attestations must cover every release file (#559)',
    );
    // The SBOM step must not add an 8th release asset (sbom-action defaults
    // upload-release-assets to TRUE).
    assert(
        /upload-release-assets: false/.test(yml),
        'the SBOM step must not add release assets - the set stays exactly the published files (#559)',
    );
    // Attest BEFORE publish: the write-once override re-attests whatever it
    // uploads and can never leave stale provenance behind.
    assert(
        yml.indexOf('uses: actions/attest@v4') <
            yml.indexOf('- name: Create release'),
        'attestation must run before the release is created (#559)',
    );
});
