import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import { execSync } from 'child_process';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

test('shim.js has valid JavaScript syntax', () => {
    try {
        execSync('node --check shim.js', { encoding: 'utf8' });
    } catch (e) {
        assert.fail(`shim.js has syntax errors:\n${e.stderr}`);
    }
});

test('config.example.js is valid JavaScript', () => {
    const config = require('../config.example.js');
    assert(
        typeof config === 'object',
        'config.example.js should export an object',
    );
    assert(config !== null, 'config.example.js should not export null');
});

test('config.example.js has required options', () => {
    const config = require('../config.example.js');

    const requiredKeys = [
        'serverUrl',
        'username',
        'password',
        'mpvPath',
        'deviceName',
        'deviceId',
    ];

    for (const key of requiredKeys) {
        assert(key in config, `Missing required config key: "${key}"`);
    }
});

test('CONFIG object in shim.js has all expected properties', () => {
    const shim = fs.readFileSync('shim.js', 'utf8');

    const expectedConfig = [
        'serverUrl',
        'username',
        'password',
        'apiKey',
        'mpvPath',
        'deviceName',
        'deviceId',
        'clientVersion',
        'ipcSocketPath',
        'mpvLoadDelayMs',
        'fullscreen',
        'autoClose',
        'mpvFlags',
        'headless',
        'autoSkipIntros',
        'disableSkipIntro',
        'verbose',
        'wsPresenceSocket',
    ];

    for (const key of expectedConfig) {
        assert(
            shim.includes(`${key}:`) || shim.includes(`${key} :`),
            `Missing CONFIG property: "${key}"`,
        );
    }
});

test('config.example.js documents all CONFIG options', () => {
    const configExample = fs.readFileSync('config.example.js', 'utf8');

    const documentedOptions = [
        'serverUrl',
        'username',
        'password',
        'apiKey',
        'mpvPath',
        'deviceName',
        'deviceId',
        'ipcSocketPath',
        'fullscreen',
        'autoClose',
        'mpvFlags',
        'headless',
        'autoSkipIntros',
        'disableSkipIntro',
        'verbose',
        'wsPresenceSocket',
    ];

    for (const option of documentedOptions) {
        assert(
            configExample.includes(option),
            `Config option not documented in config.example.js: "${option}"`,
        );
    }
});

test('macOS Preferences panel supports apiKey', () => {
    const prefs = fs.readFileSync(
        'macapp/Sources/PreferencesWindowController.swift',
        'utf8',
    );

    // The Settings panel is the macOS config editor — an option that exists only
    // in config.example.js is invisible to Mac users. apiKey must be a managed
    // key (load + save) so it round-trips through the UI.
    assert(
        prefs.includes('private var apiKeyField'),
        'Preferences must declare an apiKey field',
    );
    assert(
        /"apiKey"/.test(prefs),
        'Preferences must manage the "apiKey" config key',
    );
    assert(
        prefs.includes('key: "apiKey"'),
        'Preferences must read apiKey from the config on load',
    );
});

test('Windows Settings window manages every documented config key', () => {
    const settings = fs.readFileSync(
        'winapp/Windows/SettingsWindow.xaml.cs',
        'utf8',
    );

    // Same rule as the macOS panel: a key missing from the Settings window is
    // invisible to Windows users. Includes wsPresenceSocket, which neither of
    // the other apps exposes yet.
    const managedKeys = [
        'serverUrl',
        'username',
        'password',
        'apiKey',
        'mpvPath',
        'deviceName',
        'deviceId',
        'ipcSocketPath',
        'mpvFlags',
        'fullscreen',
        'autoClose',
        'headless',
        'autoSkipIntros',
        'disableSkipIntro',
        'verbose',
        'wsPresenceSocket',
    ];

    for (const key of managedKeys) {
        assert(
            settings.includes(`"${key}"`),
            `Windows Settings must manage the "${key}" config key`,
        );
    }
});

test('every platform settings window manages every documented config key', () => {
    const panels = {
        'macapp/Sources/PreferencesWindowController.swift': fs.readFileSync(
            'macapp/Sources/PreferencesWindowController.swift',
            'utf8',
        ),
        'linuxapp/src/preferences.py': fs.readFileSync(
            'linuxapp/src/preferences.py',
            'utf8',
        ),
        'winapp/Windows/SettingsWindow.xaml.cs': fs.readFileSync(
            'winapp/Windows/SettingsWindow.xaml.cs',
            'utf8',
        ),
    };

    const managedKeys = [
        'serverUrl',
        'username',
        'password',
        'apiKey',
        'mpvPath',
        'deviceName',
        'deviceId',
        'ipcSocketPath',
        'mpvFlags',
        'fullscreen',
        'autoClose',
        'headless',
        'autoSkipIntros',
        'disableSkipIntro',
        'verbose',
        'wsPresenceSocket',
    ];

    for (const [file, text] of Object.entries(panels)) {
        for (const key of managedKeys) {
            assert(
                text.includes(`"${key}"`) || text.includes(`'${key}'`),
                `${file} must manage the "${key}" config key`,
            );
        }
    }
});

