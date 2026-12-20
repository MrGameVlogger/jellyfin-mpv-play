using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace JellyfinMpvPlay.Core;

public enum ConnectionStatus
{
    Disconnected,
    Connected,
    Playing,
}

/// <summary>
/// Owns the shim.js child process: spawn, the frozen log-line contract shared
/// with macapp/Sources/NodeProcessManager.swift and linuxapp/src/node_manager.py,
/// crash auto-restart, per-run log files, and direct mpv control over the named
/// pipe. All events fire on the WPF dispatcher thread.
/// </summary>
public sealed class NodeProcessManager : IDisposable
{
    private const int MaxRestarts = 5;
    private const int ProbeDeadlineMs = 1500;
    private const string StderrPrefix = "STDERR: ";

    private readonly SynchronizationContext _sync;
    private Process? _process;
    private StreamWriter? _logFile;
    private Timer? _restartTimer;
    private Timer? _stopGateTimer;
    private bool _exitHandled;
    private Action? _stopCompletion;
    private string _pipeName = "mpv-ipc";
    private long _lastErrorNotificationAt;
    private int _restartBudgetUsed;

    public ConnectionStatus Status { get; private set; } = ConnectionStatus.Disconnected;
    public string? NowPlaying { get; private set; }
    public bool IsPlaying { get; private set; }
    public bool IsPaused { get; private set; }
    public bool IsStoppingPlayback { get; private set; }
    public bool IsShuttingDown { get; private set; }
    public string? LatestLogPath { get; private set; }

    public event Action<ConnectionStatus>? StatusChanged;
    public event Action<string?>? NowPlayingChanged;
    public event Action<bool>? PauseStateChanged;
    public event Action<string>? LineLogged;
    public event Action<string, string>? NotificationRequested;
    public event Action<string>? CrashDetected;

    public NodeProcessManager()
    {
        _sync = SynchronizationContext.Current ?? new SynchronizationContext();
    }

    // ---- lifecycle ----

    public void Start()
    {
        if (_process is { HasExited: false })
        {
            return;
        }
        _process?.Dispose();
        _process = null;

        _restartTimer?.Dispose();
        _restartTimer = null;
        IsShuttingDown = false;
        _exitHandled = false;

        SetupAppDataDir();

        string? nodePath = FindNodePath();
        if (nodePath == null)
        {
            Log("ERROR: node not found in bundle or system");
            return;
        }

        string configPath = ConfigParser.ConfigPath;
        _pipeName = PipeNameFromConfig(configPath);

        string stamp = DateTime.UtcNow.ToString("yyyy-MM-dd_HHmmss", System.Globalization.CultureInfo.InvariantCulture) + "Z";
        string logPath = Path.Combine(ConfigParser.AppDataDir, "data", $"jellyfin-mpv-play-{stamp}.log");
        try
        {
            _logFile?.Dispose();
            _logFile = new StreamWriter(new FileStream(logPath, FileMode.Append, FileAccess.Write, FileShare.Read))
            {
                AutoFlush = true,
            };
            LatestLogPath = logPath;
        }
        catch (Exception ex)
        {
            Log($"WARN: log file write failed: {ex.Message}");
        }

        var psi = new ProcessStartInfo
        {
            FileName = nodePath,
            WorkingDirectory = ConfigParser.AppDataDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };
        psi.ArgumentList.Add(Path.Combine(ConfigParser.AppDataDir, "shim.js"));
        psi.ArgumentList.Add(configPath);
        psi.Environment["NODE_PATH"] = Path.Combine(ConfigParser.BundleDir, "node_modules");

        _process = new Process { StartInfo = psi, EnableRaisingEvents = true };
        _process.OutputDataReceived += (_, e) => { if (e.Data != null) Post(() => ParseLine(e.Data)); };
        _process.ErrorDataReceived += (_, e) => { if (e.Data != null) Post(() => ParseLine(StderrPrefix + e.Data)); };
        _process.Exited += (sender, _) => Post(() => HandleExit(sender as Process));

        try
        {
            _process.Start();
            _process.BeginOutputReadLine();
            _process.BeginErrorReadLine();
            Log($"Started node shim.js (PID: {_process.Id})");
        }
        catch (Exception ex)
        {
            Log($"ERROR: failed to start node: {ex.Message}");
            _process.Dispose();
            _process = null;
        }
    }

