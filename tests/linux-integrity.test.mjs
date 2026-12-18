import { test } from 'node:test';
import assert from 'node:assert';
import { execSync } from 'node:child_process';

// The Linux audit found a method defined without self/self-less decorator but
// called as self.method(...): py_compile passes, and the TypeError only fires
// when a user opens the window. This AST check catches that bug class across
// every linuxapp module before it ships.
//
// Skips when no Python is available (Windows runners may lack `python3`).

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

const CHECK = `
import ast, sys
bad = 0
for path in sys.argv[1:]:
    tree = ast.parse(open(path, encoding='utf-8').read())
    for node in ast.walk(tree):
        if isinstance(node, ast.ClassDef):
            defs = {n.name: n for n in node.body if isinstance(n, ast.FunctionDef)}
            for n in ast.walk(node):
                if (isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                        and isinstance(n.func.value, ast.Name) and n.func.value.id == 'self'):
                    fn = defs.get(n.func.attr)
                    if fn is None:
                        continue  # inherited (e.g. Gtk.Window) or dynamic
                    takes_self = fn.args.args and fn.args.args[0].arg == 'self'
                    is_static = any(isinstance(d, ast.Name) and d.id == 'staticmethod'
                                    for d in fn.decorator_list)
                    if not takes_self and not is_static:
                        print(f'BROKEN {path}: def {fn.name}(...) called as self.{fn.name} but takes no self')
                        bad += 1
sys.exit(1 if bad else 0)
`;

test(
    'every self.method() call binds to a method that takes self',
    { skip: !python },
    () => {
        const files = [
            'linuxapp/src/main.py',
            'linuxapp/src/tray.py',
            'linuxapp/src/node_manager.py',
            'linuxapp/src/config_parser.py',
            'linuxapp/src/preferences.py',
            'linuxapp/src/setup_wizard.py',
            'linuxapp/src/log_viewer.py',
            'linuxapp/src/about.py',
            'linuxapp/src/help_window.py',
            'linuxapp/src/notifications.py',
        ];
        try {
            // Script on stdin: a -c string gets mangled by shell quoting.
            execSync(`${python} - ${files.join(' ')}`, {
                input: CHECK,
                stdio: ['pipe', 'pipe', 'pipe'],
            });
        } catch (e) {
            const detail = `${e.stdout || ''}${e.stderr || ''}${e.message || ''}`;
            assert.fail(
                `self.* call/definition mismatch (would TypeError at runtime):\n${detail}`,
            );
        }
    },
);
