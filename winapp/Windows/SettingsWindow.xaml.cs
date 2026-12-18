using System.IO;
using System.Windows;
using JellyfinMpvPlay.Core;
using Microsoft.Win32;

namespace JellyfinMpvPlay.Windows;

/// <summary>
/// Settings window. Field list, save semantics, and the secret round-trip rule
/// are documented in winapp/DESIGN.md. Save restarts the shim via SaveCompleted.
/// </summary>
public partial class SettingsWindow : Window
{
    private static readonly string[] ManagedKeys =
    {
        "serverUrl", "username", "password", "apiKey", "mpvPath", "deviceName", "deviceId",
        "ipcSocketPath", "mpvFlags", "fullscreen", "autoClose", "headless",
        "autoSkipIntros", "disableSkipIntro", "verbose", "wsPresenceSocket",
    };

    // Secret round-trip rule: remember the stored value and what it decrypted
    // to. An untouched field re-emits the stored token instead of re-encrypting.
    private string _passwordStored = "";
    private string _passwordPlain = "";
    private string _apiKeyStored = "";
    private string _apiKeyPlain = "";

    private bool _loading;

    public event Action? SaveCompleted;

    public SettingsWindow()
    {
        InitializeComponent();
        PopulateConfigList();
        LoadConfig();
    }

    public void ShowAndFocus()
    {
        // Re-read on every show so Cancel is a true cancel.
        PopulateConfigList();
        LoadConfig();
        Show();
        Activate();
    }

    // ---- load ----

    private void PopulateConfigList()
    {
        _loading = true;
        ConfigCombo.ItemsSource = ConfigParser.ListConfigFiles();
        ConfigCombo.SelectedItem = ConfigParser.SelectedConfigFileName;
        _loading = false;
    }

    private void LoadConfig()
    {
        _loading = true;
        string text = "";
        try
        {
            text = File.ReadAllText(ConfigParser.ConfigPath);
        }
        catch
        {
            // Missing config: the fields stay empty and the wizard pattern applies.
        }

        ServerUrlBox.Text = ConfigParser.ExtractValue(text, "serverUrl");
        UsernameBox.Text = ConfigParser.ExtractValue(text, "username");

        _passwordStored = ConfigParser.ExtractValue(text, "password");
        _passwordPlain = _passwordStored.StartsWith("enc:", StringComparison.Ordinal)
            ? Fernet.TryDecrypt(_passwordStored) ?? ""
            : _passwordStored;
        PasswordInput.Password = _passwordPlain;
        PasswordText.Text = _passwordPlain;

        _apiKeyStored = ConfigParser.ExtractValue(text, "apiKey");
        _apiKeyPlain = _apiKeyStored.StartsWith("enc:", StringComparison.Ordinal)
            ? Fernet.TryDecrypt(_apiKeyStored) ?? ""
            : _apiKeyStored;
        ApiKeyInput.Password = _apiKeyPlain;
        ApiKeyText.Text = _apiKeyPlain;

        MpvPathBox.Text = ConfigParser.ExtractValue(text, "mpvPath");
        if (MpvPathBox.Text.Trim().Length == 0)
        {
            MpvPathBox.Text = ConfigParser.DefaultMpvPath;
        }
        DeviceNameBox.Text = ConfigParser.ExtractValue(text, "deviceName");
        if (DeviceNameBox.Text.Trim().Length == 0)
        {
            DeviceNameBox.Text = "Jellyfin MPV Play";
        }
        DeviceIdBox.Text = ConfigParser.ExtractValue(text, "deviceId");
        IpcSocketBox.Text = ConfigParser.ExtractValue(text, "ipcSocketPath");
        MpvFlagsBox.Text = ConfigParser.ExtractValue(text, "mpvFlags");

        FullscreenCheck.IsChecked = ConfigParser.ExtractValue(text, "fullscreen") == "true";
        AutoCloseCheck.IsChecked = ConfigParser.ExtractValue(text, "autoClose") == "true";
        HeadlessCheck.IsChecked = ConfigParser.ExtractValue(text, "headless") == "true";
        VerboseCheck.IsChecked = ConfigParser.ExtractValue(text, "verbose") == "true";
        PresenceCheck.IsChecked = ConfigParser.ExtractValue(text, "wsPresenceSocket") != "false";

        bool autoSkip = ConfigParser.ExtractValue(text, "autoSkipIntros") == "true";
        bool skipOff = ConfigParser.ExtractValue(text, "disableSkipIntro") == "true";
        if (skipOff && !autoSkip)
        {
            SkipOffRadio.IsChecked = true;
        }
        else if (autoSkip && !skipOff)
        {
            AutoSkipRadio.IsChecked = true;
        }
        else
        {
            PromptRadio.IsChecked = true;
        }

        StartupCheck.IsChecked = Startup.IsEnabled();
        _loading = false;
    }