test('default IPC socket is derived per-config in every implementation', () => {
    // Two configs must never share a socket: the shim's startup reaper quits
    // whatever mpv is on it (the audit found a fixed default that let one
    // config's boot kill another's live player). The shim and all three platform
    // apps compute the default independently, so pin the derivation everywhere.
    const impls = {
        'shim.js': fs.readFileSync('shim.js', 'utf8'),
        'macapp/Sources/ConfigParser.swift': fs.readFileSync(
            'macapp/Sources/ConfigParser.swift',
            'utf8',
        ),
        'linuxapp/src/config_parser.py': fs.readFileSync(
            'linuxapp/src/config_parser.py',
            'utf8',
        ),
        'winapp/Core/NodeProcessManager.cs': fs.readFileSync(
            'winapp/Core/NodeProcessManager.cs',
            'utf8',
        ),
    };
    for (const [file, text] of Object.entries(impls)) {
        assert(
            text.includes('mpv-ipc-'),
            `${file} must derive the default IPC socket per config (mpv-ipc-<base>)`,
        );
    }
});

test('the setup gate accepts passwordless configs in every implementation', () => {
    // The v1.19.1 round's defect: the gate required a non-empty password, so
    // a passwordless config - the wizard's own `password: ''` output - reopened
    // the setup wizard on every launch on all three apps. The gate needs
    // serverUrl and username; the password clause is gone for good.
    // Positive shapes: a re-added clause changes the shape and fails these.
    const view = (file) =>
        fs
            .readFileSync(file, 'utf8')
            .replace(/\/\/.*$/gm, '')
            .replace(/#.*$/gm, '')
            .replace(/\s+/g, '');
    assert(
        view('winapp/App.xaml.cs').includes(
            'returnstring.IsNullOrWhiteSpace(ConfigParser.ExtractValue(text,"serverUrl"))||string.IsNullOrWhiteSpace(ConfigParser.ExtractValue(text,"username"));',
        ),
        'winapp/App.xaml.cs: NeedsSetup must require serverUrl and username only (passwordless configs must not reopen the wizard)',
    );
    assert(
        view('macapp/Sources/AppDelegate.swift').includes(
            'return!hasServer||!hasUser',
        ),
        'macapp/Sources/AppDelegate.swift: needsSetup must require serverUrl and username only',
    );
    // The positive shape has no statement terminator on the Swift side, so a
    // re-added clause (|| !hasPass) keeps it satisfied. The extension negative
    // closes that hole for any variable name.
    assert(
        !/return!hasServer\|\|!hasUser\|\|/.test(
            view('macapp/Sources/AppDelegate.swift'),
        ),
        'macapp/Sources/AppDelegate.swift: the setup gate must not extend its return with another clause (a password clause re-add fails here)',
    );
    assert(
        view('linuxapp/src/main.py').includes(
            'returnnot(extract_value(text,"serverUrl")andextract_value(text,"username"))',
        ),
        'linuxapp/src/main.py: _needs_setup must require serverUrl and username only',
    );
});

test('settings windows implement the secret round-trip rule', () => {
    // The Windows test campaign found macOS re-encrypting stored enc: tokens on
    // save (double prefix, unparseable, 401 loop). The rule: decrypt on load,
    // re-emit the stored token when the field is untouched or empty, encrypt
    // fresh only when the value changed. Every platform settings window must
    // follow it.
    const mac = fs.readFileSync(
        'macapp/Sources/PreferencesWindowController.swift',
        'utf8',
    );
    assert(
        mac.includes('decryptValue'),
        'macOS settings must decrypt enc: values on load',
    );
    assert(
        mac.includes('storedPassword'),
        'macOS settings must keep the stored secret for re-emission',
    );
    // Shape pins on a comment-stripped, whitespace-stripped view: the rule is
    // the BRANCH that keeps the stored token on an empty or unchanged field.
    // Identifier pins alone pass with the branch inverted (mutation-proven).
    const shape = (s) =>
        s
            .replace(/\/\*[\s\S]*?\*\//g, ' ')
            .replace(/\/\/[^\n]*/g, ' ')
            .replace(/#[^\n]*/g, ' ')
            .replace(/\s+/g, '');
    assert(
        shape(mac).includes(
            'iffieldValue.isEmpty||(fieldValue==loadedPlain&&!stored.isEmpty){returnnil}',
        ),
        'macOS secretLine must return nil (keep the stored line) on empty or unchanged field',
    );

    const linux = fs.readFileSync('linuxapp/src/preferences.py', 'utf8');
    assert(
        linux.includes('decrypt_value'),
        'Linux settings must decrypt enc: values on load',
    );
    assert(
        linux.includes('_stored_password'),
        'Linux settings must keep the stored secret for re-emission',
    );
    assert(
        shape(linux).includes(
            'elifself._stored_password:managed.discard("password")',
        ),
        'Linux settings must exclude the password line (keep the stored one) when unchanged',
    );
    assert(
        shape(linux).includes(`password:''`),
        'Linux settings must write an explicit empty password when there is nothing stored (passwordless account)',
    );

    const win = fs.readFileSync(
        'winapp/Windows/SettingsWindow.xaml.cs',
        'utf8',
    );
    assert(
        win.includes('NormalizeToken') || win.includes('_passwordStored'),
        'Windows settings must keep the stored secret for re-emission',
    );
    assert(
        /if\(fieldValue\.Length==0\)\{returnstored\.Length>0\?[^?}]{0,160}Fernet\.NormalizeToken\(stored\)/.test(
            shape(win),
        ),
        'Windows SecretValue must re-emit the stored token (not erase or re-encrypt it) on an empty field',
    );
});
