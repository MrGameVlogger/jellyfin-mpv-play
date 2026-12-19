using System.Security.Cryptography;
using System.Text;

namespace JellyfinMpvPlay.Core;

/// <summary>
/// Fernet-compatible encryption for config secrets (the <c>enc:</c> values).
/// The token format and key derivation are a cross-platform contract shared with
/// shim.js (the fernet npm package), macapp/Sources/ConfigParser.swift,
/// linuxapp/src/config_parser.py, and windows/encrypt-config.js. A change here
/// breaks every config file ever written, so the layout is pinned by
/// tests/fernet-interop.test.mjs.
/// </summary>
public static class Fernet
{
    private const int Iterations = 390_000;
    private const string EncPrefix = "enc:";
    private static readonly byte[] Salt = "jf-mpv-play-config-key-v1"u8.ToArray();

    /// <summary>
    /// Key material: hostname:username:jf-mpv-play. Node reads this as
    /// os.hostname():os.userInfo().username, Python as
    /// socket.gethostname():getpass.getuser().
    /// Dns.GetHostName() (NOT Environment.MachineName) matches os.hostname():
    /// both call gethostname(), while MachineName silently differs on some
    /// systems (e.g. macOS drops the .local suffix). tests/fernet-interop.test.mjs
    /// pins this.
    /// </summary>
    public static string KeyMaterial => KeyMaterialFor(CanonicalHost());

    private static string KeyMaterialFor(string host) =>
        $"{host}:{Environment.UserName}:jf-mpv-play";

    /// <summary>The short hostname: macOS flaps between it and its .local mDNS
    /// form, and new secrets must not depend on which one is current.</summary>
    private static string CanonicalHost()
    {
        string host = System.Net.Dns.GetHostName();
        return host.EndsWith(".local", StringComparison.OrdinalIgnoreCase)
            ? host[..^".local".Length]
            : host;
    }

    /// <summary>Every hostname form a token may have been written under.</summary>
    private static IEnumerable<string> HostForms()
    {
        string host = System.Net.Dns.GetHostName();
        string shortHost = host.EndsWith(".local", StringComparison.OrdinalIgnoreCase)
            ? host[..^".local".Length]
            : host;
        var seen = new HashSet<string>();
        foreach (string f in new[] { host, shortHost, shortHost + ".local" })
        {
            if (seen.Add(f)) yield return f;
        }
    }

    /// <summary>Encrypts a plaintext into an enc: token.</summary>
    public static string Encrypt(string plaintext)
    {
        byte[] key = DeriveKey(KeyMaterial);
        byte[] signingKey = key[..16];
        byte[] encryptionKey = key[16..32];

        byte[] iv = RandomNumberGenerator.GetBytes(16);
        using var aes = Aes.Create();
        aes.Key = encryptionKey;
        aes.IV = iv;
        aes.Mode = CipherMode.CBC;
        aes.Padding = PaddingMode.PKCS7;
        using ICryptoTransform encryptor = aes.CreateEncryptor();
        byte[] plainBytes = Encoding.UTF8.GetBytes(plaintext);
        byte[] ciphertext = encryptor.TransformFinalBlock(plainBytes, 0, plainBytes.Length);

        byte[] payload = new byte[1 + 8 + 16 + ciphertext.Length];
        payload[0] = 0x80; // Fernet version
        WriteBigEndianUInt64(payload, 1, (ulong)DateTimeOffset.UtcNow.ToUnixTimeSeconds());
        iv.CopyTo(payload, 9);
        ciphertext.CopyTo(payload, 25);

        byte[] mac = HMACSHA256.HashData(signingKey, payload);
        byte[] token = new byte[payload.Length + 32];
        payload.CopyTo(token, 0);
        mac.CopyTo(token, payload.Length);

        return EncPrefix + ToBase64Url(token);
    }

    /// <summary>
    /// Decrypts an enc: token. Returns null on any failure (wrong key, wrong
    /// format, tampered token). Plaintext values pass through unchanged, which
    /// keeps old unencrypted configs working.
    /// </summary>
    public static string? TryDecrypt(string value)
    {
        if (!value.StartsWith(EncPrefix, StringComparison.Ordinal))
        {
            return value;
        }

        try
        {
            byte[] token = FromBase64Url(NormalizeToken(value)[EncPrefix.Length..]);
            if (token.Length < 57 || token[0] != 0x80)
            {
                return null;
            }

            byte[] payload = token[..^32];
            byte[] mac = token[^32..];

            // The HMAC under each hostname form selects the right key: a token
            // written before a macOS .local flap verifies under only one of
            // them (same rule as shim.js / Swift / Python).
            foreach (string host in HostForms())
            {
                byte[] key = DeriveKey(KeyMaterialFor(host));
                byte[] signingKey = key[..16];
                byte[] expectedMac = HMACSHA256.HashData(signingKey, payload);
                if (!CryptographicOperations.FixedTimeEquals(mac, expectedMac))
                {
                    continue;
                }

                byte[] encryptionKey = key[16..32];
                byte[] iv = payload[9..25];
                byte[] ciphertext = payload[25..];
                using var aes = Aes.Create();
                aes.Key = encryptionKey;
                aes.IV = iv;
                aes.Mode = CipherMode.CBC;
                aes.Padding = PaddingMode.PKCS7;
                using ICryptoTransform decryptor = aes.CreateDecryptor();
                byte[] plaintext = decryptor.TransformFinalBlock(ciphertext, 0, ciphertext.Length);
                return Encoding.UTF8.GetString(plaintext);
            }
            return null;
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException)
        {
            // Wrong key, tampered token, or a malformed body (e.g. a doubled
            // enc: prefix written by an early winapp build). The contract is
            // null on any failure — never throw into a UI load path.
            return null;
        }
    }

    /// <summary>Decrypts an enc: value; anything else (including undecryptable tokens) is returned unchanged.</summary>
    public static string DecryptOrKeep(string value) => TryDecrypt(value) ?? value;

    /// <summary>
    /// Collapses a token whose enc: prefix was written twice by an early
    /// winapp build back to exactly one prefix. Plain values pass through, so
    /// this is safe to apply to any stored field.
    /// </summary>
    public static string NormalizeToken(string value)
    {
        if (!value.StartsWith(EncPrefix, StringComparison.Ordinal))
        {
            return value;
        }
        string body = value[EncPrefix.Length..];
        while (body.StartsWith(EncPrefix, StringComparison.Ordinal))
        {
            body = body[EncPrefix.Length..];
        }
        return EncPrefix + body;
    }

    private static byte[] DeriveKey(string material) =>
        Rfc2898DeriveBytes.Pbkdf2(
            Encoding.UTF8.GetBytes(material),
            Salt,
            Iterations,
            HashAlgorithmName.SHA256,
            32);

    private static void WriteBigEndianUInt64(byte[] buffer, int offset, ulong value)
    {
        for (int i = 7; i >= 0; i--)
        {
            buffer[offset + i] = (byte)(value & 0xFF);
            value >>= 8;
        }
    }

    // Base64url with padding, matching the other implementations' encoders.
    private static string ToBase64Url(byte[] data) =>
        Convert.ToBase64String(data).Replace('+', '-').Replace('/', '_');

    private static byte[] FromBase64Url(string text)
    {
        string base64 = text.Replace('-', '+').Replace('_', '/');
        // Tolerate unpadded tokens from other encoders.
        return Convert.FromBase64String(base64.PadRight(base64.Length + (4 - base64.Length % 4) % 4, '='));
    }
}