    // ---- events ----

    private void OnConfigSelected(object sender, System.Windows.Controls.SelectionChangedEventArgs e)
    {
        if (_loading || ConfigCombo.SelectedItem is not string name)
        {
            return;
        }
        ConfigParser.SelectedConfigFileName = name;
        LoadConfig();
    }

    private void OnRefreshConfigs(object sender, RoutedEventArgs e) => PopulateConfigList();

    private void OnShowPassword(object sender, RoutedEventArgs e)
    {
        if (ShowPasswordCheck.IsChecked == true)
        {
            PasswordText.Text = PasswordInput.Password;
            PasswordText.Visibility = Visibility.Visible;
            PasswordInput.Visibility = Visibility.Collapsed;
        }
        else
        {
            PasswordInput.Password = PasswordText.Text;
            PasswordText.Visibility = Visibility.Collapsed;
            PasswordInput.Visibility = Visibility.Visible;
        }
    }

    private void OnShowApiKey(object sender, RoutedEventArgs e)
    {
        if (ShowApiKeyCheck.IsChecked == true)
        {
            ApiKeyText.Text = ApiKeyInput.Password;
            ApiKeyText.Visibility = Visibility.Visible;
            ApiKeyInput.Visibility = Visibility.Collapsed;
        }
        else
        {
            ApiKeyInput.Password = ApiKeyText.Text;
            ApiKeyText.Visibility = Visibility.Collapsed;
            ApiKeyInput.Visibility = Visibility.Visible;
        }
    }