    /// <summary>
    /// Stops the shim gracefully. Tries Ctrl+C on the child's hidden console
    /// first (the quit channel over the mpv pipe: the shim reports stop + saves
    /// positions + closes mpv itself), then Ctrl+C, then hard-kills. Windows
    /// signals are TerminateProcess (#532 - probed), so the quit channel is the
    /// primary; the log names whichever path actually stopped the shim.
    /// </summary>
    public void Stop(Action? completion = null)
    {
        if (_exitHandled)
        {
            // Already shut down; a late caller still gets its callback.
            completion?.Invoke();
            return;
        }
        if (completion != null)
        {
            _stopCompletion += completion;
        }

        if (IsShuttingDown)
        {
            return;
        }
        IsShuttingDown = true;
        _restartTimer?.Dispose();
        _restartTimer = null;

        // The graceful stop goes through the shim-owned channel FIRST (#532):
        // it exists even when nothing is playing. The mpv script-message is the
        // second graceful attempt (channel-less builds / playing case), and the
        // mpv quit safety-net must come after both - sending it first tears
        // down the pipe the messages travel on.
        var quitChannel = Task.WhenAll(
            SendQuitChannel(),
            SendMpvCommand("{\"command\": [\"script-message\", \"jellyfin-quit\"]}"));

        Process? process = _process;
        if (process == null)
        {
            Post(() => HandleExit(process));
            return;
        }

        try
        {
            if (process.HasExited)
            {
                Post(() => HandleExit(process));
                return;
            }
        }
        catch
        {
            Post(() => HandleExit(process));
            return;
        }

        try
        {
            quitChannel.Wait(1000);
        }
        catch
        {
            // Best-effort; the steps below are the backstop.
        }

        // Three named stop paths (#532): the log line tells which one worked,
        // so a dead primary can never re-darken behind a working fallback.
        bool exited = false;
        try
        {
            exited = process.WaitForExit(3000);
        }
        catch
        {
            exited = true;
        }
        string stopPath = exited ? "quit-channel" : "";
        if (!exited)
        {
            TrySendCtrlC(process);
            try
            {
                exited = process.WaitForExit(2000);
            }
            catch
            {
                exited = true;
            }
            if (exited) stopPath = "ctrl-c";
        }

        // End playback over the mpv control pipe as a safety net: the shim's
        // cleanup can be cut short on a hard kill and its process tree may not
        // cover the spawned player (the T19 orphaned-mpv defense).
        var mpvQuit = SendMpvCommand("{\"command\": [\"quit\"]}");
        Task.Run(() =>
        {
            if (!exited)
            {
                stopPath = "kill-fallback";
            }
            Log($"shim stopped via {stopPath}");
            try
            {
                mpvQuit.Wait(1000);
            }
            catch
            {
                // The quit is best-effort; the tree-kill sweep is the backstop.
            }
            try
            {
                if (!process.HasExited) process.WaitForExit(1000);
            }
            catch
            {
                // Already gone.
            }
            bool exitedNow;
            try
            {
                exitedNow = process.HasExited;
            }
            catch
            {
                exitedNow = true;
            }
            if (!exitedNow)
            {
                try
                {
                    process.Kill(entireProcessTree: true);
                }
                catch
                {
                    // Already gone.
                }
            }
            // The Exited event normally handles cleanup; this covers races.
            Post(() => HandleExit(process));
        });
    }

    private void HandleExit(Process? proc)
    {
        // proc != _process means this is a late event from a previous run:
        // Start() replaces _process, and a settings-save restart used to trip
        // that race and log a false "exited unexpectedly" (code -1, from
        // reading ExitCode of the new live process), spending a restart
        // attempt on nothing.
        if (_exitHandled || proc != _process)
        {
            return;
        }
        _exitHandled = true;

        int code;
        try
        {
            code = proc?.ExitCode ?? -1;
        }
        catch
        {
            code = -1;
        }

        IsPlaying = false;
        IsPaused = false;
        NowPlaying = null;
        NowPlayingChanged?.Invoke(null);
        PauseStateChanged?.Invoke(false);
        SetStatus(ConnectionStatus.Disconnected);

        if (IsShuttingDown)
        {
            Log($"Process terminated (exit code: {code})");
            FinishShutdown();
        }
        else if (_restartBudgetUsed < MaxRestarts)
        {
            _restartBudgetUsed++;
            int delay = Math.Min(1 << _restartBudgetUsed, 30);
            Log($"Process exited unexpectedly (code: {code}). Restarting in {delay}s... (attempt {_restartBudgetUsed}/{MaxRestarts})");
            _restartTimer = new Timer(_ => Post(() =>
            {
                if (!IsShuttingDown)
                {
                    Start();
                }
            }), null, delay * 1000, Timeout.Infinite);
        }
        else
        {
            Log($"Process terminated (exit code: {code})");
            Log("Max restart attempts reached. Click Restart to try again.");
            CrashDetected?.Invoke(
                $"The shim process exited unexpectedly (code: {code}). Click Restart to try again. " +
                $"Please report it with the log file below. Click OK to open it, or Cancel to dismiss.\n{LatestLogPath}");
        }
    }

