using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace JellyfinMpvPlay.Core;

/// <summary>
/// config.js parsing and writing, app paths, and Test Connection.
/// The parsing semantics (comment stripping, value extraction, merge writing)
/// are a port of macapp/Sources/ConfigParser.swift and
/// linuxapp/src/config_parser.py and must stay byte-compatible: all three apps
/// edit the same config.js files.
/// </summary>
public static class ConfigParser
{
    /// <summary>User data directory: %APPDATA%\JellyfinMpvPlay.</summary>
    public static string AppDataDir =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "JellyfinMpvPlay");

    /// <summary>Bundle directory: where the exe (and shim.js) live.</summary>
    public static string BundleDir => AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);

    public static string SettingsPath => Path.Combine(AppDataDir, "settings.json");

    public const string DefaultIpcSocketPath = @"\\.\pipe\mpv-ipc";
    public const string DefaultMpvPath = "mpv";

    private static string? _selectedConfigFile;

    /// <summary>Active config file name (not path), persisted in settings.json.</summary>
    public static string SelectedConfigFileName
    {
        get => _selectedConfigFile ??= ReadSettingsFile();
        set
        {
            _selectedConfigFile = value;
            WriteSettingsFile(value);
        }
    }

    public static string ConfigPath => Path.Combine(AppDataDir, SelectedConfigFileName);

    /// <summary>config.js plus every config.*.js in the app data dir, sorted.</summary>
    public static List<string> ListConfigFiles()
    {
        var files = new List<string> { "config.js" };
        if (Directory.Exists(AppDataDir))
        {
            foreach (string path in Directory.GetFiles(AppDataDir, "config.*.js").OrderBy(p => p, StringComparer.OrdinalIgnoreCase))
            {
                string name = Path.GetFileName(path);
                if (!files.Contains(name, StringComparer.OrdinalIgnoreCase))
                {
                    files.Add(name);
                }
            }
        }
        return files;
    }

    /// <summary>Version from the bundled package.json (the single version source).</summary>
    public static string PackageVersion
    {
        get
        {
            try
            {
                string path = Path.Combine(BundleDir, "package.json");
                using JsonDocument doc = JsonDocument.Parse(File.ReadAllText(path));
                return doc.RootElement.GetProperty("version").GetString() ?? "unknown";
            }
            catch
            {
                return "unknown";
            }
        }
    }

    // ---- parsing ----

    /// <summary>Removes // comments (whole-line and trailing) while preserving URLs.</summary>
    public static string StripComments(string text)
    {
        // Quote-aware: a value like 'a // b' must survive. A // only opens a
        // comment outside quotes and when preceded by whitespace or at line
        // start, so unquoted URLs like https://example.com survive too.
        var result = new List<string>();
        foreach (string line in text.Split('\n'))
        {
            var outLine = new System.Text.StringBuilder();
            char? quote = null;
            for (int i = 0; i < line.Length; i++)
            {
                char ch = line[i];
                if (quote != null)
                {
                    outLine.Append(ch);
                    if (ch == '\\' && i + 1 < line.Length)
                    {
                        outLine.Append(line[i + 1]);
                        i++;
                    }
                    else if (ch == quote)
                    {
                        quote = null;
                    }
                    continue;
                }
                if (ch == '\'' || ch == '"')
                {
                    quote = ch;
                    outLine.Append(ch);
                    continue;
                }
                if (ch == '/' && i + 1 < line.Length && line[i + 1] == '/'
                    && (i == 0 || char.IsWhiteSpace(line[i - 1])))
                {
                    break;
                }
                outLine.Append(ch);
            }
            result.Add(outLine.ToString());
        }
        return string.Join("\n", result);
    }

    /// <summary>Formats one item for the comma-separated settings field.
    /// Any item containing the separator (,), a quote (' or "), a control
    /// character, or edge spaces is wrapped in single quotes and
    /// backslash-escaped (EscapeConfigValue) so SplitConfigArray returns the
    /// original item. Bare output is reserved for items the splitter cannot
    /// misread: a quote anywhere in a bare item opens quoting mid-item and
    /// merges or shreds its neighbors. The old "#496: a quote in the middle
    /// stays bare" contract was asymmetric with the splitter and corrupted
    /// quotes; quotes now force the wrapped form.</summary>
    public static string QuoteForField(string value)
    {
        if (value.Contains(',') || value.Contains('\'') || value.Contains('"')
            || value != value.Trim() || value.IndexOfAny(new[] { '\n', '\r', '\t' }) >= 0)
        {
            return "'" + EscapeConfigValue(value) + "'";
        }
        return value;
    }

    /// <summary>Splits the comma-separated field back into items (inverse of
    /// the extract join). Commas inside quotes never split; one layer of
    /// matching edge quotes is unescaped and removed; bare items are kept as
    /// typed. Inside quotes a backslash escape pair (the extractor regex's
    /// \\.) is consumed as a unit, exactly like the extractor's quoted-item
    /// regex, so an escaped quote cannot close the item. A flag may contain
    /// spaces.</summary>
    public static List<string> SplitConfigArray(string text)
    {
        var tokens = new List<string>();
        var cur = new System.Text.StringBuilder();
        char? quote = null;
        for (int i = 0; i < text.Length; i++)
        {
            char ch = text[i];
            if (quote != null)
            {
                if (ch == '\\' && i + 1 < text.Length)
                {
                    cur.Append(ch);
                    cur.Append(text[i + 1]);
                    i++;
                    continue;
                }
                if (ch == quote) quote = null;
                cur.Append(ch);
                continue;
            }
            if (ch == '\'' || ch == '"')
            {
                quote = ch;
                cur.Append(ch);
                continue;
            }
            if (ch == ',')
            {
                tokens.Add(cur.ToString());
                cur.Clear();
                continue;
            }
            cur.Append(ch);
        }
        tokens.Add(cur.ToString());

        var items = new List<string>();
        foreach (string token in tokens)
        {
            string t = token.Trim();
            if (t.Length >= 2 && t[0] == t[^1] && (t[0] == '\'' || t[0] == '"'))
            {
                items.Add(UnescapeConfigValue(t[1..^1]));
            }
            else if (t.Length > 0)
            {
                items.Add(t);
            }
        }
        return items;
    }

    /// <summary>Per-character true where text is OUTSIDE a string literal.
    /// Anchor scanning must not see key mentions inside values ('see v: 1'
    /// must not shadow the real v: key) - same quote machine as StripComments.</summary>
    private static bool[] OutsideQuoteMask(string text)
    {
        var mask = new bool[text.Length];
        for (int i = 0; i < text.Length; i++) mask[i] = true;
        char? quote = null;
        int j = 0;
        while (j < text.Length)
        {
            char ch = text[j];
            if (quote != null)
            {
                mask[j] = false;
                if (ch == '\\' && j + 1 < text.Length)
                {
                    mask[j + 1] = false;
                    j += 2;
                    continue;
                }
                if (ch == quote) quote = null;
                j += 1;
                continue;
            }
            if (ch == '\'' || ch == '"')
            {
                quote = ch;
                mask[j] = false;
            }
            j += 1;
        }
        return mask;
    }

    /// <summary>Extracts a config value by key. Handles strings, arrays, booleans, numbers, and bare URLs.</summary>
    public static string ExtractValue(string text, string key)
    {
        string stripped = StripComments(text);
        string anchor = @"(?<![A-Za-z0-9_])" + Regex.Escape(key) + @":";
        // LAST anchor wins: the config is a JS object literal where a later key
        // overwrites an earlier one, so the UI must show what the shim reads.
        // Anchors inside string literals are ignored (a key mention in a later
        // value must not shadow the real key), and the value must start on the
        // key's own line (every writer emits one line per key).
        bool[] mask = OutsideQuoteMask(stripped);
        MatchCollection found = Regex.Matches(stripped, anchor);
        Match? last = null;
        foreach (Match cand in found)
        {
            if (mask[cand.Index]) last = cand;
        }
        if (last == null)
        {
            return "";
        }
        string tailAll = stripped.Substring(last.Index + last.Length);
        string tail = tailAll.Split('\n')[0];
        Match m = Regex.Match(tail, @"\s*(.*)");
        string rest = m.Success ? m.Groups[1].Value.Trim() : "";

        Match arr = Regex.Match(rest, @"^\[(.*?)\]");
        if (arr.Success)
        {
            var items = Regex.Matches(arr.Groups[1].Value, @"(['""])((?:\\.|[^\\])*?)\1")
                .Select(x => UnescapeConfigValue(x.Groups[2].Value));
            return string.Join(", ", items.Select(QuoteForField));
        }

        Match str = Regex.Match(rest, @"^(['""])((?:\\.|[^\\])*?)\1");
        if (str.Success)
        {
            return UnescapeConfigValue(str.Groups[2].Value);
        }

        if (rest.StartsWith("true", StringComparison.Ordinal))
        {
            return "true";
        }
        if (rest.StartsWith("false", StringComparison.Ordinal))
        {
            return "false";
        }

        Match num = Regex.Match(rest, @"^(\d+)");
        if (num.Success)
        {
            return num.Groups[1].Value;
        }

        // Bare URL (hand-edited configs write these unquoted; the comment
        // stripper preserves them, so extraction must too).
        Match url = Regex.Match(rest, @"^[A-Za-z][A-Za-z0-9+.-]*://\S*");
        return url.Success ? url.Value.TrimEnd(',') : "";
    }

    private static string UnescapeConfigValue(string s)
    {
        // Single left-to-right scan. The old replace order decoded \n before \\,
        // so an escaped backslash followed by n (a literal \n in the value) came
        // back as a newline. Unknown escapes (\x) pass through with their backslash.
        var result = new System.Text.StringBuilder(s.Length);
        for (int i = 0; i < s.Length; i++)
        {
            if (s[i] == '\\' && i + 1 < s.Length)
            {
                char? decoded = s[i + 1] switch
                {
                    'n' => '\n',
                    'r' => '\r',
                    't' => '\t',
                    '\'' => '\'',
                    '"' => '"',
                    '\\' => '\\',
                    _ => null,
                };
                if (decoded != null)
                {
                    result.Append(decoded.Value);
                    i++;
                    continue;
                }
            }
            result.Append(s[i]);
        }
        return result.ToString();
    }

    /// <summary>Escapes a value for a single-quoted JS string literal.</summary>
    public static string EscapeConfigValue(string s)
    {
        s = s.Replace("\\", "\\\\");
        s = s.Replace("'", "\\'");
        s = s.Replace("\n", "\\n");
        s = s.Replace("\r", "\\r");
        s = s.Replace("\t", "\\t");
        return s;
    }

    /// <summary>Returns the config key for a line like '    serverUrl: ...' or null.</summary>
    private static string? LineKey(string line)
    {
        Match m = Regex.Match(line.Trim(), @"^([A-Za-z_][A-Za-z0-9_]*):");
        return m.Success ? m.Groups[1].Value : null;
    }

    /// <summary>
    /// Builds a config.js body, preserving unmanaged lines and comments.
    /// managedKeys are the keys the UI owns; managedLines are the lines to emit
    /// for them (4-space indent, trailing comma). Keys left empty are simply
    /// omitted so the shim default applies.
    /// </summary>
    public static string BuildConfig(ICollection<string> managedKeys, List<string> managedLines, string? existing)
    {
        var output = new List<string> { "module.exports = {" };
        output.AddRange(managedLines);
        if (existing != null)
        {
            var managed = new HashSet<string>(managedKeys, StringComparer.Ordinal);
            foreach (string rawLine in existing.Split('\n'))
            {
                string trimmed = rawLine.Trim();
                if (trimmed.Length == 0 || trimmed.Contains("module.exports") || trimmed is "};" or "}")
                {
                    continue;
                }
                string? key = LineKey(trimmed);
                if (key != null && managed.Contains(key))
                {
                    continue;
                }
                output.Add(rawLine);
            }
        }
        output.Add("};");
        return string.Join("\n", output) + "\n";
    }

    /// <summary>Writes config text to a config file (atomic replace).</summary>
    public static void WriteConfigFile(string path, string content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        string tmp = path + ".tmp";
        File.WriteAllText(tmp, content, new UTF8Encoding(false));
        File.Move(tmp, path, overwrite: true);
    }

    /// <summary>
    /// Merges managed lines into the active config file, preserving comments and
    /// user keys. Empty values must simply not be in managedLines.
    /// </summary>
    public static void SaveManagedConfig(List<string> managedKeys, List<string> managedLines)
    {
        string? existing = File.Exists(ConfigPath) ? File.ReadAllText(ConfigPath) : null;
        WriteConfigFile(ConfigPath, BuildConfig(managedKeys, managedLines, existing));
    }

    // ---- Test Connection ----

    /// <summary>
    /// POSTs /Users/AuthenticateByName like the shim does. Returns
    /// (true, "Connected") on success or (false, reason).
    /// </summary>
    public static async Task<(bool Ok, string Message)> TestConnection(
        string serverUrl, string username, string password,
        string deviceId = "test-device", string deviceName = "Setup")
    {
        if (string.IsNullOrWhiteSpace(serverUrl) || string.IsNullOrWhiteSpace(username) || string.IsNullOrWhiteSpace(password))
        {
            return (false, "Fill in all fields");
        }

        string url = serverUrl.Trim().TrimEnd('/');
        if (!url.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
            !url.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            return (false, "Invalid URL (use http:// or https://)");
        }

        try
        {
            using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
            using var request = new HttpRequestMessage(HttpMethod.Post, $"{url}/Users/AuthenticateByName");
            request.Headers.TryAddWithoutValidation(
                "Authorization",
                $"MediaBrowser Client=\"Jellyfin MPV Play\", Device=\"{deviceName}\", DeviceId=\"{deviceId}\", Version=\"{PackageVersion}\"");
            request.Content = new StringContent(
                JsonSerializer.Serialize(new { Username = username, Pw = password }),
                Encoding.UTF8,
                "application/json");

            using HttpResponseMessage response = await client.SendAsync(request);
            return response.IsSuccessStatusCode
                ? (true, "Connected")
                : (false, $"Failed: HTTP {(int)response.StatusCode}");
        }
        catch (Exception ex)
        {
            return (false, $"Failed: {ex.Message}");
        }
    }

    // ---- settings.json ----

    private static string ReadSettingsFile()
    {
        try
        {
            using JsonDocument doc = JsonDocument.Parse(File.ReadAllText(SettingsPath));
            string? name = doc.RootElement.GetProperty("selectedConfigFile").GetString();
            if (!string.IsNullOrWhiteSpace(name))
            {
                return name;
            }
        }
        catch
        {
            // Missing or malformed settings.json: fall through to the default.
        }
        return "config.js";
    }

    private static void WriteSettingsFile(string name)
    {
        try
        {
            Directory.CreateDirectory(AppDataDir);
            File.WriteAllText(SettingsPath, JsonSerializer.Serialize(new { selectedConfigFile = name }));
        }
        catch
        {
            // Persisting the selection is best-effort; the default survives.
        }
    }
}