    private async void OnTestConnection(object sender, RoutedEventArgs e)
    {
        TestStatusText.Text = "Testing…";
        TestStatusText.Foreground = System.Windows.Media.Brushes.Goldenrod;
        (bool ok, string message) = await ConfigParser.TestConnection(
            NormalizeServerUrl(ServerUrlBox.Text), UsernameBox.Text, PasswordValue());
        TestStatusText.Text = message;
        TestStatusText.Foreground = ok ? System.Windows.Media.Brushes.Green : System.Windows.Media.Brushes.Red;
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

    private void OnCancel(object sender, RoutedEventArgs e) => Close();

    private void OnSave(object sender, RoutedEventArgs e)
    {
        string serverUrl = NormalizeServerUrl(ServerUrlBox.Text);
        string username = UsernameBox.Text.Trim();
        string password = PasswordValue();
        // A password is required unless the config already carries one we could
        // not decrypt (e.g. the config moved between machines): that token is
        // kept as-is rather than erased.
        if (serverUrl.Length == 0 || username.Length == 0 ||
            (password.Length == 0 && _passwordStored.Length == 0))
        {
            MessageBox.Show(this,
                "Server URL, Username, and Password are required.",
                "Missing required fields",
                MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        var lines = new List<string>();
        void Add(string key, string value) => lines.Add($"    {key}: {value},");

        Add("serverUrl", $"'{ConfigParser.EscapeConfigValue(serverUrl)}'");
        Add("username", $"'{ConfigParser.EscapeConfigValue(username)}'");
        Add("password", SecretValue(password, _passwordPlain, _passwordStored));

        string apiKey = ApiKeyValue();
        if (apiKey.Length > 0 || _apiKeyStored.Length > 0)
        {
            Add("apiKey", SecretValue(apiKey, _apiKeyPlain, _apiKeyStored));
        }

        string mpvPath = MpvPathBox.Text.Trim();
        Add("mpvPath", $"'{ConfigParser.EscapeConfigValue(mpvPath.Length == 0 ? ConfigParser.DefaultMpvPath : mpvPath)}'");
        Add("deviceName", $"'{ConfigParser.EscapeConfigValue(DeviceNameBox.Text.Trim())}'");

        if (DeviceIdBox.Text.Trim().Length > 0)
        {
            Add("deviceId", $"'{ConfigParser.EscapeConfigValue(DeviceIdBox.Text.Trim())}'");
        }
        if (IpcSocketBox.Text.Trim().Length > 0)
        {
            Add("ipcSocketPath", $"'{ConfigParser.EscapeConfigValue(IpcSocketBox.Text.Trim())}'");
        }
        string flagsLiteral = MpvFlagsLiteral(MpvFlagsBox.Text);
        if (flagsLiteral.Length > 0)
        {
            Add("mpvFlags", flagsLiteral);
        }

        Add("fullscreen", Bool(FullscreenCheck.IsChecked));
        Add("autoClose", Bool(AutoCloseCheck.IsChecked));
        Add("headless", Bool(HeadlessCheck.IsChecked));
        Add("autoSkipIntros", Bool(AutoSkipRadio.IsChecked));
        Add("disableSkipIntro", Bool(SkipOffRadio.IsChecked));
        Add("verbose", Bool(VerboseCheck.IsChecked));
        Add("wsPresenceSocket", Bool(PresenceCheck.IsChecked));

        try
        {
            ConfigParser.SaveManagedConfig(ManagedKeys.ToList(), lines);
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, $"Failed to save config: {ex.Message}", "Failed to save config",
                MessageBoxButton.OK, MessageBoxImage.Error);
            return;
        }

        Startup.SetEnabled(StartupCheck.IsChecked == true);
        SaveCompleted?.Invoke();
        Close();
    }

    // ---- helpers ----

    private string PasswordValue() =>
        ShowPasswordCheck.IsChecked == true ? PasswordText.Text : PasswordInput.Password;

    private string ApiKeyValue() =>
        ShowApiKeyCheck.IsChecked == true ? ApiKeyText.Text : ApiKeyInput.Password;

    /// <summary>
    /// Secret round-trip rule: an unchanged field re-emits the stored value
    /// (token included) instead of re-encrypting, and an empty field keeps the
    /// stored value rather than erasing it (covers undecryptable tokens on a
    /// different machine). Changed values encrypt fresh.
    /// </summary>
    private static string SecretValue(string fieldValue, string loadedPlain, string stored)
    {
        if (fieldValue.Length == 0)
        {
            return stored.Length > 0 ? $"'{ConfigParser.EscapeConfigValue(Fernet.NormalizeToken(stored))}'" : "''";
        }
        if (fieldValue == loadedPlain && stored.Length > 0)
        {
            return $"'{ConfigParser.EscapeConfigValue(Fernet.NormalizeToken(stored))}'";
        }
        return $"'{ConfigParser.EscapeConfigValue(Fernet.Encrypt(fieldValue))}'";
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

    private static string Bool(bool? value) => value == true ? "true" : "false";

    private static string MpvFlagsLiteral(string raw)
    {
        var parts = raw.Split(',').Select(p => p.Trim()).Where(p => p.Length > 0).ToList();
        if (parts.Count <= 1)
        {
            parts = raw.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).ToList();
        }
        if (parts.Count == 0)
        {
            return "";
        }
        return "[" + string.Join(", ", parts.Select(p => $"'{ConfigParser.EscapeConfigValue(p)}'")) + "]";
    }
}
