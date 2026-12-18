using System.IO;
using System.Windows;
using System.Windows.Media;
using JellyfinMpvPlay.Core;
using Microsoft.Win32;

namespace JellyfinMpvPlay.Windows;

/// <summary>
/// 5-step first-run wizard. Steps and validation match
/// macapp/Sources/SetupWindowController.swift and linuxapp/src/setup_wizard.py.
/// Skip (or closing the window) deliberately does not start the shim: a config
/// without credentials would only loop on auth failures.
/// </summary>
public partial class SetupWizardWindow : Window
{
    private const int TotalSteps = 5;
    private static readonly string[] NextLabels = { "Get Started", "Continue", "Continue", "Continue", "Start" };

    private int _step;

    public event Action? Completed;

    public SetupWizardWindow()
    {
        InitializeComponent();
        MpvPathBox.Text = ConfigParser.DefaultMpvPath;
        DeviceNameBox.Text = "Jellyfin MPV Play";
        HeaderIcon.Source = new System.Windows.Media.Imaging.BitmapImage(
            new Uri($"pack://application:,,,/Assets/{(Core.Theme.IsDark ? "icon-dark" : "icon-light")}.png"));
        ShowStep(0);
    }

    private void ShowStep(int step)
    {
        _step = step;
        for (int i = 0; i < TotalSteps; i++)
        {
            ((FrameworkElement)FindName($"Step{i}")!).Visibility = i == step ? Visibility.Visible : Visibility.Collapsed;
        }
        (string Title, string Subtitle)[] headers =
        {
            ("Jellyfin MPV Play", "Let's get you set up in just a few steps"),
            ("Connect to Your Server", "Enter your Jellyfin server URL"),
            ("Sign In", "Enter your Jellyfin username and password"),
            ("Configure MPV", "Set up your video player"),
            ("Ready to start", "Review and start playing"),
        };
        StepText.Text = $"Step {step + 1} of {TotalSteps}";
        HeaderTitle.Text = headers[step].Title;
        HeaderSubtitle.Text = headers[step].Subtitle;
        NextButton.Content = NextLabels[step];
        BackButton.Visibility = step == 0 ? Visibility.Collapsed : Visibility.Visible;
    }

    private void OnBack(object sender, RoutedEventArgs e)
    {
        if (_step > 0)
        {
            ShowStep(_step - 1);
        }
    }

    private void OnNext(object sender, RoutedEventArgs e)
    {
        switch (_step)
        {
            case 1:
                if (ServerUrlBox.Text.Trim().Length == 0)
                {
                    IndicateError(ServerUrlBox);
                    return;
                }
                ServerUrlBox.Text = NormalizeServerUrl(ServerUrlBox.Text);
                break;
            case 2:
                if (UsernameBox.Text.Trim().Length == 0)
                {
                    IndicateError(UsernameBox);
                    return;
                }
                break;
            case 4:
                SaveAndFinish();
                return;
        }
        ShowStep(_step + 1);
    }

    private void OnSkip(object sender, RoutedEventArgs e) => Close();

    private async void OnTestConnection(object sender, RoutedEventArgs e)
    {
        TestStatusText.Text = "Testing…";
        TestStatusText.Foreground = Brushes.Goldenrod;
        (bool ok, string message) = await ConfigParser.TestConnection(
            NormalizeServerUrl(ServerUrlBox.Text), UsernameBox.Text.Trim(), PasswordInput.Password);
        TestStatusText.Text = message;
        TestStatusText.Foreground = ok ? Brushes.Green : Brushes.Red;
    }

    private void OnChooseMpv(object sender, RoutedEventArgs e)
    {
        var dialog = new OpenFileDialog
        {
            Title = "Select MPV Binary",
            Filter = "MPV executable (mpv.exe)|mpv.exe|All files (*.*)|*.*",
        };
        if (dialog.ShowDialog(this) == true)
        {
            MpvPathBox.Text = dialog.FileName;
        }
    }

    private void SaveAndFinish()
    {
        var keys = new List<string> { "serverUrl", "username", "password", "mpvPath", "deviceName", "deviceId" };
        var lines = new List<string>();
        void Add(string key, string value) => lines.Add($"    {key}: {value},");

        Add("serverUrl", $"'{ConfigParser.EscapeConfigValue(NormalizeServerUrl(ServerUrlBox.Text))}'");
        Add("username", $"'{ConfigParser.EscapeConfigValue(UsernameBox.Text.Trim())}'");
        // A passwordless account writes an explicit empty password, matching
        // the mac and linux wizards (an enc: token of "" is not the same text).
        string passwordValue = PasswordInput.Password.Length == 0
            ? ""
            : Fernet.Encrypt(PasswordInput.Password);
        Add("password", $"'{ConfigParser.EscapeConfigValue(passwordValue)}'");

        string mpvPath = MpvPathBox.Text.Trim();
        Add("mpvPath", $"'{ConfigParser.EscapeConfigValue(mpvPath.Length == 0 ? ConfigParser.DefaultMpvPath : mpvPath)}'");
        Add("deviceName", $"'{ConfigParser.EscapeConfigValue(DeviceNameBox.Text.Trim())}'");
        if (DeviceIdBox.Text.Trim().Length > 0)
        {
            Add("deviceId", $"'{ConfigParser.EscapeConfigValue(DeviceIdBox.Text.Trim())}'");
        }

        try
        {
            ConfigParser.SaveManagedConfig(keys, lines);
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, $"Failed to save config: {ex.Message}", "Failed to save config",
                MessageBoxButton.OK, MessageBoxImage.Error);
            return;
        }

        Completed?.Invoke();
        Close();
    }

    private static string NormalizeServerUrl(string url)
    {
        url = url.Trim().TrimEnd('/');
        if (url.Length > 0 &&
            !url.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
            !url.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            url = "http://" + url;
        }
        return url;
    }

    /// <summary>Red border plus focus. The macOS and Linux wizards shake the field; WPF has no shake primitive worth the code.</summary>
    private static void IndicateError(FrameworkElement field)
    {
        if (field is System.Windows.Controls.Control control)
        {
            control.BorderBrush = Brushes.Red;
            control.BorderThickness = new Thickness(1.5);
        }
        field.Focus();
    }
}
