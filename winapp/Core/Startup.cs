using Microsoft.Win32;

namespace JellyfinMpvPlay.Core;

/// <summary>Start with Windows via the HKCU Run key. No admin rights needed.</summary>
public static class Startup
{
    private const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RunValueName = "JellyfinMpvPlay";

    public static bool IsEnabled()
    {
        try
        {
            using RegistryKey? key = Registry.CurrentUser.OpenSubKey(RunKeyPath);
            return key?.GetValue(RunValueName) != null;
        }
        catch
        {
            return false;
        }
    }

    public static void SetEnabled(bool enable)
    {
        try
        {
            using RegistryKey key = Registry.CurrentUser.CreateSubKey(RunKeyPath);
            if (enable)
            {
                key.SetValue(RunValueName, $"\"{Environment.ProcessPath}\"");
            }
            else
            {
                key.DeleteValue(RunValueName, throwOnMissingValue: false);
            }
        }
        catch
        {
            // Registry can fail under policy; the checkbox reverts on reopen.
        }
    }

    /// <summary>Point an existing autostart entry at the running exe. An upgrade
    /// from portable to installed (or a moved install folder) leaves the Run key
    /// naming the old copy, and nothing else ever corrects it. The copy you run
    /// owns autostart, matching what SetEnabled(true) writes.</summary>
    public static void RepairPath()
    {
        try
        {
            using RegistryKey key = Registry.CurrentUser.CreateSubKey(RunKeyPath);
            object? value = key.GetValue(RunValueName);
            if (value == null)
            {
                return; // feature is off; leave it off
            }
            string current = $"\"{Environment.ProcessPath}\"";
            if (!string.Equals(value as string, current, StringComparison.OrdinalIgnoreCase))
            {
                key.SetValue(RunValueName, current);
            }
        }
        catch
        {
            // Registry can fail under policy; the old path keeps working.
        }
    }
}
