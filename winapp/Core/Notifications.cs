namespace JellyfinMpvPlay.Core;

/// <summary>
/// Toast notifications via the tray icon's balloon API. On Windows 10 and 11
/// this renders as a toast and lands in Action Center. Only two triggers exist,
/// matching macOS and Linux: error lines (throttled in NodeProcessManager) and
/// the Connected notification.
/// </summary>
public sealed class NotificationManager
{
    private System.Windows.Forms.NotifyIcon? _icon;

    public void Attach(System.Windows.Forms.NotifyIcon icon) => _icon = icon;

    public void Show(string title, string message)
    {
        try
        {
            _icon?.ShowBalloonTip(5000, title, message, System.Windows.Forms.ToolTipIcon.Info);
        }
        catch
        {
            // Notifications must never break the app.
        }
    }
}
