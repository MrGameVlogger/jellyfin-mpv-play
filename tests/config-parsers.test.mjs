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
    // Start-anchoring the value forms (the #499 Swift rewrite scanned the
    // whole tail, so a number pattern grabbed the "2" out of "jellyfin2"):
    [
        'v: https://jellyfin2.local:8096,',
        'https://jellyfin2.local:8096',
        'a digit-bearing bare URL must extract whole (number forms must not scan into it)',
    ],
    [
        'v: -5,',
        '',
        'a signed number matches no value form consistently (all three return empty)',
    ],
    [
        "v: 123 'x',",
        '123',
        'value forms are tried in order from the start of the tail',
    ],
];

// ---- Python runner (always available) ----
const PY_SCRIPT = `
import sys, types
src = open('linuxapp/src/config_parser.py', encoding='utf-8').read()
mod = types.ModuleType('cp'); exec(compile(src, 'cp', 'exec'), mod.__dict__)
mode = sys.argv[1] if len(sys.argv) > 1 else 'extract'
if mode == 'extract':
    out = mod.extract_value(sys.stdin.read(), 'v')
elif mode == 'strip':
    out = mod.strip_comments(sys.stdin.read())
elif mode == 'escape':
    out = mod.escape_config_value(sys.stdin.read())
elif mode == 'split':
    out = '\\n'.join(mod.split_config_array(sys.stdin.read()))
else:
    out = ''
# Bytes, never text-mode stdout: on Windows text mode translates \\n to
# \\r\\n and the joined items compared one byte off (windows-app failure).
sys.stdout.buffer.write(out.encode('utf-8'))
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

function runPython(configText, mode = 'extract') {
    return execFileSync(python, ['-c', PY_SCRIPT, mode], {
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

function runCSharp(configText, mode = 'extract') {
    return execFileSync('dotnet', [dotnetDll, mode], {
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

function runSwift(configText, mode = 'extract') {
    return execFileSync(swiftExe, mode === 'extract' ? [] : [mode], {
        input: configText,
        encoding: 'utf8',
    });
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

// ---- round-trip and unquoted URL cases (parser round-trip audit) ----

const ROUNDTRIP_CASES = [
    // [config text, expected value of key v]
    [
        "v: 'pa\"ss',",
        'pa"ss',
        'a raw " inside single quotes round-trips (pre-fix writers emit it raw)',
    ],
    ["v: ['a\\'b'],", "a'b", 'array items with escaped quotes extract whole'],
    ["v: ['a\"b'],", 'a"b', 'array items with a raw " extract whole'],
    [
        "v: ['--hwdec=auto', '--vo=gpu-next'],",
        '--hwdec=auto, --vo=gpu-next',
        'multi-item arrays join with plain \", \" (issue #498: the quote-comma-quote join corrupted the Windows UI)',
    ],
    [
        "v: 1,\nv: 'x',",
        'x',
        'the LAST key wins (JS object semantics: a later key overwrites an earlier one)',
    ],
    ["v: 'x',\nv: 1,", '1', 'the LAST key wins regardless of its value form'],
    [
        "v: 'real',\nnote: 'see v: 1',",
        'real',
        'a key mention inside a later string value must not shadow the real key (#505)',
    ],
    [
        "note: 'see v: 1',\nv: 'real',",
        'real',
        'the same in the other ordering (the mention is never an anchor)',
    ],
    [
        "v:\n'x',",
        '',
        'the value must start on the key line (single-line values; every writer emits one line per key)',
    ],
    [
        'v: https://demo.example.com',
        'https://demo.example.com',
        'an unquoted URL survives extraction (extract level)',
    ],
];

const STRIP_CASES = [
    // [config text, expected stripComments output]
    [
        'url: https://demo.example.com',
        'url: https://demo.example.com',
        'an unquoted URL survives comment stripping (strip level)',
    ],
];

const SPLIT_CASES = [
    // [field text, expected items joined by \n]
    [
        "'a, b', c",
        'a, b\nc',
        'a quoted item keeps its comma; the bare one splits off (#505 item 1)',
    ],
    [
        '--hwdec=auto, --vo=gpu-next',
        '--hwdec=auto\n--vo=gpu-next',
        'plain comma-separated flags',
    ],
    [
        '--user-agent=Foo Bar',
        '--user-agent=Foo Bar',
        'a single flag with spaces is ONE item (#505 item 2)',
    ],
    ["' x ', y", ' x \ny', 'edge spaces survive inside quotes'],
    ["a'b", "a'b", 'a bare item with a quote is kept as typed'],
];

// A value whose text contains the two-character sequences \t and \n: escaping
// it and extracting it back must return exactly these characters again.
const BACKSLASH_VALUE = 'C:\\tools\\new';

function assertRoundTrips(run, label) {
    // Aggregate failures so a mutation shows every red case's named message.
    const failures = [];
    const check = (actual, expected, why) => {
        if (actual !== expected) {
            failures.push(
                `${label}: ${why}\n  actual:   ${JSON.stringify(actual)}\n  expected: ${JSON.stringify(expected)}`,
            );
        }
    };
    for (const [configText, expected, why] of ROUNDTRIP_CASES) {
        check(run('extract', configText), expected, why);
    }
    for (const [field, expected, why] of SPLIT_CASES) {
        check(run('split', field), expected, why);
    }
    // The field is the extractor's join and the writer's split is its inverse:
    // extract -> split must return the original items.
    check(
        run('split', run('extract', "v: ['a, b', 'c'],")),
        'a, b\nc',
        'the array field must round-trip extract -> split (items with commas survive)',
    );
    check(
        run('split', run('extract', "v: ['--user-agent=Foo Bar', '--x=1'],")),
        '--user-agent=Foo Bar\n--x=1',
        'the array field must round-trip extract -> split (items with spaces survive)',
    );
    const escaped = run('escape', BACKSLASH_VALUE);
    check(
        escaped,
        'C:\\\\tools\\\\new',
        'escape must double the literal backslashes',
    );
    check(
        run('extract', `v: '${escaped}',`),
        BACKSLASH_VALUE,
        'a literal backslash-n sequence must round-trip escape -> unescape',
    );
    for (const [configText, expected, why] of STRIP_CASES) {
        check(run('strip', configText), expected, why);
    }
    if (failures.length > 0) {
        assert.fail(failures.join('\n'));
    }
}

test(
    'python parser round-trips quotes, escapes, and unquoted URLs',
    { skip: !python },
    () => {
        assertRoundTrips(
            (mode, input) => runPython(input, mode),
            'linuxapp/src/config_parser.py',
        );
    },
);

test(
    'C# parser round-trips quotes, escapes, and unquoted URLs',
    { skip: !dotnetDll },
    () => {
        assertRoundTrips(
            (mode, input) => runCSharp(input, mode),
            'winapp/Core/ConfigParser.cs',
        );
    },
);

test(
    'Swift parser round-trips quotes, escapes, and unquoted URLs',
    { skip: !swiftExe },
    () => {
        assertRoundTrips(
            (mode, input) => runSwift(input, mode),
            'macapp/Sources/ConfigParser.swift',
        );
    },
);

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
        // The exact regression case for the aesCbcDecrypt guards: AES-CBC
        // requires block-aligned input, and single-shot CCCrypt on unaligned
        // input is not reliably observable - depending on the build it either
        // fails (zeroing the output count) or reports SUCCESS with
        // uninitialized tail bytes. The old code surfaced either "" or that
        // garbage as the secret instead of nil. The fix rejects unaligned
        // input up front, so it is correct under either behavior. The HMAC is
        // valid so the tag guard passes and execution reaches aesCbcDecrypt.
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

// ---- source-shape pins (guard the fixes where a toolchain skips) ----

// Comments are stripped first so prose can never satisfy a needle, then all
// whitespace, so the needles match the shape of the code and not its layout.
function normalizedCode(text) {
    return text
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '')
        .replace(/#[^\n]*/g, '')
        .replace(/\s+/g, '');
}

function functionSlice(src, from, to) {
    const start = src.indexOf(from);
    const end = src.indexOf(to, start + from.length);
    assert(start >= 0 && end > start, `expected ${from} ... ${to}`);
    return src.slice(start, end);
}

test('all three settings writers split the field with the shared splitter', () => {
    // The writers must use the parser modules' quote-aware splitter (the
    // inverse of the extractor's join) - the old inline splits (and the
    // whitespace fallback) shredded flags containing commas or spaces
    // (issue #505 items 1-2). Source shape: each writer references its
    // platform's splitter and no writer keeps a whitespace split of the field.
    for (const [file, call] of [
        ['linuxapp/src/preferences.py', 'split_config_array('],
        ['winapp/Windows/SettingsWindow.xaml.cs', 'SplitConfigArray('],
        [
            'macapp/Sources/PreferencesWindowController.swift',
            'splitConfigArray(',
        ],
    ]) {
        const src = fs.readFileSync(file, 'utf8');
        assert(
            src.includes(call),
            `${file} must split the mpvFlags field with the shared splitter (${call})`,
        );
    }
    const win = fs.readFileSync(
        'winapp/Windows/SettingsWindow.xaml.cs',
        'utf8',
    );
    const mac = fs.readFileSync(
        'macapp/Sources/PreferencesWindowController.swift',
        'utf8',
    );
    assert(
        !win.includes('raw.Split(') &&
            !mac.includes('components(separatedBy: .whitespaces)'),
        'no settings writer may whitespace-split the mpvFlags field (#505 item 2)',
    );
});

test('all three strip implementations keep the guard shape', () => {
    // The behavioral runs above prove the semantics where toolchains exist;
    // this pins the shape of the quote-state walk in every implementation even
    // where a toolchain skipped its runner: quote state with escape-pair
    // consumption, and // starting a comment only outside quotes when it is
    // preceded by whitespace or sits at line start.
    const specs = [
        [
            'linuxapp/src/config_parser.py',
            'def strip_comments(',
            'def extract_value(',
            [
                'quote=ch',
                'ifch==quote:',
                'line[i+1]=="/"',
                'line[i-1].isspace()',
            ],
        ],
        [
            'macapp/Sources/ConfigParser.swift',
            'func stripComments(',
            'func extractValue(',
            [
                'quote=ch',
                'ifch==q',
                'chars[i+1]=="/"',
                'chars[i-1].isWhitespace',
            ],
        ],
        [
            'winapp/Core/ConfigParser.cs',
            'public static string StripComments(',
            'public static string ExtractValue(',
            [
                'quote=ch',
                'ch==quote',
                "line[i+1]=='/'",
                'char.IsWhiteSpace(line[i-1])',
            ],
        ],
    ];
    for (const [file, from, to, needles] of specs) {
        const shape = normalizedCode(
            functionSlice(fs.readFileSync(file, 'utf8'), from, to),
        );
        for (const needle of needles) {
            assert(
                shape.includes(needle),
                `${file} must keep the strip guard shape (${needle})`,
            );
        }
    }
});

test('the Swift crypto helpers keep their failure guards', () => {
    // The decryptValue cases above need a Swift toolchain; on Windows and
    // Linux this pin is the only guard on the decrypt/encrypt fixes. Shape
    // only: unaligned input is rejected and the CCCrypt status is checked in
    // both directions, so neither can silently store or return garbage.
    const src = fs.readFileSync('macapp/Sources/ConfigParser.swift', 'utf8');
    const decrypt = normalizedCode(
        functionSlice(src, 'func aesCbcDecrypt(', 'func constantTimeEqual('),
    );
    assert(
        decrypt.includes('data.count%kCCBlockSizeAES128==0'),
        'macapp/Sources/ConfigParser.swift: aesCbcDecrypt must reject unaligned input before CCCrypt',
    );
    assert(
        decrypt.includes('status==CCCryptorStatus(kCCSuccess)'),
        'macapp/Sources/ConfigParser.swift: aesCbcDecrypt must check the CCCrypt status (fails closed)',
    );
    const encrypt = normalizedCode(
        functionSlice(src, 'func aesCbcEncrypt(', 'func aesCbcDecrypt('),
    );
    assert(
        encrypt.includes('status==CCCryptorStatus(kCCSuccess)'),
        'macapp/Sources/ConfigParser.swift: aesCbcEncrypt must check the CCCrypt status (fails closed)',
    );
});
