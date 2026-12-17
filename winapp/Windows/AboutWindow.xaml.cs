using System.Diagnostics;
using System.Windows;
using JellyfinMpvPlay.Core;
using Microsoft.Win32;

namespace JellyfinMpvPlay.Windows;

public partial class AboutWindow : Window
{
    public AboutWindow()
    {
        InitializeComponent();
        VersionText.Text = $"Version {ConfigParser.PackageVersion}";
        RefreshLogo();
    }

    public void ShowAndFocus()
    {
        RefreshLogo(); // re-pick per theme, like the macOS About window
        Show();
        Activate();
    }

    private void RefreshLogo()
    {
        LogoImage.Source = new System.Windows.Media.Imaging.BitmapImage(
            new Uri($"pack://application:,,,/Assets/{(IsDarkTheme() ? "icon-dark" : "icon-light")}.png"));
    }

    /// <summary>Re-picks the logo per Windows theme, like the macOS About window.</summary>
    private static bool IsDarkTheme()
    {
        try
        {
            using RegistryKey? key = Registry.CurrentUser.OpenSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
            return key?.GetValue("AppsUseLightTheme") is int value && value == 0;
        }
        catch
        {
            return false;
        }
    }

    private static void OpenUrl(string url)
    {
        try
        {
            Process.Start(new ProcessStartInfo { FileName = url, UseShellExecute = true });
        }
        catch
        {
            // No browser association.
        }
    }

    private void OnGitHub(object sender, RoutedEventArgs e) =>
        OpenUrl("https://github.com/MrGameVlogger/jellyfin-mpv-play");

    private void OnJellyfin(object sender, RoutedEventArgs e) =>
        OpenUrl("https://jellyfin.org");

    private void OnMpv(object sender, RoutedEventArgs e) =>
        OpenUrl("https://mpv.io");
}