    private void FinishShutdown()
    {
        try
        {
            _process?.Dispose();
        }
        catch
        {
            // Ignore.
        }
        _process = null;
        try
        {
            _logFile?.Dispose();
        }
        catch
        {
            // Ignore.
        }
        _logFile = null;
        IsStoppingPlayback = false;
        _restartBudgetUsed = 0;
        Action? completion = _stopCompletion;
        _stopCompletion = null;
        completion?.Invoke();
    }

    public void Dispose()
    {
        _restartTimer?.Dispose();
        _stopGateTimer?.Dispose();

        // Sweep the shim if it is still alive: the quit safety net can exit
        // the app while the graceful stop is still in flight, which orphaned
        // the shim on Windows (T19). Tree-kill so its children go too.
        try
        {
            if (_process is { HasExited: false })
            {
                _process.Kill(entireProcessTree: true);
            }
        }
        catch
        {
            // Already gone.
        }

        _logFile?.Dispose();
        _process?.Dispose();
    }

    // ---- mpv control (direct over the named pipe, bypassing the shim) ----

    public void TogglePause()
    {
        if (IsStoppingPlayback)
        {
            return;
        }
        _ = SendMpvCommand("{\"command\": [\"cycle\", \"pause\"]}");
    }

    public void StopPlayback()
    {
        IsStoppingPlayback = true;
        IsPlaying = false;
        IsPaused = false;
        NowPlaying = null;
        NowPlayingChanged?.Invoke(null);
        PauseStateChanged?.Invoke(false);
        _ = SendMpvCommand("{\"command\": [\"quit\"]}");
        _stopGateTimer?.Dispose();
        _stopGateTimer = new Timer(_ => Post(() => IsStoppingPlayback = false), null, 15_000, Timeout.Infinite);
    }

    /// <summary>The shim-owned quit channel (#532): reaches shutdown() with or
    /// without mpv running - idle quit is the common quit and the mpv IPC route
    /// only exists while playing. Named pipe mirrors the per-config mpv pipe:
    /// mpv-quit-<config>. Fire-and-forget like SendMpvCommand.</summary>
    public Task SendQuitChannel()
    {
        string ctlName = "mpv-quit-"
            + Path.GetFileNameWithoutExtension(ConfigParser.SelectedConfigFileName);
        return Task.Run(() =>
        {
            try
            {
                using var client = new System.IO.Pipes.NamedPipeClientStream(
                    ".", ctlName, System.IO.Pipes.PipeDirection.Out);
                client.Connect(2000);
                byte[] bytes = Encoding.UTF8.GetBytes("quit\n");
                client.Write(bytes, 0, bytes.Length);
            }
            catch
            {
                // No channel (older shim); the chain's later steps cover it.
            }
        });
    }

    /// <summary>Fire-and-forget mpv command; the returned task lets callers
    /// that depend on ordering (Stop) wait for the write to complete.</summary>
    public Task SendMpvCommand(string command)
    {
        string pipeName = _pipeName;
        return Task.Run(() =>
        {
            try
            {
                if (!PipeExists(pipeName))
                {
                    // The quit channel's mpv-quit safety net probes the pipe; when nothing is
    // playing there is no mpv and no pipe, which is the expected idle case
    // (#547 log audit) - report it as info, not as a warning.
    Post(() => Log($@"info: MPV IPC socket not found at \\.\pipe\{pipeName} (no mpv running - idle)"));
                    return;
                }
                using var client = new System.IO.Pipes.NamedPipeClientStream(".", pipeName, System.IO.Pipes.PipeDirection.Out);
                client.Connect(2000);
                byte[] bytes = Encoding.UTF8.GetBytes(command + "\n");
                client.Write(bytes, 0, bytes.Length);
            }
            catch (Exception ex)
            {
                Post(() => Log($"WARN: Failed to send MPV IPC command: {ex.Message}"));
            }
        });
    }

