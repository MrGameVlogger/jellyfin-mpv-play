import { test, before } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import crypto from 'crypto';
import os from 'os';
import { createRequire } from 'module';

// The audit (F-21) noted decryptConfigValue — the shim's last line of defense
// for config secrets — had no runtime test, only source-shape pins. This
// extracts the REAL function from shim.js and executes it: a pin can pass
// while the behavior is broken, an execution cannot.
//
// The function is self-contained (all requires inside its body); the only
// module dependency is the log() call in its failure path, passed in here as
// a stub so the warning can be asserted too.

const require2 = createRequire(import.meta.url);

function extractDecryptConfigValue() {
    const shim = fs.readFileSync('shim.js', 'utf8');
    const start = shim.indexOf('function decryptConfigValue(value)');
    assert.ok(start > 0, 'decryptConfigValue not found in shim.js');
    let depth = 0;
    let i = shim.indexOf('{', start);
    const open = i;
    for (; i < shim.length; i++) {
        if (shim[i] === '{') depth++;
        if (shim[i] === '}') {
            depth--;
            if (depth === 0) break;
        }
    }
    const source = shim.slice(start, i + 1);
    const warnings = [];
    // crypto mirrors shim.js's module-scope require; the function body reads
    // crypto.pbkdf2Sync from it (and require/log for its own imports and the
    // failure-path warning).
    const fn = new Function(
        'require',
        'log',
        'crypto',
        `${source}\nreturn decryptConfigValue;`,
    )(require2, (level) => warnings.push(level), crypto);
    return { fn, warnings };
}

// Same derivation as shim.js / windows/encrypt-config.js.
function deriveKey() {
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

function encrypt(message) {
    const fernet = require2('fernet');
    const secret = new fernet.Secret(deriveKey());
    return (
        'enc:' +
        new fernet.Token({ secret, message, time: new Date(), ttl: 0 }).encode()
    );
}

let decrypt;
let warnings;
before(() => {
    ({ fn: decrypt, warnings } = extractDecryptConfigValue());
});

test('plain values pass through untouched', () => {
    assert.strictEqual(decrypt('plain-password'), 'plain-password');
    assert.strictEqual(decrypt(''), '');
    assert.strictEqual(decrypt(undefined), undefined);
    assert.strictEqual(warnings.length, 0);
});

test('a valid token decrypts to its plaintext', () => {
    const token = encrypt('secret-value');
    assert.strictEqual(decrypt(token), 'secret-value');
    assert.strictEqual(warnings.length, 0);
});

test('a doubled enc: prefix heals (early winapp bug compatibility)', () => {
    const token = encrypt('healed-value');
    assert.strictEqual(decrypt('enc:' + token), 'healed-value');
    assert.strictEqual(decrypt('enc:enc:' + token), 'healed-value');
});

test('a corrupted token returns the input and warns, never throws', () => {
    const token = encrypt('tamper-me');
    const tampered =
        token.slice(0, -4) + (token.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    const before = warnings.length;
    assert.strictEqual(
        decrypt(tampered),
        tampered,
        'corrupted tokens must pass through',
    );
    assert.strictEqual(
        decrypt('enc:not-even-base64!!'),
        'enc:not-even-base64!!',
    );
    assert.strictEqual(
        warnings.length,
        before + 2,
        'each failure must warn (never the value)',
    );
});

test('a foreign-machine token (wrong key) passes through, not garbage', () => {
    // Same shape as a config copied between machines: HMAC check fails and the
    // original value survives rather than a bogus plaintext.
    const fernet = require2('fernet');
    const foreign =
        'enc:' +
        new fernet.Token({
            secret: new fernet.Secret(
                'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
            ),
            message: 'from-another-machine',
            time: new Date(),
            ttl: 0,
        }).encode();
    const before = warnings.length;
    assert.strictEqual(decrypt(foreign), foreign);
    assert.ok(warnings.length > before, 'the failure must warn');
});
