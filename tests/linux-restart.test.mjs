import { test } from 'node:test';
import assert from 'node:assert';
import { execSync, execFileSync } from 'child_process';

// Behavioral coverage for PR #492's kill-the-replacement mechanism
// (linuxapp/src/node_manager.py, fix 39e3fde): _terminate_process's 2s SIGKILL
// fallback must target the process it was created for. Before the fix it
// re-read self.process at fire time - which start() had reassigned to the
// replacement shim - and killed the NEW process two seconds after a restart.
// The same fix made start() wait for the old process to exit before spawning,
// so a restart never overlaps two shims on the IPC socket.
//
// The harness (tests/support/restart_harness.py) drives the REAL module with
// config_parser stubbed and dummy child processes (`time.sleep(30)` posing as
// shim.js), so the test is hermetic. The module under test is overridable via
// NODE_MANAGER_MODULE for the mutation proof: reverting _kill_process to read
// self.process must redden "the replacement must survive" below.
//
// MUTATION PROOF (temp copy of node_manager.py, run with NODE_MANAGER_MODULE):
//   replace `def _kill_process(self, proc):\n        if proc and proc.poll()`
//   with   `def _kill_process(self, proc=None):\n        proc = self.process\n        if proc and proc.poll()`
//   -> "the 2s SIGKILL fallback must never kill the replacement shim" goes red.
//   delete the `self._wait_for_exit(old)` line
//   -> "start() must wait for the old shim to exit before spawning" goes red
//      (POSIX only - Windows TerminateProcess cannot be ignored).

const modulePath =
    process.env.NODE_MANAGER_MODULE || 'linuxapp/src/node_manager.py';

let python = null;
for (const cmd of ['python3', 'python']) {
    try {
        execSync(`${cmd} --version`, { stdio: 'pipe' });
        python = cmd;
        break;
    } catch {
        // try the next name
    }
}

function runHarness() {
    const out = execFileSync(
        python,
        ['tests/support/restart_harness.py', modulePath],
        { encoding: 'utf8', timeout: 60000 },
    );
    return JSON.parse(out);
}

test(
    'restart() leaves the replacement shim alive past the SIGKILL fallback window (PR #492)',
    { skip: !python },
    () => {
        const result = runHarness();
        for (const [name, scenario] of [
            ['plain', result.plain],
            ['sigtermIgnoring', result.sigtermIgnoring],
        ]) {
            assert.equal(
                scenario.error,
                undefined,
                `${name}: harness failed to drive start(): ${scenario.error}`,
            );
        }

        // The mechanism PR #492 fixed: the 2s SIGKILL fallback fires while the
        // replacement is live, so it must kill the process it was created for
        // (the old shim), never self.process as reassigned by start().
        assert.equal(
            result.plain.replacementAlive,
            true,
            'the 2s SIGKILL fallback must never kill the replacement shim (it fires 2s after a restart, when self.process is already the NEW process)',
        );
        assert.notEqual(
            result.plain.replacementPid,
            result.plain.firstPid,
            'the restart must actually have spawned a replacement',
        );
        assert.equal(
            result.plain.oldExited,
            true,
            'the old shim must not survive its terminate',
        );

        // The second half of the fix: the replacement is spawned only after the
        // old process is gone, so two shims never overlap on the IPC socket.
        // Only observable where SIGTERM can be ignored (POSIX).
        if (result.sigtermIgnoring.overlapChecked) {
            assert.equal(
                result.sigtermIgnoring.oldExitedBeforeSpawn,
                true,
                'start() must wait for the old shim to exit before spawning the replacement (no IPC-socket/lock overlap)',
            );
        }
    },
);
