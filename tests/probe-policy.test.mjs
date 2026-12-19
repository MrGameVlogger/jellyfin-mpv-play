import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import { join } from 'path';
import { spawn } from 'child_process';
import { pathToFileURL } from 'node:url';

// Regression coverage for the node-probe selection policy (the #491 follow-up:
// defect 1 latency regression, defect 2 priority inversion + false negatives,
// defect 3 probe leaks). The real implementations live in
// winapp/Core/NodeProcessManager.cs (FindNodePath) and
// macapp/Sources/NodeProcessManager.swift (findNodePath); neither can run
// inside `npm test`, so the algorithm is driven through its JS mirror
// (tests/support/probe-policy-mirror.mjs - a faithful port of the shared
// control flow) and the two native sources are pinned to the same shapes
// below. The Swift side is mirror-verified this way: no Swift toolchain runs
// here, so its behavior is proven on the mirror plus source pins.
//
// MUTATION PROOF: tests/support/probe-policy-mutate.mjs writes a temp copy of
// the mirror with one fix behavior reverted; each case below then goes red
// with its named message:
//   m1-wait-all        -> "defect 1" case (selection waits out the deadline)
//   m2-first-completes -> "defect 2" inversion case (system preempts bundled)
//   m3-no-kill         -> "defect 3" kill cases (fake + real process)
//   m4-no-fallback     -> "defect 2" false-negative case ("" with a good node)
// Reverting the native sources to their #491 shapes (WaitAll / DispatchGroup,
// no Kill) turns the matching source pins at the bottom red.

const mirrorPath =
    process.env.PROBE_POLICY_MIRROR || 'tests/support/probe-policy-mirror.mjs';
const { selectNode } = await import(pathToFileURL(mirrorPath).href);

const cand = (name, kind) => ({ path: name, kind });

// Fake probes for the mirror's { done, kill } protocol. `specs` maps a probe
// name to { kind: 'ok' | 'fail' | 'hang', afterMs }. Every probe lands in
// `records` so cases can assert WHICH probes were killed.
function startFakes(specs, records) {
    return (name) => {
        const spec = specs[name];
        assert.ok(spec, `no fake probe spec for ${name}`);
        const record = { path: name, killed: false };
        records.push(record);
        let settleHang = null;
        return {
            done:
                spec.kind === 'hang'
                    ? new Promise((resolve) => {
                          // A killed probe settles like a real process whose
                          // kill delivers an exit. A never-settling placeholder
                          // leaves a promise pending forever, which node:test
                          // reports as a runner-level error once the loop
                          // drains (seen on the Windows CI runner: 'Promise
                          // resolution is still pending but the event loop has
                          // already resolved').
                          settleHang = () => resolve(false);
                      })
                    : new Promise((resolve) =>
                          setTimeout(
                              () => resolve(spec.kind === 'ok'),
                              spec.afterMs,
                          ),
                      ),
            kill: () => {
                record.killed = true;
                if (settleHang) settleHang();
            },
        };
    };
}

test('good fast probe + later broken probe: accepted at the fast probe time, not the deadline (defect 1)', async () => {
    const records = [];
    const start = startFakes(
        {
            fast: { kind: 'ok', afterMs: 25 },
            broken: { kind: 'hang' },
        },
        records,
    );
    const t0 = Date.now();
    const result = await selectNode(
        [cand('fast', 'bundled'), cand('broken', 'system')],
        start,
        { budgetMs: 400 },
    );
    const elapsed = Date.now() - t0;
    assert.equal(result.path, 'fast', 'the good fast probe must be selected');
    assert.ok(
        elapsed < 200,
        `selection took ${elapsed}ms - it must complete near the fast probe's own completion (25ms), NOT at the 400ms deadline (defect 1: #491's Task.WaitAll waited for every candidate)`,
    );
    assert.equal(
        records.find((r) => r.path === 'broken').killed,
        true,
        'the abandoned hanging probe must be killed (defect 3)',
    );
});

test('slower bundled probe within budget beats a fast system probe (defect 2: no priority inversion)', async () => {
    const start = startFakes(
        {
            bundled: { kind: 'ok', afterMs: 250 },
            system: { kind: 'ok', afterMs: 20 },
        },
        [],
    );
    const result = await selectNode(
        [cand('bundled', 'bundled'), cand('system', 'system')],
        start,
        { budgetMs: 800 },
    );
    assert.equal(
        result.path,
        'bundled',
        'bundled > system priority must hold whenever the bundled probe answers within its budget (defect 2: a fast system node must never preempt a slower bundled node)',
    );
});

test('probe still running at the deadline is logged and killed (defect 3)', async () => {
    const records = [];
    const start = startFakes(
        {
            hanging: { kind: 'hang' },
            broken: { kind: 'fail', afterMs: 20 },
        },
        records,
    );
    const result = await selectNode(
        [cand('hanging', 'bundled'), cand('broken', 'system')],
        start,
        { budgetMs: 300 },
    );
    assert.equal(result.path, null, 'nothing runnable must report not-found');
    assert.equal(
        records.find((r) => r.path === 'hanging').killed,
        true,
        'a probe still running at the deadline must be killed (defect 3: #491 leaked a hung `node --version` per candidate)',
    );
    assert.ok(
        result.logs.some((l) =>
            l.startsWith('WARN: node probe still running at the'),
        ),
        'a probe still running at the deadline must be logged as such before the selection gives up (defect 2: the silent "node not found")',
    );
});

