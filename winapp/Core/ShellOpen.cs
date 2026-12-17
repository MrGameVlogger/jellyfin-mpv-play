using System.Diagnostics;

namespace JellyfinMpvPlay.Core;

/// <summary>
/// Opens text files in a real editor. Shell-executing them is wrong for
/// config.js: the Windows .js association points at Windows Script Host, which
/// EXECUTES the file and raises a syntax-error dialog instead of editing it.
/// </summary>
public static class ShellOpen
{
    public static void TextFile(string path)
    {
        Process.Start(new ProcessStartInfo
        {
            FileName = "notepad.exe",
            ArgumentList = { path },
        });
    }
}
