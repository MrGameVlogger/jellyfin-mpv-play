import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

test('launch.bat node probe captures output through cmd.exe for /f', (t) => {
    // cmd.exe strips the first and last quote of a `for /f` backquoted command,
    // so a quoted exe path (any bundle path with spaces) made the probe capture
    // nothing and configured mpvPath/mpvFlags silently vanished. The fix wraps
    // the command in caret-escaped quotes; this runs the REAL probe line from
    // launch.bat under cmd.exe against a node.exe in a path with spaces.
    if (process.platform !== 'win32') {
        t.skip('cmd.exe for /f quoting is Windows-only');
        return;
    }
    const launch = fs.readFileSync('windows/launch.bat', 'utf8');
    const line = launch
        .split(/\r?\n/)
        .find((l) => l.includes('MPV_CONFIG=%%P'));
    assert(line, 'launch.bat must contain the node probe line');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'launch probe '));
    try {
        const nodeDir = path.join(dir, 'node');
        fs.mkdirSync(nodeDir);
        fs.copyFileSync(process.execPath, path.join(nodeDir, 'node.exe'));
        fs.writeFileSync(
            path.join(dir, 'cfg.js'),
            "module.exports = { mpvPath: 'PROBE_OK' };\n",
        );
        const bat = [
            '@echo off',
            'setlocal DisableDelayedExpansion',
            `set "NODE_BIN=${path.join(dir, 'node', 'node.exe')}"`,
            `set "CONFIG_FILE=${path.join(dir, 'cfg.js')}"`,
            line,
            'echo captured=%MPV_CONFIG%',
        ].join('\r\n');
        const batPath = path.join(dir, 'probe.bat');
        fs.writeFileSync(batPath, bat);
        const out = execFileSync('cmd.exe', ['/d', '/c', batPath], {
            encoding: 'utf8',
        });
        assert(
            out.includes('captured=PROBE_OK'),
            `the node probe must capture node output through cmd for /f ` +
                `(exe path contains spaces). Got:\n${out}`,
        );
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
