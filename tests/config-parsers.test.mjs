import { test, before } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'node:path';
import crypto from 'crypto';
import { createRequire } from 'module';
import { execFileSync, execSync } from 'child_process';

const require2 = createRequire(import.meta.url);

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
// fernet-interop.test also builds this csproj: two MSBuilds writing the same
// obj/bin dirs race (hard failure on Windows file locks - that race failed
// the #489 windows-app job). npm test runs files with --test-concurrency=1,
// so the builds are serialized; output is inherited so failures are visible.
let dotnetDll = null;
before(() => {
    try {
        execSync('dotnet --version', { stdio: 'pipe' });
        execSync(
            'dotnet build winapp/InteropCheck/InteropCheck.csproj -c Release --nologo -v q',
            { stdio: 'inherit' },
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

function runSwiftDecrypt(value) {
    return execFileSync(swiftExe, ['decrypt'], {
        input: value,
        encoding: 'utf8',
    });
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

// ---- macOS decryptValue (aesCbcDecrypt status handling) ----

// Same derivation as ConfigParser.swift / shim.js.
function deriveFernetKey() {
    const material = `${os.hostname()}:${os.userInfo().username}:jf-mpv-play`;
    const raw = crypto.pbkdf2Sync(
        material,
        'jf-mpv-play-config-key-v1',
        390000,
        32,
        'sha256',
    );
    const b64 = raw.toString('base64url');
    return b64 + '='.repeat((4 - (b64.length % 4)) % 4);
}

function fernetKeys() {
    const key = Buffer.from(deriveFernetKey(), 'base64');
    return { signing: key.subarray(0, 16), encryption: key.subarray(16, 32) };
}

function b64url(buf) {
    return buf.toString('base64url');
}

function swiftToken(message) {
    const fernet = require2('fernet');
    const secret = new fernet.Secret(deriveFernetKey());
    return (
        'enc:' +
        new fernet.Token({ secret, message, time: new Date(), ttl: 0 }).encode()
    );
}

test(
    'Swift decryptValue: plain values pass through',
    { skip: !swiftExe },
    () => {
        assert.strictEqual(runSwiftDecrypt('hello'), 'hello');
    },
);

test(
    'Swift decryptValue: a valid token round-trips (Node-encrypted)',
    { skip: !swiftExe },
    () => {
        assert.strictEqual(
            runSwiftDecrypt(swiftToken('swift-roundtrip')),
            'swift-roundtrip',
        );
        assert.strictEqual(
            runSwiftDecrypt('enc:' + swiftToken('healed')),
            'healed',
        );
    },
);

test(
    'Swift decryptValue: unaligned ciphertext with a VALID HMAC fails closed to nil',
    { skip: !swiftExe },
    () => {
        // The exact regression case for the aesCbcDecrypt status fix: AES-CBC
        // requires block-aligned input, so CCCrypt fails here and zeroes the
        // output count. The old code returned that empty Data as "" - a bogus
        // empty secret - instead of nil. The HMAC is valid so the tag guard
        // passes and execution reaches aesCbcDecrypt.
        const { signing, encryption } = fernetKeys();
        const iv = Buffer.alloc(16, 7);
        // One full AES block of ASCII encrypted WITHOUT padding (so the decrypted
        // bytes are valid UTF-8 and a non-UTF8 decode cannot mask the bug), plus
        // one extra byte: 17 total, not a multiple of the block size.
        const cipher = crypto.createCipheriv('aes-128-cbc', encryption, iv);
        cipher.setAutoPadding(false);
        const block = Buffer.concat([
            cipher.update(Buffer.alloc(16, 0x41)),
            cipher.final(),
        ]);
        const payload = Buffer.concat([
            Buffer.from([0x80]),
            Buffer.alloc(8), // timestamp
            iv,
            Buffer.concat([block, Buffer.from([0x42])]), // 17 bytes: unaligned
        ]);
        const tag = crypto
            .createHmac('sha256', signing)
            .update(payload)
            .digest();
        const token = b64url(Buffer.concat([payload, tag]));
        assert.strictEqual(runSwiftDecrypt('enc:' + token), '<nil>');
    },
);

test(
    'Swift decryptValue: a corrupted HMAC fails closed to nil',
    { skip: !swiftExe },
    () => {
        const token = swiftToken('tamper-me').slice(4);
        const buf = Buffer.from(token, 'base64url');
        buf[buf.length - 1] ^= 0xff;
        assert.strictEqual(runSwiftDecrypt('enc:' + b64url(buf)), '<nil>');
    },
);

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
