using System.Diagnostics;
using System.IO;
using System.Windows;
using JellyfinMpvPlay.Core;
using JellyfinMpvPlay.Tray;
using JellyfinMpvPlay.Windows;

namespace JellyfinMpvPlay;

public partial class App : Application
{
    private const string MutexName = @"Local\JellyfinMpvPlay-Tray";

    private Mutex? _mutex;
    private bool _ownsMutex;
    private NodeProcessManager? _node;
    private TrayController? _tray;
    private LogViewerWindow? _logViewer;
    private SettingsWindow? _settings;
    private AboutWindow? _about;
    private HelpWindow? _help;
    private bool _quitting;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        Theme.ApplySystemColorOverrides();

        _mutex = new Mutex(true, MutexName, out bool createdNew);
        _ownsMutex = createdNew;
        if (!createdNew)
        {
            MessageBox.Show(
                "Jellyfin MPV Play is already running. Check the system tray.",
                "Jellyfin MPV Play",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
            Shutdown();
            return;
        }

        ApplyCommandLineConfig(e.Args);

        // An autostart entry written by an older copy (portable folder, moved
        // install) would keep launching that copy forever. Core.Startup
        // qualifies: bare Startup binds to Application.Startup in this class.
        Core.Startup.RepairPath();

        var notifications = new NotificationManager();
        _node = new NodeProcessManager();
        _logViewer = new LogViewerWindow();

        _node.LineLogged += line => _logViewer.Append(line);
        _node.NotificationRequested += (title, message) => notifications.Show(title, message);
        _node.CrashDetected += ShowCrashDialog;

        _tray = new TrayController(
            _node,
            showLogs: () => _logViewer.ShowAndFocus(),
            copyLog: () => _logViewer.CopyFullLog(),
            showSettings: ShowSettings,
            showAbout: ShowAbout,
            showHelp: ShowHelp,
            restart: () => _node.Stop(() => _node.Start()),
            quit: Quit);
        notifications.Attach(_tray.NotifyIcon);

        if (NeedsSetup())
        {
            ShowSetupWizard();
        }
        else
        {
            _node.Start();
        }
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _tray?.Dispose();
        _node?.Dispose();
        if (_ownsMutex)
        {
            try
            {
                _mutex?.ReleaseMutex();
            }
            catch
            {
                // Already released.
            }
        }
        _mutex?.Dispose();
        base.OnExit(e);
    }

    // ---- setup ----

    private static void ApplyCommandLineConfig(string[] args)
    {
        string? arg = args.FirstOrDefault(a => !a.StartsWith("--", StringComparison.Ordinal));
        if (arg == null)
        {
            return;
        }
        // The GUI manages configs by file name inside the app data dir.
        string name = Path.GetFileName(arg);
        if (ConfigParser.ListConfigFiles().Contains(name, StringComparer.OrdinalIgnoreCase))
        {
            ConfigParser.SelectedConfigFileName = name;
        }
    }

    private static bool NeedsSetup()
    {
        try
        {
            string text = File.ReadAllText(ConfigParser.ConfigPath);
            // Passwordless accounts are valid: the wizard writes an explicit
            // password: '' for them and the shim sends an empty Pw. Requiring a
            // non-empty password here reopened the setup wizard on every launch
            // for exactly those configs (reported in the v1.19.1 round).
            return string.IsNullOrWhiteSpace(ConfigParser.ExtractValue(text, "serverUrl"))
                || string.IsNullOrWhiteSpace(ConfigParser.ExtractValue(text, "username"));
        }
        catch
        {
            return true;
        }
    }

    private void ShowSetupWizard()
    {
        var wizard = new SetupWizardWindow();
        wizard.Completed += () =>
        {
            _node?.Start();
        };
        wizard.Show();
    }

    // ---- windows ----

    private void ShowSettings()
    {
        if (_settings == null)
        {
            _settings = new SettingsWindow();
            _settings.SaveCompleted += () => _node?.Stop(() => _node.Start());
            _settings.Closed += (_, _) => _settings = null;
        }
        _settings.ShowAndFocus();
    }

    private void ShowAbout()
    {
        if (_about == null)
        {
            _about = new AboutWindow();
            _about.Closed += (_, _) => _about = null;
        }
        _about.ShowAndFocus();
    }

    private void ShowHelp()
    {
        if (_help == null)
        {
            _help = new HelpWindow();
            _help.Closed += (_, _) => _help = null;
        }
        _help.ShowAndFocus();
    }

    // ---- quit ----

    private void Quit()
    {
        if (_quitting)
        {
            return;
        }

        if (_node?.NowPlaying != null)
        {
            MessageBoxResult result = MessageBox.Show(
                "Playback will stop and MPV will close.",
                "Quit while MPV is still playing?",
                MessageBoxButton.OKCancel,
                MessageBoxImage.Question,
                MessageBoxResult.Cancel);
            if (result != MessageBoxResult.OK)
            {
                return;
            }
        }

        _quitting = true;
        if (_logViewer != null)
        {
            _logViewer.AllowClose = true;
        }
        // The shim's stop report goes over the network during quit; give it a
        // moment, then force the exit (macOS uses the same 5s safety net).
        var safety = new System.Timers.Timer(5000) { AutoReset = false };
        safety.Elapsed += (_, _) => Dispatcher.BeginInvoke((Action)Shutdown);
        safety.Start();
        _node?.Stop(() => Dispatcher.BeginInvoke((Action)Shutdown));
    }

    private void ShowCrashDialog(string message)
    {
        MessageBoxResult result = MessageBox.Show(
            message,
            "Jellyfin MPV Play crashed",
            MessageBoxButton.OKCancel,
            MessageBoxImage.Error,
            MessageBoxResult.Cancel);
        if (result == MessageBoxResult.OK && _node?.LatestLogPath is { } logPath && File.Exists(logPath))
        {
            try
            {
                ShellOpen.TextFile(logPath);
            }
            catch
            {
                // No .log association.
            }
        }
    }
}
