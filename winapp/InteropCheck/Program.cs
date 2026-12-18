using JellyfinMpvPlay.Core;

// Console tool for tests/fernet-interop.test.mjs. Proves the C# Fernet
// implementation round-trips against the fernet npm package the shim uses.
//
//   InteropCheck encrypt <plaintext>   -> prints an enc: token
//   InteropCheck decrypt <enc: token>  -> prints the plaintext
//
// The key derives from the live machine identity, exactly like the app.

if (args.Length != 2 && !(args.Length == 1 && args[0] is "extract" or "strip" or "escape" or "split"))
{
    Console.Error.WriteLine("usage: InteropCheck encrypt|decrypt <value> | InteropCheck extract|strip|escape|split");
    return 2;
}

switch (args[0])
{
    case "encrypt":
        Console.Out.Write(Fernet.Encrypt(args[1]));
        return 0;
    case "split":
        // Behavioral check for the field splitter: prints the items one per
        // line (tests/config-parsers.test.mjs).
        Console.Out.Write(string.Join("\n", JellyfinMpvPlay.Core.ConfigParser.SplitConfigArray(Console.In.ReadToEnd())));
        return 0;
    case "extract":
        // Behavioral check for the config parser: reads config text on stdin,
        // prints the value of key "v" (tests/config-parsers.test.mjs).
        Console.Out.Write(JellyfinMpvPlay.Core.ConfigParser.ExtractValue(Console.In.ReadToEnd(), "v"));
        return 0;
    case "strip":
        // Behavioral check for the config parser: prints StripComments of
        // stdin (tests/config-parsers.test.mjs).
        Console.Out.Write(JellyfinMpvPlay.Core.ConfigParser.StripComments(Console.In.ReadToEnd()));
        return 0;
    case "escape":
        // Behavioral check for the config parser: prints EscapeConfigValue of
        // stdin (tests/config-parsers.test.mjs).
        Console.Out.Write(JellyfinMpvPlay.Core.ConfigParser.EscapeConfigValue(Console.In.ReadToEnd()));
        return 0;
    case "decrypt":
        string? plain = Fernet.TryDecrypt(args[1]);
        if (plain == null)
        {
            Console.Error.WriteLine("decrypt failed");
            return 1;
        }
        Console.Out.Write(plain);
        return 0;
    default:
        Console.Error.WriteLine($"unknown mode: {args[0]}");
        return 2;
}
