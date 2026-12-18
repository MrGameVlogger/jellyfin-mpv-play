"""Hermetic harness for linuxapp/src/node_manager.py's restart/kill mechanism.

Drives the REAL NodeProcessManager.start() twice around dummy child processes
(a small python script posing as shim.js - the manager runs [node, shim.js,
config] and node is stubbed to this interpreter) and reports what happened to
the old and replacement processes.

The defect under test (PR #492 / fix 39e3fde): _terminate_process scheduled its
2s SIGKILL fallback against self.process, which start() reassigns to the
REPLACEMENT shim - two seconds after a restart the fallback could kill the NEW
process. The fix captures proc = self.process and waits for the old process to
exit before spawning. Two scenarios cover the two halves:

  plain            SIGTERM-accepting dummy: the replacement exists well before
                   the 2s fallback fires, so a fallback that re-reads
                   self.process kills it (the reported defect).
  sigterm_ignoring SIGTERM-ignoring dummy (POSIX): only the SIGKILL fallback
                   can end the old process, so a start() that spawns before the
                   old exits shows as an overlap (the pre-fix behavior).

config_parser is stubbed (paths only); everything else is the real module.
Usage: python tests/support/restart_harness.py <path-to-node_manager.py>
Prints one JSON object on stdout. Kills every child it started on the way out.
"""

import importlib.util
import json
import os
import shutil
import sys
import tempfile
import time
import types


def load_manager(module_path, tmp):
    """Imports node_manager with a stubbed config_parser rooted at tmp."""
    stub = types.ModuleType("config_parser")
    stub.app_support_dir = lambda: tmp
    stub.config_path = lambda: os.path.join(tmp, "config.js")
    stub.default_ipc_socket_path = lambda: os.path.join(tmp, "ipc.sock")
    stub.extract_value = lambda text, key: ""
    stub.selected_config_file_name = lambda: "config.js"
    sys.modules["config_parser"] = stub

    spec = importlib.util.spec_from_file_location("node_manager_under_test", module_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def run_scenario(module_path, ignore_sigterm):
    tmp = tempfile.mkdtemp(prefix="restart-harness-")
    result = {"ignoreSigterm": ignore_sigterm}
    mgr = None
    first = None
    try:
        mod = load_manager(module_path, tmp)
        with open(os.path.join(tmp, "shim.js"), "w", encoding="utf-8") as f:
            f.write(
                "import signal, time\n"
                + (
                    "signal.signal(signal.SIGTERM, signal.SIG_IGN)\n"
                    if ignore_sigterm
                    else ""
                )
                + "time.sleep(30)\n"
            )
        with open(os.path.join(tmp, "config.js"), "w", encoding="utf-8") as f:
            f.write("// stub config\n")

        mgr = mod.NodeProcessManager()
        # Crash auto-restart is a separate mechanism; keep this run hermetic so
        # a terminated dummy cannot schedule another start() mid-assertion.
        mgr.max_restarts = 0
        mgr._find_node_path = lambda: sys.executable

        first = None
        mgr.start()
        first = mgr.process
        if first is None or first.poll() is not None:
            result["error"] = "first start() did not leave a live process"
            return result
        result["firstPid"] = first.pid

        t0 = time.time()
        mgr.start()  # restart: terminate the old shim, then spawn the replacement
        second = mgr.process
        result["restartReturnedAfterMs"] = round((time.time() - t0) * 1000)
        if second is None or second is first:
            result["error"] = "second start() did not spawn a replacement"
            return result
        result["replacementPid"] = second.pid

        # POSIX-only: with SIGTERM ignored, a start() that spawns the
        # replacement BEFORE the old process exits leaves the old one alive
        # here (Windows TerminateProcess cannot be ignored, so the overlap is
        # not observable there).
        if os.name == "posix":
            result["overlapChecked"] = True
            result["oldExitedBeforeSpawn"] = first.poll() is not None
        else:
            result["overlapChecked"] = False

        time.sleep(2.6)  # past the 2s SIGKILL fallback window
        result["replacementAlive"] = second.poll() is None
        result["oldExited"] = first.poll() is not None
        return result
    finally:
        for proc in (first, mgr.process if mgr else None):
            if proc is not None and proc.poll() is None:
                try:
                    proc.kill()
                except Exception:
                    pass
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    module_path = sys.argv[1]
    return {
        "platform": "win32" if os.name == "nt" else "posix",
        "plain": run_scenario(module_path, ignore_sigterm=False),
        "sigtermIgnoring": run_scenario(module_path, ignore_sigterm=True),
    }


if __name__ == "__main__":
    sys.stdout.write(json.dumps(main()))
