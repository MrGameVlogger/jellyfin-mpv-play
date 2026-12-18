using System.IO;
using System.Windows;
using System.Windows.Documents;
using System.Windows.Media;
using Microsoft.Win32;

namespace JellyfinMpvPlay.Windows;

/// <summary>
/// Live log window with color coding. Marker sets and the 1000-line cap match
/// macapp/Sources/LogWindowController.swift and linuxapp/src/log_viewer.py.
/// </summary>
public partial class LogViewerWindow : Window
{
    private const int MaxLines = 1000;

    private static readonly (string[] Markers, Color Color)[] LineColors =
    {
        (new[] { "ERROR", "STDERR", "FATAL", "❌", "⚠️" }, Color.FromRgb(0xCC, 0x00, 0x00)),
        (new[] { "WARNING", "WARN", "warn" }, Color.FromRgb(0xB8, 0x86, 0x0B)),
        (new[] { "Connected", "connection established" }, Color.FromRgb(0x00, 0x77, 0x00)),
        (new[] { "Playing", "Episode detected", "File loaded by MPV" }, Color.FromRgb(0xCC, 0x66, 0x00)),
    };

    private readonly Queue<Paragraph> _lines = new();

    /// <summary>
    /// Closing hides the window for reuse. This flag lets application shutdown
    /// actually close it: a canceled Closing event aborts WPF app shutdown.
    /// </summary>
    public bool AllowClose { get; set; }

    public LogViewerWindow()
    {
        InitializeComponent();
    }

    /// <summary>Appends one line. Runs on the dispatcher thread.</summary>
    public void Append(string line)
    {
        // ThemeMode=System turns the box dark in dark mode, where the default
        // near-black text was black-on-black. Default text follows the theme,
        // and marker colors are lifted in luminance to stay readable on dark.
        bool dark = Core.Theme.IsDark;
        Color Lift(Color light) => dark
            ? Color.FromRgb(
                (byte)Math.Min(255, light.R + 90),
                (byte)Math.Min(255, light.G + 90),
                (byte)Math.Min(255, light.B + 90))
            : light;

        Color color = dark ? Color.FromRgb(0xE0, 0xE0, 0xE0) : Colors.Black;
        foreach ((string[] markers, Color candidate) in LineColors)
        {
            if (markers.Any(m => line.Contains(m, StringComparison.OrdinalIgnoreCase)))
            {
                color = Lift(candidate);
                break;
            }
        }

        var paragraph = new Paragraph
        {
            Margin = new Thickness(0),
        };
        // Dimmed timestamp, colored message: at 13px monospace the line reads
        // as one row without the stamp competing with the content.
        paragraph.Inlines.Add(new Run($"[{DateTime.Now:HH:mm:ss}] ")
        {
            Foreground = new SolidColorBrush(dark ? Color.FromRgb(0x9A, 0x9A, 0x9A) : Color.FromRgb(0x80, 0x80, 0x80)),
        });
        paragraph.Inlines.Add(new Run(line)
        {
            Foreground = new SolidColorBrush(color),
        });
        LogBox.Document.Blocks.Add(paragraph);
        _lines.Enqueue(paragraph);

        while (_lines.Count > MaxLines)
        {
            LogBox.Document.Blocks.Remove(_lines.Dequeue());
        }

        if (AutoScrollCheckBox.IsChecked == true)
        {
            LogBox.ScrollToEnd();
        }
    }

    public void CopyFullLog()
    {
        try
        {
            Clipboard.SetText(PlainText());
        }
        catch
        {
            // Clipboard can be locked by another process.
        }
    }

    public void ShowAndFocus()
    {
        if (!IsVisible)
        {
            Show();
        }
        if (WindowState == WindowState.Minimized)
        {
            WindowState = WindowState.Normal;
        }
        Activate();
    }

    protected override void OnClosing(System.ComponentModel.CancelEventArgs e)
    {
        if (!AllowClose)
        {
            // The instance is reused; closing hides the window.
            e.Cancel = true;
            Hide();
        }
        base.OnClosing(e);
    }

    private void OnClear(object sender, RoutedEventArgs e)
    {
        LogBox.Document.Blocks.Clear();
        _lines.Clear();
    }

    private void OnExport(object sender, RoutedEventArgs e)
    {
        var dialog = new SaveFileDialog
        {
            FileName = $"jellyfin-mpv-play-{DateTime.Now:yyyyMMdd-HHmmss}.log",
            Filter = "Log files (*.log)|*.log|All files (*.*)|*.*",
        };
        if (dialog.ShowDialog(this) == true)
        {
            try
            {
                File.WriteAllText(dialog.FileName, PlainText());
            }
            catch (Exception ex)
            {
                MessageBox.Show(this, $"Failed to export logs: {ex.Message}", "Export Logs",
                    MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }
    }

    private string PlainText() =>
        string.Join("\n", _lines.Select(p => new TextRange(p.ContentStart, p.ContentEnd).Text));
}