    private static bool PipeExists(string pipeName)
    {
        try
        {
            return Directory.GetFiles(@"\\.\pipe\").Any(f =>
                Path.GetFileName(f).Equals(pipeName, StringComparison.OrdinalIgnoreCase));
        }
        catch
        {
            return true; // Enumeration refused; let the connect attempt decide.
        }
    }

    // ---- stdout parsing (the frozen log-line contract) ----

    private void ParseLine(string line)
    {
        if (line.StartsWith("AV:", StringComparison.Ordinal))
        {
            return; // mpv status spam
        }

        LogRaw(line);

        // Error notification rule (before the state chain).
        string lower = line.ToLowerInvariant();
        if (lower.Contains("error") || lower.Contains("fatal") || line.Contains("❌") || line.Contains("⚠️"))
        {
            long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (now - _lastErrorNotificationAt > 30_000)
            {
                _lastErrorNotificationAt = now;
                string message = line.Length > 200 ? line[..200] + "…" : line;
                NotificationRequested?.Invoke("Error", message);
            }
        }

        // State chain. First match wins; skipped while stopping playback,
        // except the two reset rows at the end.
        if (line.Contains("WebSocket connection established"))
        {
            if (IsStoppingPlayback) return;
            _restartBudgetUsed = 0;
            SetStatus(ConnectionStatus.Connected);
            NotificationRequested?.Invoke("Connected", "Connected to Jellyfin server");
        }
        else if (line.Contains("Episode detected"))
        {
            if (IsStoppingPlayback) return;
            SetNowPlaying(ExtractAfter(line, "Episode detected:"));
            IsPlaying = true;
            SetStatus(ConnectionStatus.Playing);
        }
        else if (line.Contains("File loaded by MPV"))
        {
            if (IsStoppingPlayback) return;
            if (!IsPlaying)
            {
                IsPlaying = true;
                SetStatus(ConnectionStatus.Playing);
            }
        }
        else if (line.Contains("Starting next episode:") || line.Contains("Starting previous episode:") || line.Contains("Starting episode: "))
        {
            if (IsStoppingPlayback) return;
            string prefix = line.Contains("Starting next episode:")
                ? "Starting next episode:"
                : line.Contains("Starting previous episode:")
                    ? "Starting previous episode:"
                    : "Starting episode:";
            SetNowPlaying(ExtractAfter(line, prefix));
        }
        else if (line.Contains("Playback paused"))
        {
            if (IsStoppingPlayback) return;
            IsPaused = true;
            PauseStateChanged?.Invoke(true);
        }
        else if (line.Contains("Playback resumed"))
        {
            if (IsStoppingPlayback) return;
            IsPaused = false;
            PauseStateChanged?.Invoke(false);
        }
        else if (line.Contains("No more episodes"))
        {
            IsStoppingPlayback = false;
            ResetPlaybackState();
        }
        else if (line.Contains("Closing application") || line.Contains("MPV closed") || line.Contains("Process terminated"))
        {
            IsStoppingPlayback = false;
            ResetPlaybackState();
        }
    }

    private void ResetPlaybackState()
    {
        IsPlaying = false;
        IsPaused = false;
        NowPlaying = null;
        NowPlayingChanged?.Invoke(null);
        PauseStateChanged?.Invoke(false);
        SetStatus(ConnectionStatus.Connected);
    }

    private void SetStatus(ConnectionStatus status)
    {
        Status = status;
        StatusChanged?.Invoke(status);
    }

    private void SetNowPlaying(string? title)
    {
        NowPlaying = title;
        IsPaused = false; // a new item title resets the paused flag
        NowPlayingChanged?.Invoke(title);
    }

    private static string? ExtractAfter(string line, string prefix)
    {
        int index = line.IndexOf(prefix, StringComparison.Ordinal);
        if (index < 0)
        {
            return null;
        }
        string title = line[(index + prefix.Length)..].Trim();
        return title.Length == 0 ? null : title;
    }

    // ---- managed files and node discovery ----

