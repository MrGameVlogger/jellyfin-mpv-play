#!/usr/bin/env node
// Mutation proof helper for tests/probe-policy.test.mjs.
//
// Writes <output> as a copy of tests/support/probe-policy-mirror.mjs with
// exactly ONE fix behavior reverted, so the behavioral cases can be shown to
// go red (each with its named message) against a temp copy of the algorithm:
//
//   node tests/support/probe-policy-mutate.mjs m1-wait-all %TEMP%/mirror-m1.mjs
//   $env:PROBE_POLICY_MIRROR='%TEMP%/mirror-m1.mjs'; node --test tests/probe-policy.test.mjs
//
// Mutations and the cases they must redden:
//   m1-wait-all        #491 defect 1: the accepted candidate still waits out
//                      the shared deadline (Task.WaitAll) -> the "defect 1"
//                      case goes red (selection takes the budget, not 25ms).
//   m2-first-completes wrong fix for defect 1: the wait settles as soon as ANY
//                      probe completes, so a fast system node preempts a
//                      slower bundled one -> the "defect 2" inversion case
//                      goes red.
//   m3-no-kill         #491 defect 3: outstanding probes are never killed ->
//                      the kill assertions go red (fake probes + real-child
//                      process-death case).
//   m4-no-fallback     #491 defect 2: no completed-success fallback at the
//                      deadline ("node not found" with a working node) -> the
//                      "defect 2 false negative" case goes red.
import fs from 'fs';

const MUTATIONS = {
    'm1-wait-all': {
        from: `            if (entry.status === 'ok') {
                chosen = entry;
                break;
            }`,
        to: `            if (entry.status === 'ok') {
                chosen = entry;
                await sleep(Math.max(0, deadline - now()));
                break;
            }`,
    },
    'm2-first-completes': {
        from: `            const outcome = await waitFor(entry);`,
        to: `            const outcome = await Promise.race([
                ...probes.map((e) => Promise.resolve(e.probe.done)),
                sleep(Math.max(0, deadline - now()), TIMED_OUT),
            ]) === TIMED_OUT
                ? TIMED_OUT
                : entry.status;`,
    },
    'm3-no-kill': {
        from: `                entry.killed = true;
                entry.probe.kill();`,
        to: `                entry.killed = true;
                // reverted: the probe is left running (the #491 leak)`,
    },
    'm4-no-fallback': {
        from: `            chosen = probes.find((entry) => entry.status === 'ok') ?? null;`,
        to: `            chosen = null;`,
    },
};

const [name, out] = process.argv.slice(2);
if (!name || !out || !MUTATIONS[name]) {
    console.error(
        `usage: node tests/support/probe-policy-mutate.mjs <${Object.keys(MUTATIONS).join('|')}> <output>`,
    );
    process.exit(2);
}
const source = fs.readFileSync('tests/support/probe-policy-mirror.mjs', 'utf8');
const { from, to } = MUTATIONS[name];
const hits = source.split(from).length - 1;
if (hits !== 1) {
    console.error(`mutation ${name}: expected 1 match, found ${hits}`);
    process.exit(1);
}
fs.writeFileSync(out, source.replace(from, to));
console.error(`wrote ${name} to ${out}`);
