import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';

test('log line contracts exist in shim.js', () => {
    const shim = fs.readFileSync('shim.js', 'utf8');

    const contracts = [
        'WebSocket connection established',
        'Episode detected:',
        'Starting episode:',
        'Starting next episode:',
        'Starting previous episode:',
        'File loaded by MPV',
        'Playback paused',
        'Playback resumed',
        'No more episodes',
        'Closing application',
        'MPV closed',
    ];

    for (const pattern of contracts) {
        assert(
            shim.includes(pattern),
            `Missing contract pattern: "${pattern}"`,
        );
    }
});

test('error patterns trigger macOS error notifications', () => {
    const shim = fs.readFileSync('shim.js', 'utf8');

    const errorPatterns = ['ERROR', '❌'];

    for (const pattern of errorPatterns) {
        assert(shim.includes(pattern), `Missing error pattern: "${pattern}"`);
    }
});

test('log function exists and has correct signature', () => {
    const shim = fs.readFileSync('shim.js', 'utf8');

    assert(
        shim.includes('function log(level, component, ...args)'),
        'log() function not found',
    );
    assert(
        shim.includes("if (level === 'debug' && !CONFIG.verbose) return"),
        'debug filtering not found',
    );
});

test('log() message literals never embed a contract by accident', () => {
    const shim = fs.readFileSync('shim.js', 'utf8');

    // The old version of this test compared two hardcoded lists to each other
    // and could never fail. This pins how many log() message literals embed
    // each frozen contract string (captured from the code as of v1.19.x): a
    // new log line that accidentally contains a contract substring raises the
    // count and fails here, which is what the contract needs (the parsers
    // match with contains() and would double-fire).
    const flat = shim
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/[^\n]*/g, ' ')
        .replace(/\s+/g, ' ');
    const messages = new Set();
    for (const call of flat.matchAll(/log\((?:[^()]|\([^()]*\))*\)/g)) {
        for (const q of call[0].matchAll(/'([^']*)'|`([^`]*)`/g)) {
            messages.add((q[1] ?? q[2]).replace(/\\n/g, ' '));
        }
    }

    const expectedSites = {
        'WebSocket connection established': 1,
        'Episode detected:': 1,
        'Starting episode:': 1,
        'Starting next episode:': 3,
        'Starting previous episode:': 2,
        'File loaded by MPV': 1,
        'Playback paused': 1,
        'Playback resumed': 1,
        'No more episodes': 1,
        'Closing application': 1,
        'MPV closed': 3,
        'Process terminated': 0,
    };
    for (const [contract, count] of Object.entries(expectedSites)) {
        const hits = [...messages].filter((m) => m.includes(contract));
        assert.strictEqual(
            hits.length,
            count,
            `contract "${contract}" is embedded in ${hits.length} log message literal(s), expected ${count}. ` +
                `A new log line must not embed a contract substring (the parsers use contains()): ${JSON.stringify(hits)}`,
        );
    }
});
test('all platform apps parse the log line contracts', () => {
    // The strings are frozen: macapp, linuxapp, and winapp each parse the same
    // stdout contract from the shim. If shim.js emits a new state line, all three
    // parsers and this test must be updated together.
    const parsers = [
        'macapp/Sources/NodeProcessManager.swift',
        'linuxapp/src/node_manager.py',
        'winapp/Core/NodeProcessManager.cs',
    ];

    const contracts = [
        'WebSocket connection established',
        'Episode detected:',
        'Starting episode:',
        'Starting next episode:',
        'Starting previous episode:',
        'File loaded by MPV',
        'Playback paused',
        'Playback resumed',
        'No more episodes',
        'Closing application',
        'MPV closed',
        'Process terminated',
        'STDERR: ',
    ];

    for (const parser of parsers) {
        const source = fs.readFileSync(parser, 'utf8');
        for (const pattern of contracts) {
            assert(
                source.includes(pattern),
                `${parser} is missing contract pattern: "${pattern}"`,
            );
        }
    }
});