    private static void SetupAppDataDir()
    {
        string dir = ConfigParser.AppDataDir;
        Directory.CreateDirectory(dir);
        Directory.CreateDirectory(Path.Combine(dir, "data"));

        string bundle = ConfigParser.BundleDir;
        CopyManaged(Path.Combine(bundle, "shim.js"), Path.Combine(dir, "shim.js"));
        CopyManaged(Path.Combine(bundle, "package.json"), Path.Combine(dir, "package.json"));
        CopyManaged(Path.Combine(bundle, "config.example.js"), Path.Combine(dir, "config.example.js"));

        string seedConfig = Path.Combine(dir, "config.js");
        if (!File.Exists(seedConfig))
        {
            try
            {
                File.Copy(Path.Combine(dir, "config.example.js"), seedConfig);
            }
            catch
            {
                // The wizard or Settings will create it.
            }
        }
    }

    private static void CopyManaged(string source, string destination)
    {
        try
        {
            File.Copy(source, destination, overwrite: true);
        }
        catch (Exception ex)
        {
            Debug.WriteLine($"WARN: managed file copy failed: {ex.Message}");
        }
    }

    private string? FindNodePath()
    {
        var candidates = new List<(string Path, string Kind)>();
        candidates.Add((Path.Combine(ConfigParser.BundleDir, "node", "node.exe"), "bundled"));

        foreach (string dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator))
        {
            if (dir.Trim().Length > 0)
            {
                candidates.Add((Path.Combine(dir.Trim(), "node.exe"), "system"));
            }
        }

