import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync } from 'child_process';

// The enc: prefix on config secrets must be written exactly once. An early
// winapp build doubled it: the UI writers added a prefix on top of
// Fernet.Encrypt's own, so the shim sent ciphertext as the password (401 loop)
// and SettingsWindow crashed decoding the malformed token as base64url.
// These pins fail if the doubled form returns to any writer.

function sourceFiles(dir, exts) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...sourceFiles(p, exts));
        else if (exts.some((e) => entry.name.endsWith(e))) out.push(p);
    }
    return out;
}

test('no writer double-prefixes the enc: marker', () => {
    const files = [
        ...sourceFiles('winapp', ['.cs']),
        ...sourceFiles('macapp', ['.swift']),
        ...sourceFiles('linuxapp', ['.py']),
        path.join('windows', 'encrypt-config.js'),
    ];
    assert(files.length > 0, 'no writer sources found to scan');
    for (const file of files) {
        const text = fs.readFileSync(file, 'utf8');
        assert(
            !/["'`]enc:enc:/.test(text),
            `doubled enc: prefix literal in ${file}`,
        );
        assert(
            !/"enc:"\s*\+\s*Fernet\.Encrypt/.test(text),
            `caller-side enc: prefix over Fernet.Encrypt in ${file} (Encrypt already returns the prefixed token)`,
        );
    }
});

test('encrypt-config.js keeps both quote styles intact', () => {
    // Behavioral regression pin: the double-quoted branch of the field regex
    // used to match without its `key:` prefix, so the replacer injected a
    // literal `undefined` before the encrypted token and left an unparseable
    // config. Both quote styles must come out as valid single-quoted enc:
    // values, and comment lines must keep their example values.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enc-prefix-'));
    try {
        const cfg = path.join(dir, 'config.js');
        fs.writeFileSync(
            cfg,
            [
                "server: 'https://example.com:8096',",
                'password: "double-quoted-secret",',
                "apiKey: 'single-quoted-secret',",
                "    // apiKey: 'your-api-key-here',",
            ].join('\n'),
        );
        execFileSync(process.execPath, ['windows/encrypt-config.js', cfg], {
            stdio: 'pipe',
        });
        const out = fs.readFileSync(cfg, 'utf8');
        assert(
            !out.includes('undefined'),
            'encrypt-config must not inject "undefined" into the config',
        );
        assert(
            /password: 'enc:[A-Za-z0-9_=-]+'/.test(out),
            'a double-quoted password must survive as a valid enc: value',
        );
        assert(
            /apiKey: 'enc:[A-Za-z0-9_=-]+'/.test(out),
            'a single-quoted apiKey must survive as a valid enc: value',
        );
        assert(
            out.includes("// apiKey: 'your-api-key-here'"),
            'comment lines must keep their example values',
        );
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('Fernet.Encrypt returns the prefixed token (cross-platform contract)', () => {
    const fernet = fs.readFileSync(
        path.join('winapp', 'Core', 'Fernet.cs'),
        'utf8',
    );
    assert(
        fernet.includes('return EncPrefix + ToBase64Url(token);'),
        'Encrypt must return exactly one enc: prefix; callers must not add another',
    );
});

test('doubled-prefix tokens are healed on read and on Settings save', () => {
    const fernet = fs.readFileSync(
        path.join('winapp', 'Core', 'Fernet.cs'),
        'utf8',
    );
    assert(
        fernet.includes('NormalizeToken'),
        'Fernet.NormalizeToken helper missing',
    );
    const settings = fs.readFileSync(
        path.join('winapp', 'Windows', 'SettingsWindow.xaml.cs'),
        'utf8',
    );
    assert(
        settings.includes('Fernet.NormalizeToken(stored)'),
        'Settings must re-emit stored tokens through NormalizeToken so old configs heal on save',
    );
    const shim = fs.readFileSync('shim.js', 'utf8');
    assert(
        shim
            .replace(/\s+/g, '')
            .includes("while(body.startsWith('enc:'))body=body.slice(4);"),
        'decryptConfigValue must strip repeated enc: prefixes before fernet decode',
    );
});
