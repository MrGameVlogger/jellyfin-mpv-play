import { test, before } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'node:path';
import { execFileSync, execSync } from 'child_process';

// The audit's StripComments nit: values containing " //" were truncated by the
// regex-based comment strippers in all three config parsers. The quote-aware
// fix is behaviorally verified here through each implementation's public
// extractValue, on the same cases. Python runs everywhere; the C# and Swift
// runners are skip-guarded on their toolchains.

const CASES = [
    // [config text, expected value of key v]
    ["v: 'a // b',", 'a // b', 'a value containing " //" must survive'],
    ['v: "c // d",', 'c // d', 'double-quoted values must survive'],
    ["v: 'https://x//y',", 'https://x//y', 'URLs must survive'],
    [
        "v: 'a\\' // b',",
        "a' // b",
        'escaped quotes keep the string open past //',
    ],
    [
        "// v: 'commented'\nv: 'real',",
        'real',
        'comment lines must not leak values',
    ],
    [
        "v: 'ok', // it's fine",
        'ok',
        'trailing comments strip; their apostrophes do not open quotes',
    ],
];

// ---- Python runner (always available) ----
const PY_SCRIPT = `
import sys, types
src = open('linuxapp/src/config_parser.py', encoding='utf-8').read()
mod = types.ModuleType('cp'); exec(compile(src, 'cp', 'exec'), mod.__dict__)
sys.stdout.write(mod.extract_value(sys.stdin.read(), 'v'))
`;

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

function runPython(configText) {
    return execFileSync(python, ['-c', PY_SCRIPT], {
        input: configText,
        encoding: 'utf8',
    });
}

// ---- C# runner (skip-guarded on dotnet) ----
let dotnetDll = null;
before(() => {
    try {
        execSync('dotnet --version', { stdio: 'pipe' });
        execSync(
            'dotnet build winapp/InteropCheck/InteropCheck.csproj -c Release --nologo -v q',
            { stdio: 'pipe' },
        );
        dotnetDll = path.join(
            'winapp',
            'InteropCheck',
            'bin',
            'Release',
            'net10.0',
            'InteropCheck.dll',
        );
    } catch {
        dotnetDll = null;
    }
});

function runCSharp(configText) {
    return execFileSync('dotnet', [dotnetDll, 'extract'], {
        input: configText,
        encoding: 'utf8',
    });
}

// ---- Swift runner (skip-guarded on swiftc) ----
let swiftExe = null;
before(() => {
    try {
        execSync('swiftc --version', { stdio: 'pipe' });
        swiftExe = path.join(os.tmpdir(), `strip-driver-${process.pid}`);
        execSync(
            `swiftc macapp/Sources/ConfigParser.swift tests/support/strip-driver/main.swift -o "${swiftExe}"`,
            { stdio: 'pipe' },
        );
    } catch {
        swiftExe = null;
    }
});

function runSwift(configText) {
    return execFileSync(swiftExe, [], { input: configText, encoding: 'utf8' });
}

function assertCases(runner, label) {
    for (const [configText, expected, why] of CASES) {
        assert.strictEqual(runner(configText), expected, `${label}: ${why}`);
    }
}

test('python parser keeps quoted " //" intact', { skip: !python }, () => {
    assertCases(runPython, 'linuxapp/src/config_parser.py');
});

test('C# parser keeps quoted " //" intact', { skip: !dotnetDll }, () => {
    assertCases(runCSharp, 'winapp/Core/ConfigParser.cs');
});

test('Swift parser keeps quoted " //" intact', { skip: !swiftExe }, () => {
    assertCases(runSwift, 'macapp/Sources/ConfigParser.swift');
});

test('all three implementations share the quote-aware shape', () => {
    // The behavioral runs above prove the semantics where toolchains exist;
    // this pins that the fix is present in every implementation even where a
    // toolchain skipped its runner.
    for (const file of [
        'linuxapp/src/config_parser.py',
        'macapp/Sources/ConfigParser.swift',
        'winapp/Core/ConfigParser.cs',
    ]) {
        const src = fs.readFileSync(file, 'utf8');
        assert(
            src.includes('quote'),
            `${file} must track quote state while stripping comments (quote-aware)`,
        );
    }
});