        foreach (string? root in new[] { Environment.GetEnvironmentVariable("NVM_HOME"), Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "nvm") })
        {
            if (root == null || !Directory.Exists(root))
            {
                continue;
            }
            foreach (string dir in Directory.GetDirectories(root, "v*").OrderByDescending(d => d, StringComparer.OrdinalIgnoreCase))
            {
                candidates.Add((Path.Combine(dir, "node.exe"), "nvm"));
            }
        }

        // Probes run in parallel, but selection is "first success in priority
        // order": the wait below walks the list bundled > system > newest nvm,
        // so the first candidate that has succeeded wins immediately - a
        // hanging probe further down cannot delay it - while a slow bundled
        // node still beats a quick system node whenever it answers inside the
        // budget (the documented priority is preserved).
        //
        // Deadline semantics (per-candidate vs global): one shared 1.5s budget
        // for the whole selection, NOT a fresh 3s budget per probe (the
        // pre-#491 sequential shape). The single deadline keeps startup bounded
        // no matter how many PATH/nvm candidates exist; the cost is that a
        // candidate still probing at the deadline loses even if it would have
        // answered a moment later. That case is no longer silent like #491
        // (whose group wait could return "node not found" with a runnable node
        // present): it is logged below, its probe is killed, and selection falls
        // back to the best COMPLETED success instead of null.
        long deadline = Environment.TickCount64 + ProbeDeadlineMs;
        var probes = new List<(string Path, string Kind, NodeProbe Probe)>();
        foreach ((string path, string kind) in candidates)
        {
            probes.Add((path, kind, File.Exists(path) ? NodeProbe.Start(path) : NodeProbe.Failed));
        }

        try
        {
            for (int i = 0; i < probes.Count; i++)
            {
                long remaining = deadline - Environment.TickCount64;
                bool finished = remaining > 0 && probes[i].Probe.Done.Wait((int)remaining);
                if (!finished)
                {
                    // Deadline hit while this candidate was still probing; the
                    // fallback below decides between the successes that DID
                    // answer.
                    break;
                }
                if (probes[i].Probe.Succeeded)
                {
                    Log($"Using {probes[i].Kind} node: {probes[i].Path}");
                    return probes[i].Path;
                }
            }

            // Probes still running here are running AT the deadline (an early
            // winner already returned above): name them before deciding, so a
            // "node not found" - or a fallback win - is never silent about the
            // candidates that never answered.
            foreach ((string path, _, NodeProbe probe) in probes)
            {
                if (!probe.Done.IsCompleted)
                {
                    Log($"WARN: node probe still running at the {ProbeDeadlineMs}ms deadline, killing: {path}");
                }
            }

            // Deadline fallback: a completed success beats a false "node not
            // found" - anything the parallel probes proved runnable is used,
            // in the same priority order.
            foreach ((string path, string kind, NodeProbe probe) in probes)
            {
                if (probe.Done.IsCompletedSuccessfully && probe.Succeeded)
                {
                    Log($"Using {kind} node: {path}");
                    return path;
                }
            }

            return null;
        }
        finally
        {
            // An early winner or the deadline leaves probes mid-flight; they
            // must not survive as hung `node --version` processes (#491 leaked
            // up to one per candidate).
            foreach ((_, _, NodeProbe probe) in probes)
            {
                probe.Kill();
                probe.Dispose();
            }
        }
    }

    /// <summary>
    /// One `node --version` probe. Owns the child process so a probe that hangs
    /// can be killed when its budget lapses or a better candidate wins (#491
    /// disposed the Process without killing it). The probe has no timeout of
    /// its own - the shared FindNodePath deadline is the only budget.
    /// </summary>
    private sealed class NodeProbe : IDisposable
    {
        private readonly Process? _process;

        private NodeProbe(Process? process, Task<bool> done)
        {
            _process = process;
            Done = done;
        }

        /// <summary>A probe that never ran and counts as "not runnable".</summary>
        public static NodeProbe Failed => new(null, Task.FromResult(false));

        /// <summary>Completes true iff the probe process ran and exited 0.</summary>
        public Task<bool> Done { get; }

        public bool Succeeded => Done.IsCompletedSuccessfully && Done.Result;

        public static NodeProbe Start(string path)
        {
            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = path,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                };
                psi.ArgumentList.Add("--version");
                Process? started = Process.Start(psi);
                if (started == null)
                {
                    return Failed;
                }
                Process running = started;
                return new NodeProbe(started, Task.Run(() =>
                {
                    try
                    {
                        running.WaitForExit();
                        return running.ExitCode == 0;
                    }
                    catch
                    {
                        return false;
                    }
                }));
            }
            catch
            {
                return Failed;
            }
        }

        /// <summary>Kills the probe child if it is still running.</summary>
        public void Kill()
        {
            try
            {
                if (_process is { HasExited: false })
                {
                    _process.Kill();
                }
            }
            catch
            {
                // Exited between the check and the kill - nothing to do.
            }
        }

        public void Dispose() => _process?.Dispose();
    }

    private static string PipeNameFromConfig(string configPath)
    {
        try
        {
            string raw = ConfigParser.ExtractValue(File.ReadAllText(configPath), "ipcSocketPath");
            if (raw.Trim().Length == 0)
            {
                // Per-config default, matching the shim's own default pipe name.
                return "mpv-ipc-" + Path.GetFileNameWithoutExtension(ConfigParser.SelectedConfigFileName);
            }
            // Config holds the full \\.\pipe\name form (the shim needs it);
            // .NET pipe clients take the bare name.
            string name = Regex.Replace(raw.Trim(), @"^\\\\[^\\]*\\pipe\\", "");
            return name.Length == 0 ? "mpv-ipc" : name;
        }
        catch
        {
            return "mpv-ipc";
        }
    }

    // ---- graceful stop (Ctrl+C on the child's hidden console) ----

    private static void TrySendCtrlC(Process process)
    {
        try
        {
            // Ignore ctrl events in our own process for the moment we share the
            // child's console. The child keeps Ctrl+C processing enabled (it was
            // started with CREATE_NO_WINDOW, not CREATE_NEW_PROCESS_GROUP), so
            // node receives CTRL_C_EVENT as SIGINT and the shim shuts down clean.
            SetConsoleCtrlHandler(null, true);
            FreeConsole();
            if (AttachConsole((uint)process.Id))
            {
                GenerateConsoleCtrlEvent(0 /* CTRL_C_EVENT to all processes on this console */, 0);
                FreeConsole();
            }
        }
        catch
        {
            // The kill fallback in Stop() covers us.
        }
    }

    // ---- logging ----

    /// <summary>Manager's own log line: goes to the viewer and log file, never through ParseLine.</summary>
    private void Log(string line)
    {
        LogRaw(line);
    }

    private void LogRaw(string line)
    {
        try
        {
            _logFile?.WriteLine(line);
        }
        catch
        {
            // Logging must never throw.
        }
        LineLogged?.Invoke(line);
    }

    private void Post(Action action) => _sync.Post(_ => action(), null);

    [DllImport("kernel32.dll")]
    private static extern bool AttachConsole(uint dwProcessId);

    [DllImport("kernel32.dll")]
    private static extern bool FreeConsole();

    [DllImport("kernel32.dll")]
    private static extern bool GenerateConsoleCtrlEvent(uint dwCtrlEvent, uint dwProcessGroupId);

    [DllImport("kernel32.dll")]
    private static extern bool SetConsoleCtrlHandler(ConsoleCtrlDelegate? handlerRoutine, bool add);

    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    private delegate bool ConsoleCtrlDelegate(uint ctrlType);
}
