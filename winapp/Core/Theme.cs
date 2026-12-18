using System.Windows;
using System.Windows.Media;
using Microsoft.Win32;

namespace JellyfinMpvPlay.Core;

/// <summary>
/// Reads the Windows app theme (Settings > Personalization > Colors), the same
/// detection macapp uses to re-pick its About logo, and pins the system-color
/// resources the UI should not take from the OS palette.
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

    /// <summary>
    /// Selection highlights (list items, combo box dropdowns, text selection,
    /// checked and focus states) use the brand accent instead of the Windows
    /// system accent. In dark mode the control-face system colors are pinned
    /// too: check box and radio button parts still paint from them and would
    /// otherwise keep their light system colors on a dark background.
    /// </summary>
    public static void ApplySystemColorOverrides()
    {
        ResourceDictionary resources = Application.Current.Resources;

        resources[SystemColors.HighlightBrushKey] = new SolidColorBrush(Color.FromRgb(0xCC, 0x66, 0x00));
        resources[SystemColors.HighlightTextBrushKey] = Brushes.White;

        // App-theme brushes consumed by the re-templated check box / radio
        // button in App.xaml (needed in both light and dark mode).
        bool dark = IsDark;
        resources["ThemeFaceBrush"] = new SolidColorBrush(dark ? Color.FromRgb(0x2D, 0x2D, 0x2D) : Colors.White);
        resources["ThemeControlBorderBrush"] = new SolidColorBrush(dark ? Color.FromRgb(0x5A, 0x5A, 0x5A) : Color.FromRgb(0x70, 0x70, 0x70));
        resources["ThemeTextBrush"] = new SolidColorBrush(dark ? Color.FromRgb(0xE0, 0xE0, 0xE0) : Color.FromRgb(0x1A, 0x1A, 0x1A));

        if (!IsDark)
        {
            return;
        }

        resources[SystemColors.ControlBrushKey] = new SolidColorBrush(Color.FromRgb(0x2D, 0x2D, 0x2D));
        resources[SystemColors.ControlTextBrushKey] = new SolidColorBrush(Color.FromRgb(0xE0, 0xE0, 0xE0));
        resources[SystemColors.ControlLightBrushKey] = new SolidColorBrush(Color.FromRgb(0x45, 0x45, 0x45));
        resources[SystemColors.ControlLightLightBrushKey] = new SolidColorBrush(Color.FromRgb(0x4F, 0x4F, 0x4F));
        resources[SystemColors.ControlDarkBrushKey] = new SolidColorBrush(Color.FromRgb(0x23, 0x23, 0x23));
        resources[SystemColors.ControlDarkDarkBrushKey] = new SolidColorBrush(Color.FromRgb(0x16, 0x16, 0x16));
        resources[SystemColors.WindowBrushKey] = new SolidColorBrush(Color.FromRgb(0x1E, 0x1E, 0x1E));
        resources[SystemColors.WindowTextBrushKey] = new SolidColorBrush(Color.FromRgb(0xE0, 0xE0, 0xE0));
        resources[SystemColors.GrayTextBrushKey] = new SolidColorBrush(Color.FromRgb(0x7A, 0x7A, 0x7A));
    }
}
