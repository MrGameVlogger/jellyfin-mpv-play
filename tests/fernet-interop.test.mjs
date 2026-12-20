import { test, before } from 'node:test';
import assert from 'node:assert';
import { execFileSync, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'module';

// Fernet interop: config secrets written by the Windows app must decrypt with
// the same derivation shim.js uses (windows/encrypt-config.js, macapp, and
// linuxapp share it). The C# side is exercised through the InteropCheck tool,
// which compiles the exact Fernet.cs the app ships.
//
// Skipped when the .NET SDK is absent so `npm test` stays green everywhere;
// CI's windows job runs it unskipped.

const require = createRequire(import.meta.url);

let hasDotnet = true;
try {
    const version = execSync('dotnet --version', { encoding: 'utf8' }).trim();
    // The tool targets net10.0; an older SDK cannot build it and an older
    // runtime cannot run it (RollForward only goes up).
    if (Number(version.split('.')[0]) < 10) hasDotnet = false;
} catch {
    hasDotnet = false;
}

const toolDll = path.join(
    'winapp',
    'InteropCheck',
    'bin',
    'Release',
    'net10.0',
    'InteropCheck.dll',
);

before(() => {
    if (!hasDotnet) return;
    // Inherited output: a build failure must show WHY, not just 'Command
    // failed' (a swallowed MSBuild error cost real diagnosis time once).
    execSync(
        'dotnet build winapp/InteropCheck/InteropCheck.csproj -c Release --nologo -v q',
        { stdio: 'inherit' },
    );
});

function csharp(mode, value) {
    return execFileSync('dotnet', [toolDll, mode, value], { encoding: 'utf8' });
}

// Same key derivation as windows/encrypt-config.js and shim.js.
function deriveKeyFor(host) {
    const material = `${host}:${os.userInfo().username}:jf-mpv-play`;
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

// The hostname forms a token may carry (macOS flaps between the short name
// and its .local mDNS form - the #541 rule, which this file must follow too:
// its helpers are the contract's Node side).
function hostForms() {
    const host = require('os').hostname();
    const short = host.replace(/\.local$/, '');
    return [...new Set([host, short, `${short}.local`])];
}

function deriveKey() {
    // The writer rule: the canonical SHORT hostname, so tokens written here
    // match what the app writers produce under either flap state.
    return deriveKeyFor(hostForms().find((h) => !h.endsWith('.local')));
}

function nodeEncrypt(message) {
    const fernet = require('fernet');
    const secret = new fernet.Secret(deriveKey());
    const token = new fernet.Token({
        secret,
        message,
        time: new Date(),
        ttl: 0,
    });
    return 'enc:' + token.encode();
}

function nodeDecrypt(token) {
    const fernet = require('fernet');
    const body = token.replace(/^enc:/, '');
    // The shim rule: every hostname form is a valid key and the token's HMAC
    // selects the right one.
    for (const host of hostForms()) {
        try {
            return new fernet.Token({
                secret: new fernet.Secret(deriveKeyFor(host)),
                token: body,
                ttl: 0,
            }).decode();
        } catch {
            // wrong form - try the next
        }
    }
    throw new Error('no hostname form decrypted the token');
}

test(
    'C# encrypts values the shim (fernet npm) can decrypt',
    { skip: !hasDotnet },
    () => {
        const plaintext = 's3cret-value-ünïcode';
        const token = csharp('encrypt', plaintext);
        assert.ok(
            token.startsWith('enc:'),
            `expected enc: token, got: ${token.slice(0, 20)}`,
        );
        assert.strictEqual(nodeDecrypt(token), plaintext);
    },
);

test(
    'C# decrypts values written by the shim side',
    { skip: !hasDotnet },
    () => {
        const plaintext = 'another-secret-2026';
        const token = nodeEncrypt(plaintext);
        assert.strictEqual(csharp('decrypt', token), plaintext);
    },
);

test(
    'C# rejects tampered tokens instead of returning garbage',
    { skip: !hasDotnet },
    () => {
        const token = nodeEncrypt('will-be-tampered');
        const tampered =
            token.slice(0, -4) + (token.endsWith('AAAA') ? 'BBBB' : 'AAAA');
        let failed = false;
        try {
            csharp('decrypt', tampered);
        } catch {
            failed = true;
        }
        assert.ok(failed, 'tampered token must not decrypt');
    },
);

test(
    'a token written under the other hostname form decrypts everywhere (macOS .local flap)',
    { skip: !hasDotnet },
    () => {
        // macOS flaps between the short hostname and its .local mDNS form; a
        // token written under one form must open under the other on BOTH
        // implementations (found by the v1.19.2 release smoke).
        const fs = require('fs');
        const fernet = require('fernet');
        const host = os.hostname();
        const short = host.replace(/\.local$/, '');
        const other = host === short ? `${short}.local` : short;
        const secret = new fernet.Secret(deriveKeyFor(other));
        const token =
            'enc:' +
            new fernet.Token({
                secret,
                message: 'flap-proof',
                time: new Date(),
                ttl: 0,
            }).encode();
        assert.strictEqual(
            csharp('decrypt', token),
            'flap-proof',
            'C# must accept a token written under the other hostname form',
        );
        const shimSrc = fs.readFileSync('shim.js', 'utf8');
        const start = shimSrc.indexOf('function decryptConfigValue(value)');
        let depth = 0;
        let i = shimSrc.indexOf('{', start);
        for (; i < shimSrc.length; i++) {
            if (shimSrc[i] === '{') depth++;
            if (shimSrc[i] === '}') {
                depth--;
                if (depth === 0) break;
            }
        }
        const dec = new Function(
            'require',
            'crypto',
            'log',
            shimSrc.slice(start, i + 1) + '\nreturn decryptConfigValue;',
        )(require, crypto, () => {});
        assert.strictEqual(
            dec(token),
            'flap-proof',
            'the shim must accept a token written under the other hostname form',
        );
    },
);
