using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using JellyfinMpvPlay.Core;

namespace JellyfinMpvPlay.Tray;

/// <summary>
/// Tray icon and context menu. Menu strings and enabled-state rules are a port
/// of macapp/Sources/StatusBarController.swift and linuxapp/src/tray.py; keep
/// them identical across platforms.
/// </summary>
public sealed class TrayController : IDisposable
{
    private readonly NodeProcessManager _node;
    private readonly System.Windows.Forms.NotifyIcon _icon;
    private readonly System.Windows.Forms.ContextMenuStrip _menu;

    private readonly System.Windows.Forms.ToolStripMenuItem _stateItem;
    private readonly System.Windows.Forms.ToolStripMenuItem _pauseItem;
    private readonly System.Windows.Forms.ToolStripMenuItem _stopItem;
    private readonly System.Windows.Forms.ToolStripMenuItem _copyNowPlayingItem;
    private readonly System.Windows.Forms.ToolStripMenuItem _startupItem;

    private readonly Icon _iconPlay;
    private readonly Icon _iconPause;
    private readonly Icon _iconCheck;
    private readonly Icon _iconOffline;

    private readonly Action _showLogs;
    private readonly Action _copyLog;
    private readonly Action _showSettings;
    private readonly Action _showAbout;
    private readonly Action _showHelp;
    private readonly Action _restart;
    private readonly Action _quit;

    public System.Windows.Forms.NotifyIcon NotifyIcon => _icon;

