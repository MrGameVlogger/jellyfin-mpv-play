// JS mirror of the node-probe selection algorithm shared by
// winapp/Core/NodeProcessManager.cs (FindNodePath) and
// macapp/Sources/NodeProcessManager.swift (findNodePath). The two native
// implementations cannot run inside `npm test` (WPF project / Swift toolchain),
// so this port carries their exact control flow - all probes started up front,
// "first success in priority order" acceptance, one shared deadline with a
// completed-success fallback, and kill + warn for probes still running at the
// deadline - and tests/probe-policy.test.mjs drives it with fake probes. The
// same test pins the two native sources to the shapes used here, so the mirror
// cannot silently drift from the code it verifies.
//
// Probe protocol: startProbe(path) returns { done, kill } where `done` is a
// promise resolving true iff the probe process ran `--version` and exited 0,
// and kill() terminates a still-running probe. `path` is opaque to the mirror.

const TIMED_OUT = Symbol('probe-deadline');

function defaultSleep(ms, value) {
    // No unref: the mirror runs inside node:test, where an unref'd deadline
    // timer does not keep the event loop alive - a test whose only remaining
    // work is the deadline (a hanging fake probe has no handle) strands its
    // await and node:test aborts the file with 'Promise resolution is still
    // pending but the event loop has already resolved' (seen on the Windows
    // CI runner). The natives' probe handles keep their runtimes alive too.
    return new Promise((resolve) => {
        setTimeout(() => resolve(value), ms);
    });
}

/**
 * Selects a node binary from `candidates` (listed in priority order:
 * bundled > system > newest nvm) using parallel probes.
 *
 * Returns { path, kind, deadlineHit, stillRunning, logs }. `path` is null when
 * no probe succeeded - the mirror reports "node not found" only then, like the
 * native implementations.
 */
export async function selectNode(candidates, startProbe, options = {}) {
    const budgetMs = options.budgetMs ?? 1500;
    const now = options.now ?? Date.now;
    const sleep = options.sleep ?? defaultSleep;
    const deadline = now() + budgetMs;
    const logs = [];

    // Every probe starts immediately: parallelism is what bounds the broken
    // candidate case (#491 froze the UI probing one candidate at a time).
    const probes = candidates.map((candidate) => {
        const entry = {
            path: candidate.path,
            kind: candidate.kind,
            status: 'pending',
            killed: false,
            probe: startProbe(candidate.path),
        };
        Promise.resolve(entry.probe.done).then(
            (ok) => {
                entry.status = ok ? 'ok' : 'failed';
            },
            () => {
                entry.status = 'failed';
            },
        );
        return entry;
    });

    const waitFor = (entry) =>
        Promise.race([
            Promise.resolve(entry.probe.done).then(() => entry.status),
            sleep(Math.max(0, deadline - now()), TIMED_OUT),
        ]);

    let chosen = null;
    try {
        // First success in priority order: the list is walked in bundled >
        // system > newest-nvm order and each candidate is awaited as its turn
        // comes, so a good candidate returns the moment IT answers - a hanging
        // probe further down cannot delay it - while a slow bundled node still
        // beats a quick system node whenever it answers inside the budget.
        for (const entry of probes) {
            const outcome = await waitFor(entry);
            if (outcome === TIMED_OUT) {
                // Deadline hit while this candidate was still probing; the
                // fallback below decides between the successes that DID answer.
                break;
            }
            if (entry.status === 'ok') {
                chosen = entry;
                break;
            }
        }

        // Probes still running here are running AT the deadline (an early
        // winner has already been accepted and skips this): name them before
        // deciding, so a "node not found" - or a fallback win - is never
        // silent about the candidates that never answered.
        if (chosen === null) {
            for (const entry of probes) {
                if (entry.status === 'pending') {
                    logs.push(
                        `WARN: node probe still running at the ${budgetMs}ms deadline, killing: ${entry.path}`,
                    );
                }
            }
        }

        // Deadline fallback: a completed success beats a false "node not
        // found" - anything the parallel probes proved runnable is used, in the
        // same priority order.
        if (chosen === null) {
            chosen = probes.find((entry) => entry.status === 'ok') ?? null;
        }
    } finally {
        // An early winner or the deadline leaves probes mid-flight; kill them
        // so no hung `node --version` process survives its budget.
        for (const entry of probes) {
            if (entry.status === 'pending') {
                entry.killed = true;
                entry.probe.kill();
            }
        }
    }

    if (chosen === null) {
        logs.push('ERROR: node not found in bundle or system');
    } else {
        logs.push(`Using ${chosen.kind} node: ${chosen.path}`);
    }
    return {
        path: chosen === null ? null : chosen.path,
        kind: chosen === null ? null : chosen.kind,
        stillRunning: probes
            .filter((entry) => entry.status === 'pending')
            .map((entry) => entry.path),
        killed: probes
            .filter((entry) => entry.killed)
            .map((entry) => entry.path),
        logs,
    };
}