test('deadline with a still-running high-priority probe falls back to a completed success (defect 2 false negative)', async () => {
    const records = [];
    const start = startFakes(
        {
            bundled: { kind: 'hang' },
            system: { kind: 'ok', afterMs: 20 },
        },
        records,
    );
    const result = await selectNode(
        [cand('bundled', 'bundled'), cand('system', 'system')],
        start,
        { budgetMs: 300 },
    );
    assert.equal(
        result.path,
        'system',
        'a completed success must beat a false "node not found" at the deadline (defect 2: #491 could return "" with a working node present)',
    );
    assert.equal(
        records.find((r) => r.path === 'bundled').killed,
        true,
        'the never-answering probe must be killed at the deadline (defect 3)',
    );
    assert.ok(
        result.logs.some((l) =>
            l.startsWith('WARN: node probe still running at the'),
        ),
        'the never-answering bundled probe must be logged as still running at the deadline',
    );
});

test('killing a timed-out probe actually kills its process (defect 3, real children)', async () => {
    // Real node child processes, not fakes: `kill()` must terminate the
    // process, not just flip a flag. Runs everywhere `npm test` runs - the
    // probe binary is the node executing this test. The children are unref'd
    // and reaped in a finally so a regression that FAILS to kill them fails
    // the case instead of hanging the suite on a live child.
    const children = new Map();
    const start = (name) => {
        const script =
            name === 'hanging'
                ? 'setInterval(() => {}, 1000)'
                : 'process.exit(1)';
        const child = spawn(process.execPath, ['-e', script], {
            stdio: 'ignore',
        });
        child.unref();
        const exited = new Promise((resolve) =>
            child.on('exit', (code) => resolve(code === 0)),
        );
        children.set(name, { child, exited });
        return { done: exited, kill: () => child.kill() };
    };
    try {
        const result = await selectNode(
            [cand('hanging', 'bundled'), cand('broken', 'system')],
            start,
            { budgetMs: 300 },
        );
        assert.equal(result.path, null, 'neither real probe is runnable');
        assert.ok(
            result.killed.includes('hanging'),
            'the timed-out probe must be killed (defect 3)',
        );
        const dead = await Promise.race([
            children.get('hanging').exited.then(() => true),
            new Promise((resolve) => setTimeout(() => resolve(false), 3000)),
        ]);
        assert.equal(
            dead,
            true,
            'killing a timed-out probe must actually terminate its process (defect 3: #491 never killed it at all)',
        );
    } finally {
        for (const { child, exited } of children.values()) {
            if (child.exitCode === null && child.signalCode === null) {
                child.kill();
            }
            await exited;
        }
    }
});

// ---- source pins: the mirror above only helps if the natives keep its shape ----

// Comments stripped: a fix rendered inert by commenting it out must still
// fail its pin (same idea as log-contracts.test.mjs's literal counting).
const stripComments = (s) =>
    s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');

test('winapp FindNodePath keeps the shared selection shape the mirror verifies', () => {
    const src = stripComments(
        fs.readFileSync(
            join('winapp', 'Core', 'NodeProcessManager.cs'),
            'utf8',
        ),
    );
    for (const [needle, why] of [
        ['NodeProbe.Start(path)', 'probes must own their process (kill-able)'],
        [
            'Done.Wait((int)remaining)',
            'candidates must be awaited in priority order under one shared deadline',
        ],
        [
            'return probes[i].Path;',
            'the first success in priority order must return immediately (defect 1)',
        ],
        [
            'IsCompletedSuccessfully',
            'the deadline must fall back to completed successes (defect 2 false negatives)',
        ],
        [
            'node probe still running at the',
            'a probe still running at the deadline must be logged',
        ],
        [
            'probe.Kill();',
            'probes abandoned or timed out must be killed (defect 3)',
        ],
        ['_process.Kill();', 'the probe must kill its child process'],
    ]) {
        assert.ok(
            src.includes(needle),
            `winapp/Core/NodeProcessManager.cs must contain "${needle}" - ${why}`,
        );
    }
    // Scoped to the selection path: the invariant is "no per-probe budget in
    // FindNodePath", not "never WaitForExit in this file" - the stop chain
    // legitimately waits on the shim process, and the file-wide negative
    // blocked exactly that (#532 work).
    const selection = src
        .slice(src.indexOf('FindNodePath'), src.indexOf('PipeNameFromConfig'))
        .replace(/\s+/g, '');
    assert.ok(
        selection.includes('FindNodePath') &&
            !selection.includes('WaitForExit(3000)'),
        'the per-probe 3s WaitForExit is gone from FindNodePath: the shared deadline is the only probe budget (and it must kill, not leak)',
    );
});

test('macapp findNodePath keeps the shared selection shape the mirror verifies', () => {
    const src = stripComments(
        fs.readFileSync(
            join('macapp', 'Sources', 'NodeProcessManager.swift'),
            'utf8',
        ),
    );
    for (const [needle, why] of [
        ['NodeProbe(path:', 'probes must own their process (kill-able)'],
        [
            'probe.wait(until: deadline)',
            'candidates must be awaited in priority order under one shared deadline',
        ],
        [
            'chosen = probe',
            'the first success in priority order must be accepted immediately (defect 1)',
        ],
        [
            'probes.first(where: { $0.succeeded })',
            'the deadline must fall back to completed successes (defect 2 false negatives)',
        ],
        [
            'node probe still running at the 1.5s deadline',
            'a probe still running at the deadline must be logged',
        ],
        [
            'process.terminate()',
            'probes abandoned or timed out must be killed (defect 3)',
        ],
    ]) {
        assert.ok(
            src.includes(needle),
            `macapp/Sources/NodeProcessManager.swift must contain "${needle}" - ${why}`,
        );
    }
    assert.ok(
        !src.includes('DispatchGroup'),
        'the #491 DispatchGroup shape is gone: the wait must accept the first success in priority order, not all candidates',
    );
});