    public TrayController(
        NodeProcessManager node,
        Action showLogs,
        Action copyLog,
        Action showSettings,
        Action showAbout,
        Action showHelp,
        Action restart,
        Action quit)
    {
        _node = node;
        _showLogs = showLogs;
        _copyLog = copyLog;
        _showSettings = showSettings;
        _showAbout = showAbout;
        _showHelp = showHelp;
        _restart = restart;
        _quit = quit;

        _iconPlay = BuildIcon(Color.FromArgb(0xFF, 0x8C, 0x00), Glyph.Play);
        _iconPause = BuildIcon(Color.FromArgb(0xFF, 0x8C, 0x00), Glyph.Pause);
        _iconCheck = BuildIcon(Color.FromArgb(0x34, 0xC7, 0x59), Glyph.Check);
        _iconOffline = BuildIcon(Color.FromArgb(0x8E, 0x8E, 0x93), Glyph.Ring);

        // Menu check glyph in theme colors (bare mark, no disc like BuildIcon
        // draws). The Opening handler swaps checkOn/checkOff so the state shows
        // without the native check glyph, which clips at display scaling.
        Bitmap BuildMenuCheck(Color stroke)
        {
            // Drawn at 4x and downscaled: a 16px GDI raster came out mushed at
            // display scaling, while a high-res round-capped polyline scales
            // down cleanly at any DPI.
            const int Size = 64;
            using var big = new Bitmap(Size, Size, PixelFormat.Format32bppArgb);
            using (Graphics g = Graphics.FromImage(big))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                using var pen = new Pen(stroke, 8f)
                {
                    StartCap = LineCap.Round,
                    EndCap = LineCap.Round,
                    LineJoin = LineJoin.Round,
                };
                g.DrawLines(pen, new[] { new PointF(14f, 35f), new PointF(27f, 48f), new PointF(51f, 19f) });
            }
            var check = new Bitmap(16, 16, PixelFormat.Format32bppArgb);
            using (Graphics g = Graphics.FromImage(check))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.DrawImage(big, 0, 0, 16, 16);
            }
            return check;
        }
        Color checkStroke = Core.Theme.IsDark ? Color.FromArgb(0xE0, 0xE0, 0xE0) : Color.FromArgb(0x1A, 0x1A, 0x1A);
        Bitmap checkOn = BuildMenuCheck(checkStroke);
        Bitmap checkOff = new Bitmap(16, 16, PixelFormat.Format32bppArgb);

        _menu = new System.Windows.Forms.ContextMenuStrip();
        // The startup item draws its checkmark as a themed IMAGE (checkOn /
        // checkOff), so only the image margin is reserved. With ShowCheckMargin
        // on as well, the renderer painted a second, always-empty glyph column
        // at the far left - the dead space users saw (#547) - and it was the
        // native check the item's own comment below says must not draw (it
        // clips at display scaling and paints over the image). .Checked stays
        // set for UIA/screen readers; the image carries the visual state.
        _menu.ShowImageMargin = true;
        _menu.ShowCheckMargin = false;
        _stateItem = new System.Windows.Forms.ToolStripMenuItem("Not playing") { Enabled = false };
        _pauseItem = new System.Windows.Forms.ToolStripMenuItem("Pause");
        _stopItem = new System.Windows.Forms.ToolStripMenuItem("Stop");
        _copyNowPlayingItem = new System.Windows.Forms.ToolStripMenuItem("Copy Now Playing");
        _startupItem = new System.Windows.Forms.ToolStripMenuItem("Start with Windows");

        _menu.Items.Add(_stateItem);
        _menu.Items.Add(new System.Windows.Forms.ToolStripSeparator());
        _menu.Items.Add(_pauseItem);
        _menu.Items.Add(_stopItem);
        _menu.Items.Add(_copyNowPlayingItem);
        _menu.Items.Add(new System.Windows.Forms.ToolStripSeparator());
        _menu.Items.Add(new System.Windows.Forms.ToolStripMenuItem("Show Logs", null, (_, _) => _showLogs()));
        _menu.Items.Add(new System.Windows.Forms.ToolStripMenuItem("Copy Log to Clipboard", null, (_, _) => _copyLog()));
        _menu.Items.Add(new System.Windows.Forms.ToolStripMenuItem("Settings…", null, (_, _) => _showSettings()));
        _menu.Items.Add(new System.Windows.Forms.ToolStripMenuItem("About Jellyfin MPV Play", null, (_, _) => _showAbout()));
        _menu.Items.Add(new System.Windows.Forms.ToolStripMenuItem("Help", null, (_, _) => _showHelp()));
        _menu.Items.Add(new System.Windows.Forms.ToolStripSeparator());
        _menu.Items.Add(_startupItem);
        _menu.Items.Add(new System.Windows.Forms.ToolStripMenuItem("Open Config File", null, (_, _) => OpenConfigFile()));
        _menu.Items.Add(new System.Windows.Forms.ToolStripMenuItem("Open App Folder", null, (_, _) => OpenAppFolder()));
        _menu.Items.Add(new System.Windows.Forms.ToolStripSeparator());
        _menu.Items.Add(new System.Windows.Forms.ToolStripMenuItem("Restart", null, (_, _) => _restart()));
        _menu.Items.Add(new System.Windows.Forms.ToolStripSeparator());
        _menu.Items.Add(new System.Windows.Forms.ToolStripMenuItem("Quit Jellyfin MPV Play", null, (_, _) => _quit()));

        // WinForms ToolStrip menus are owner-drawn: they follow neither
        // ThemeMode nor the Windows app theme. Swap in the dark renderer and
        // item text colors when the system runs dark, so the menu matches the
        // windows (and the theme-colored check glyph is not gray-on-gray).
        if (Core.Theme.IsDark)
        {
            System.Windows.Forms.ToolStripManager.Renderer = new DarkMenuRenderer();
            foreach (System.Windows.Forms.ToolStripItem item in _menu.Items)
            {
                item.ForeColor = Color.FromArgb(0xE0, 0xE0, 0xE0);
            }
        }

        _pauseItem.Click += (_, _) => _node.TogglePause();
        _stopItem.Click += (_, _) =>
        {
            _node.StopPlayback();
            Render();
        };
        _copyNowPlayingItem.Click += (_, _) =>
        {
            if (_node.NowPlaying != null)
            {
                try
                {
                    System.Windows.Clipboard.SetText(_node.NowPlaying);
                }
                catch
                {
                    // Clipboard can be locked by another process.
                }
            }
        };
        _startupItem.Click += (_, _) =>
        {
            Startup.SetEnabled(!Startup.IsEnabled());
            Render();
        };
        _menu.Opening += (_, _) =>
        {
            // State is shown as an image (checkmark vs transparent placeholder
            // keeps the image column width stable between opens). Checked is
            // still set so UIA/screen readers see the toggle state; the
            // renderer draws no native check glyph (it clips at display
            // scaling and would paint over the image).
            _startupItem.Checked = Startup.IsEnabled();
            _startupItem.Image = Startup.IsEnabled() ? checkOn : checkOff;
            Render();
        };

        _icon = new System.Windows.Forms.NotifyIcon
        {
            Icon = _iconPlay,
            Text = "Jellyfin MPV Play",
            ContextMenuStrip = _menu,
            Visible = true,
        };
        _icon.DoubleClick += (_, _) => _showLogs();

        _node.StatusChanged += _ => Render();
        _node.NowPlayingChanged += _ => Render();
        _node.PauseStateChanged += _ => Render();

        Render();
    }

    private void Render()
    {
        string? title = _node.NowPlaying;
        bool paused = _node.IsPaused;

        _stateItem.Text = title == null ? "Not playing" : paused ? $"Paused — {title}" : title;
        _pauseItem.Text = paused ? "Resume" : "Pause";
        bool playing = title != null;
        _pauseItem.Enabled = playing;
        _stopItem.Enabled = playing;
        _copyNowPlayingItem.Enabled = playing;

        Icon icon;
        string tooltip;
        if (title != null)
        {
            icon = paused ? _iconPause : _iconPlay;
            tooltip = paused ? $"Jellyfin MPV Play — Paused — {title}" : $"Jellyfin MPV Play — {title}";
        }
        else
        {
            switch (_node.Status)
            {
                case ConnectionStatus.Connected:
                    icon = _iconCheck;
                    tooltip = "Jellyfin MPV Play — Connected";
                    break;
                case ConnectionStatus.Playing:
                    icon = _iconPlay;
                    tooltip = "Jellyfin MPV Play — Playing";
                    break;
                default:
                    icon = _iconOffline;
                    tooltip = "Jellyfin MPV Play — Disconnected";
                    break;
            }
        }

        _icon.Icon = icon;
        SetTooltip(tooltip);
    }

    private void SetTooltip(string text)
    {
        try
        {
            _icon.Text = text;
        }
        catch (ArgumentException)
        {
            // Shell szTip limit; truncate and retry.
            _icon.Text = text.Length > 63 ? text[..60] + "..." : text;
        }
    }

    // ---- menu actions ----

    private static void OpenConfigFile()
    {
        string path = ConfigParser.ConfigPath;
        if (!File.Exists(path))
        {
            System.Windows.MessageBox.Show(
                "Run the app once to create config.js",
                "Config file not found",
                System.Windows.MessageBoxButton.OK,
                System.Windows.MessageBoxImage.Warning);
            return;
        }
        try
        {
            ShellOpen.TextFile(path);
        }
        catch
        {
            // No editor association.
        }
    }

    private static void OpenAppFolder()
    {
        try
        {
            Process.Start(new ProcessStartInfo { FileName = "explorer.exe", ArgumentList = { ConfigParser.AppDataDir } });
        }
        catch
        {
            // Explorer is always there; nothing to do.
        }
    }

    // ---- icon drawing ----

    private enum Glyph
    {
        Play,
        Pause,
        Check,
        Ring,
    }

    private static Icon BuildIcon(Color background, Glyph glyph)
    {
        using var bitmap = new Bitmap(32, 32, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(bitmap))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var bounds = new Rectangle(2, 2, 28, 28);

            if (glyph == Glyph.Ring)
            {
                using var ring = new Pen(Color.FromArgb(0x8E, 0x8E, 0x93), 3.5f);
                g.DrawEllipse(ring, bounds);
            }
            else
            {
                using var fill = new SolidBrush(background);
                g.FillEllipse(fill, bounds);
            }

            using var white = new SolidBrush(Color.White);
            switch (glyph)
            {
                case Glyph.Play:
                    g.FillPolygon(white, new[] { new PointF(12.5f, 9f), new PointF(12.5f, 23f), new PointF(24f, 16f) });
                    break;
                case Glyph.Pause:
                    g.FillRectangle(white, 11, 9, 4, 14);
                    g.FillRectangle(white, 18, 9, 4, 14);
                    break;
                case Glyph.Check:
                    using (var pen = new Pen(Color.White, 3.5f) { StartCap = LineCap.Round, EndCap = LineCap.Round })
                    {
                        g.DrawLines(pen, new[] { new PointF(10f, 16.5f), new PointF(14.5f, 21f), new PointF(22f, 11.5f) });
                    }
                    break;
            }
        }

        IntPtr handle = bitmap.GetHicon();
        try
        {
            using var temp = Icon.FromHandle(handle);
            return (Icon)temp.Clone();
        }
        finally
        {
            DestroyIcon(handle);
        }
    }

    [DllImport("user32.dll")]
    private static extern bool DestroyIcon(IntPtr handle);

    public void Dispose()
    {
        _icon.Visible = false;
        _icon.Dispose();
        _menu.Dispose();
        _iconPlay.Dispose();
        _iconPause.Dispose();
        _iconCheck.Dispose();
        _iconOffline.Dispose();
    }
}
