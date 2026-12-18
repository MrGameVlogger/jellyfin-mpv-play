using System.Diagnostics;
using System.Windows;

namespace JellyfinMpvPlay.Windows;

public partial class HelpWindow : Window
{
    public HelpWindow()
    {
        InitializeComponent();
    }

    public void ShowAndFocus()
    {
        Show();
        Activate();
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

    private void OnUpstream(object sender, RoutedEventArgs e) =>
        OpenUrl("https://github.com/JohnGlaus/Jellyfin_mpv_play");

    private void OnMpv(object sender, RoutedEventArgs e) =>
        OpenUrl("https://mpv.io");

    private void OnJellyfin(object sender, RoutedEventArgs e) =>
        OpenUrl("https://jellyfin.org");
}
