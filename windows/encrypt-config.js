#!/usr/bin/env node
// Encrypt password and apiKey in config.js so they are not stored in
// clear text. Run: node encrypt-config.js
//
// Values that are already encrypted (start with "enc:") are skipped.
// The shim decrypts them automatically at startup.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CONFIG_FILE = process.argv[2] || 'config.js';

if (!fs.existsSync(CONFIG_FILE)) {
    console.error(
        `Error: ${CONFIG_FILE} not found. Create one from config.example.js first.`,
    );
    process.exit(1);
}

// Derive the Fernet key from machine identity (matches shim.js and config_parser.py).
// The hostname is canonicalized to the short form: macOS flaps between it and
// its .local mDNS form, which silently changes the key (found by the v1.19.2
// release smoke). Every form is a valid decrypt key; the short form is what new
// secrets use.
function hostForms() {
    const os = require('os');
    const host = os.hostname();
    const short = host.replace(/\.local$/, '');
    return [...new Set([host, short, `${short}.local`])];
}

function deriveFernetKey(host) {
    const os = require('os');
    const material = `${host}:${os.userInfo().username}:jf-mpv-play`;
    const salt = 'jf-mpv-play-config-key-v1';
    const rawKey = crypto.pbkdf2Sync(material, salt, 390000, 32, 'sha256');
    const b64 = rawKey.toString('base64url');
    return b64 + '='.repeat((4 - (b64.length % 4)) % 4);
}

// Encrypt a value using Fernet (AES-128-CBC + HMAC-SHA256)
function encryptValue(plaintext) {
    if (!plaintext || plaintext.startsWith('enc:')) return plaintext;
    const fernet = require('fernet');
    const secret = new fernet.Secret(
        deriveFernetKey(hostForms().find((h) => !h.endsWith('.local'))),
    );
    const token = new fernet.Token({
        secret,
        message: plaintext,
        time: new Date(),
        ttl: 0,
    });
    return 'enc:' + token.encode();
}

const content = fs.readFileSync(CONFIG_FILE, 'utf8');
let changed = false;

// Unescape a single-quoted JS string body (mirrors the shim's config parsing).
function unescapeJs(s) {
    return s
        .replace(/\\x00/g, '\x00')
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replace(/\\'/g, "'")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\')
        .replace(/\x00/g, '\\x00');
}

// Encrypt password/apiKey fields. Comment lines keep their example values
// (encrypting the commented template would poison it for later use), and both
// quote styles are handled.
function encryptFieldLine(line, key) {
    const re = new RegExp(
        `(\\b${key}:\\s*)('((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)")`,
    );
    return line.replace(re, (match, prefix, _quoted, sq, dq) => {
        const raw = sq !== undefined ? sq : dq;
        const value = unescapeJs(raw);
        if (!value || value.startsWith('enc:')) return match;
        changed = true;
        return prefix + "'" + encryptValue(value) + "'";
    });
}

const updated = content
    .split('\n')
    .map((line) => {
        if (/^\s*\/\//.test(line)) return line;
        return encryptFieldLine(encryptFieldLine(line, 'password'), 'apiKey');
    })
    .join('\n');

if (changed) {
    fs.writeFileSync(CONFIG_FILE, updated, { mode: 0o600 });
    // writeFileSync's mode only applies at creation; chmod for existing files.
    fs.chmodSync(CONFIG_FILE, 0o600);
    console.log(`Encrypted password and apiKey in ${CONFIG_FILE}`);
} else {
    console.log(
        'Nothing to encrypt — password/apiKey are already encrypted or empty.',
    );
}
