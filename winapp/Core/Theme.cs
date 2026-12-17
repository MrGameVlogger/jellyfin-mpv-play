using Microsoft.Win32;

namespace JellyfinMpvPlay.Core;

/// <summary>
/// Reads the Windows app theme (Settings > Personalization > Colors), the same
/// detection macapp uses to re-pick its About logo.
/// </summary>
public static class Theme
{
    /// <summary>True when Windows apps are set to dark mode (AppsUseLightTheme == 0).</summary>
    public static bool IsDark
    {
        get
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
    }
}
