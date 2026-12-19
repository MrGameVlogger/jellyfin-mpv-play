import Foundation
import CommonCrypto

enum ConfigParser {

    // MARK: - Sensitive value encryption (Fernet)

    // macOS flaps between the short hostname and its .local mDNS form across
    // boots/network states, silently changing the key (found by the v1.19.2
    // release smoke). Every form is tried on decrypt and the short form is
    // canonical for new secrets - same rule as shim.js, pinned for parity.
    private static func hostnameForms() -> [String] {
        var hostnameBuf = [CChar](repeating: 0, count: 256)
        gethostname(&hostnameBuf, hostnameBuf.count)
        let host = String(cString: hostnameBuf)
        let short = host.hasSuffix(".local") ? String(host.dropLast(6)) : host
        let forms = [host, short, short + ".local"]
        var seen = Set<String>()
        return forms.filter { seen.insert($0).inserted }
    }

    /// The short hostname - canonical for new secrets.
    private static func canonicalHost() -> String {
        let forms = hostnameForms()
        return forms.first { !$0.hasSuffix(".local") } ?? forms[0]
    }

    /// Derive a 32-byte Fernet key from machine identity using PBKDF2.
    /// Matches linuxapp/src/config_parser.py and shim.js.
    private static func deriveFernetKey(_ host: String) -> Data {
        let username = NSUserName()
        let material = "\(host):\(username):jf-mpv-play"
        let salt = "jf-mpv-play-config-key-v1"
        var derived = Data(count: 32)
        let materialData = material.data(using: .utf8)!
        let saltData = salt.data(using: .utf8)!
        derived.withUnsafeMutableBytes { derivedPtr in
            _ = CCKeyDerivationPBKDF(
                CCPBKDFAlgorithm(kCCPBKDF2),
                materialData.withUnsafeBytes { $0.bindMemory(to: Int8.self).baseAddress },
                materialData.count,
                saltData.withUnsafeBytes { $0.bindMemory(to: UInt8.self).baseAddress },
                saltData.count,
                CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
                390000,
                derivedPtr.bindMemory(to: UInt8.self).baseAddress,
                32
            )
        }
        return derived
    }

    /// Encrypt a sensitive string for storage in config.js using Fernet
    /// (AES-128-CBC + HMAC-SHA256). Returns "enc:base64token", or nil when
    /// the encryption fails so callers never write an empty or garbage secret.
    static func encryptValue(_ plaintext: String) -> String? {
        if plaintext.isEmpty { return plaintext }
        // Canonical form: the short hostname, so tokens do not depend on the
        // mDNS flap (not forms[1] - dedup shifts positions when host == short).
        let key = deriveFernetKey(canonicalHost())
        let signingKey = key.prefix(16)
        let encryptionKey = key.suffix(16)

        let plaintextData = plaintext.data(using: .utf8)!
        let iv = randomBytes(16)

        // AES-128-CBC encrypt
        guard let ciphertext = aesCbcEncrypt(plaintextData, key: Data(encryptionKey), iv: iv)
        else { return nil }

        // Build Fernet payload: version || timestamp || iv || ciphertext
        var payload = Data([0x80])
        var timestamp = UInt64(Date().timeIntervalSince1970).bigEndian
        payload.append(Data(bytes: &timestamp, count: 8))
        payload.append(iv)
        payload.append(ciphertext)

        // HMAC-SHA256 over payload
        let hmacTag = hmacSha256(payload, key: Data(signingKey))

        // Fernet token: base64url(payload || hmac)
        var token = payload
        token.append(hmacTag)
        let b64 = token.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
        return "enc:" + b64
    }

    /// Decrypts an enc: value for display. Returns nil on any failure (wrong
    /// key, tampered token, malformed body), matching winapp/Core/Fernet.cs.
    /// Plaintext values pass through unchanged for backward compatibility.
    static func decryptValue(_ value: String) -> String? {
        if !value.hasPrefix("enc:") { return value }
        var body = String(value.dropFirst(4))
        // Heal doubled prefixes from early winapp builds (same rule as shim.js).
        while body.hasPrefix("enc:") { body = String(body.dropFirst(4)) }
        guard let token = Data(base64Encoded: body
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
            .padding(toLength: (body.count + 3) / 4 * 4, withPad: "=", startingAt: 0)),
              token.count >= 57, token.first == 0x80 else { return nil }

        let payload = token.prefix(token.count - 32)
        let tag = token.suffix(32)
        // The HMAC selects the right hostname form: a token written before a
        // flap verifies under only one of them.
        for host in hostnameForms() {
            let key = deriveFernetKey(host)
            let signingKey = key.prefix(16)
            let encryptionKey = key.suffix(16)
            let expected = hmacSha256(payload, key: Data(signingKey))
            guard constantTimeEqual(tag, expected) else { continue }
            let iv = payload.subdata(in: 9..<25)
            let ciphertext = payload.subdata(in: 25..<payload.count)
            guard let plaintext = aesCbcDecrypt(ciphertext, key: Data(encryptionKey), iv: iv)
            else { return nil }
            return String(data: plaintext, encoding: .utf8)
        }
        return nil
    }

    // MARK: - Crypto helpers

    private static func randomBytes(_ count: Int) -> Data {
        var data = Data(count: count)
        let status = data.withUnsafeMutableBytes { ptr in
            SecRandomCopyBytes(kSecRandomDefault, count, ptr.baseAddress!)
        }
        // A failed entropy read must not silently yield a zero IV.
        precondition(status == errSecSuccess, "SecRandomCopyBytes failed")
        return data
    }

    private static func aesCbcEncrypt(_ data: Data, key: Data, iv: Data) -> Data? {
        let bufferSize = data.count + kCCBlockSizeAES128
        var buffer = Data(count: bufferSize)
        var numBytesEncrypted = 0
        var status = CCCryptorStatus(kCCSuccess)
        buffer.withUnsafeMutableBytes { bufferPtr in
            data.withUnsafeBytes { dataPtr in
                key.withUnsafeBytes { keyPtr in
                    iv.withUnsafeBytes { ivPtr in
                        status = CCCrypt(
                            CCOperation(kCCEncrypt),
                            CCAlgorithm(kCCAlgorithmAES),
                            CCOptions(kCCOptionPKCS7Padding),
                            keyPtr.baseAddress, key.count,
                            ivPtr.baseAddress,
                            dataPtr.baseAddress, data.count,
                            bufferPtr.baseAddress, bufferSize,
                            &numBytesEncrypted
                        )
                    }
                }
            }
        }
        // A failed encrypt must not silently store garbage or empty ciphertext.
        guard status == CCCryptorStatus(kCCSuccess) else { return nil }
        return buffer.prefix(numBytesEncrypted)
    }

    private static func aesCbcDecrypt(_ data: Data, key: Data, iv: Data) -> Data? {
        // AES-CBC input must be block-aligned. Reject up front: single-shot
        // CCCrypt on unaligned input returns SUCCESS with uninitialized tail
        // bytes (observed: the garbage tail varied per build), so the status
        // check alone cannot catch it and the call must never see such data.
        // An empty result is legal - an empty secret round-trips as 0 bytes.
        guard data.count % kCCBlockSizeAES128 == 0 else { return nil }
        let bufferSize = data.count + kCCBlockSizeAES128
        var buffer = Data(count: bufferSize)
        var numBytesDecrypted = 0
        var status = CCCryptorStatus(kCCSuccess)
        buffer.withUnsafeMutableBytes { bufferPtr in
            data.withUnsafeBytes { dataPtr in
                key.withUnsafeBytes { keyPtr in
                    iv.withUnsafeBytes { ivPtr in
                        status = CCCrypt(
                            CCOperation(kCCDecrypt),
                            CCAlgorithm(kCCAlgorithmAES),
                            CCOptions(kCCOptionPKCS7Padding),
                            keyPtr.baseAddress, key.count,
                            ivPtr.baseAddress,
                            dataPtr.baseAddress, data.count,
                            bufferPtr.baseAddress, bufferSize,
                            &numBytesDecrypted
                        )
                    }
                }
            }
        }
        guard status == CCCryptorStatus(kCCSuccess) else { return nil }
        return buffer.prefix(numBytesDecrypted)
    }

    private static func constantTimeEqual(_ a: Data, _ b: Data) -> Bool {
        guard a.count == b.count else { return false }
        var diff: UInt8 = 0
        for (x, y) in zip(a, b) { diff |= x ^ y }
        return diff == 0
    }

    private static func hmacSha256(_ data: Data, key: Data) -> Data {
        var result = Data(count: Int(CC_SHA256_DIGEST_LENGTH))
        data.withUnsafeBytes { dataPtr in
            key.withUnsafeBytes { keyPtr in
                result.withUnsafeMutableBytes { resultPtr in
                    CCHmac(
                        CCHmacAlgorithm(kCCHmacAlgSHA256),
                        keyPtr.baseAddress, key.count,
                        dataPtr.baseAddress, data.count,
                        resultPtr.baseAddress
                    )
                }
            }
        }
        return result
    }
    // Internal (not private) so tests/support/strip-driver can exercise it.
    static func stripComments(from content: String) -> String {
        // Quote-aware: a value like 'a // b' must survive. A // only opens a
        // comment outside quotes and when preceded by whitespace or at line
        // start, so unquoted URLs like https://example.com survive too.
        return content.components(separatedBy: .newlines)
            .map { line -> String in
                var out = ""
                var quote: Character? = nil
                let chars = Array(line)
                var i = 0
                while i < chars.count {
                    let ch = chars[i]
                    if let q = quote {
                        out.append(ch)
                        if ch == "\\", i + 1 < chars.count {
                            out.append(chars[i + 1])
                            i += 2
                            continue
                        }
                        if ch == q { quote = nil }
                        i += 1
                        continue
                    }
                    if ch == "'" || ch == "\"" {
                        quote = ch
                        out.append(ch)
                        i += 1
                        continue
                    }
                    if ch == "/", i + 1 < chars.count, chars[i + 1] == "/",
                       i == 0 || chars[i - 1].isWhitespace {
                        break
                    }
                    out.append(ch)
                    i += 1
                }
                return out
            }
            .joined(separator: "\n")
    }

    // Formats one item for the comma-separated settings field. Any item
    // containing the separator (,), a quote (' or "), a control character,
    // or edge spaces is wrapped in single quotes and backslash-escaped
    // (escapeConfigValue) so splitConfigArray returns the original item.
    // Bare output is reserved for items the splitter cannot misread: a quote
    // anywhere in a bare item opens quoting mid-item and merges or shreds its
    // neighbors. The old "#496: a quote in the middle stays bare" contract was
    // asymmetric with the splitter and corrupted quotes; quotes now force the
    // wrapped form.
    static func quoteForField(_ value: String) -> String {
        if value.contains(",") || value.contains("'") || value.contains("\"")
            || value != value.trimmingCharacters(in: .whitespaces)
            || value.contains("\n") || value.contains("\r") || value.contains("\t") {
            return "'" + escapeConfigValue(value) + "'"
        }
        return value
    }

    // Splits the comma-separated field back into items (inverse of the
    // extract join). Commas inside quotes never split; one layer of matching
    // edge quotes is unescaped and removed; bare items are kept as typed.
    // Inside quotes a backslash escape pair (the extractor regex's \\.) is
    // consumed as a unit, exactly like the extractor's quoted-item regex, so
    // an escaped quote cannot close the item. A flag may contain spaces.
    static func splitConfigArray(_ text: String) -> [String] {
        var tokens: [String] = []
        var cur = ""
        var quote: Character? = nil
        let chars = Array(text)
        var i = 0
        while i < chars.count {
            let ch = chars[i]
            if let q = quote {
                if ch == "\\", i + 1 < chars.count {
                    cur.append(ch)
                    cur.append(chars[i + 1])
                    i += 2
                    continue
                }
                if ch == q { quote = nil }
                cur.append(ch)
                i += 1
                continue
            }
            if ch == "'" || ch == "\"" {
                quote = ch
                cur.append(ch)
                i += 1
                continue
            }
            if ch == "," {
                tokens.append(cur)
                cur = ""
                i += 1
                continue
            }
            cur.append(ch)
            i += 1
        }
        tokens.append(cur)

        var items: [String] = []
        for token in tokens {
            let t = token.trimmingCharacters(in: .whitespaces)
            let chars = Array(t)
            if chars.count >= 2 && chars[0] == chars[chars.count - 1] && (chars[0] == "'" || chars[0] == "\"") {
                items.append(unescapeConfigValue(String(t.dropFirst().dropLast())))
            } else if !t.isEmpty {
                items.append(t)
            }
        }
        return items
    }

    // Per-character true where text is OUTSIDE a string literal. Anchor
    // scanning must not see key mentions inside values ('see v: 1' must not
    // shadow the real v: key) - same quote machine as stripComments.
    private static func outsideQuoteMask(_ text: String) -> [Bool] {
        let chars = Array(text)
        var mask = [Bool](repeating: true, count: chars.count)
        var quote: Character? = nil
        var i = 0
        while i < chars.count {
            let ch = chars[i]
            if let q = quote {
                mask[i] = false
                if ch == "\\", i + 1 < chars.count {
                    mask[i + 1] = false
                    i += 2
                    continue
                }
                if ch == q { quote = nil }
                i += 1
                continue
            }
            if ch == "'" || ch == "\"" {
                quote = ch
                mask[i] = false
            }
            i += 1
        }
        return mask
    }

    static func extractValue(from content: String, key: String) -> String {
        let stripped = stripComments(from: content)
        let escapedKey = NSRegularExpression.escapedPattern(for: key)
        // Word boundary so key "deviceId" does not match "mydeviceId"
        let anchored = "(?<![A-Za-z0-9_])\(escapedKey):"
        // LAST anchor wins: the config is a JS object literal where a later key
        // overwrites an earlier one, so the UI must show what the shim reads.
        // The value forms below then parse only that occurrence's line (values
        // are single-line in every writer).
        var rest = ""
        if let anchorRegex = try? NSRegularExpression(pattern: anchored) {
            let whole = NSRange(stripped.startIndex..., in: stripped)
            let mask = outsideQuoteMask(stripped)
            // Anchors inside string literals are ignored (a key mention in a
            // later value must not shadow the real key); the value must start
            // on the key's own line (every writer emits one line per key).
            let matches = anchorRegex.matches(in: stripped, range: whole)
                .filter { $0.range.location < mask.count && mask[$0.range.location] }
            if let last = matches.last {
                let tailStart = last.range.upperBound
                let tailText = String(stripped[Range(NSRange(location: tailStart, length: whole.length - tailStart), in: stripped)!])
                rest = String(tailText.prefix(while: { $0 != "\n" }))
            } else {
                return ""
            }
        }
        let scanRange = NSRange(location: 0, length: (rest as NSString).length)
        // Match: key: ['a', 'b'] or key: ["a", "b"] (string arrays) -> "a, b"
        // Every value form is anchored at the start of the tail: an unanchored
        // firstMatch scans the whole value and grabs number fragments out of
        // URLs (v: https://host2:8096 extracted "2" - mirror-proven).
        let arrayPattern = "^\\s*\\[([^\\]]*)\\]"
        if let regex = try? NSRegularExpression(pattern: arrayPattern),
           let match = regex.firstMatch(in: rest, range: scanRange),
           let range = Range(match.range(at: 1), in: rest) {
            let inner = String(rest[range])
            // Quote-matched body: an escape pair or any non-backslash char
            // (a raw " is legal inside '...' and vice versa), closed by the
            // SAME quote, so escaped and raw quotes round-trip alike.
            let itemPattern = "(['\"])((?:\\\\.|[^\\\\])*?)\\1"
            var items: [String] = []
            if let itemRegex = try? NSRegularExpression(pattern: itemPattern) {
                for m in itemRegex.matches(in: inner, range: NSRange(inner.startIndex..., in: inner)) {
                    if let r = Range(m.range(at: 2), in: inner) {
                        items.append(unescapeConfigValue(String(inner[r])))
                    }
                }
            }
            return items.map(quoteForField).joined(separator: ", ")
        }
        // Match: key: 'value' or key: "value" (quoted strings)
        let quotedPattern = "^\\s*(['\"])((?:\\\\.|[^\\\\])*?)\\1"
        if let regex = try? NSRegularExpression(pattern: quotedPattern),
           let match = regex.firstMatch(in: rest, range: scanRange),
           let range = Range(match.range(at: 2), in: rest) {
            return unescapeConfigValue(String(rest[range]))
        }
        // Match: key: true/false (booleans)
        let boolPattern = "^\\s*(true|false)"
        if let regex = try? NSRegularExpression(pattern: boolPattern),
           let match = regex.firstMatch(in: rest, range: scanRange),
           let range = Range(match.range(at: 1), in: rest) {
            return String(rest[range])
        }
        // Match: key: 123 (numbers)
        let numberPattern = "^\\s*(\\d+)"
        if let regex = try? NSRegularExpression(pattern: numberPattern),
           let match = regex.firstMatch(in: rest, range: scanRange),
           let range = Range(match.range(at: 1), in: rest) {
            return String(rest[range])
        }
        // Match: key: https://... (bare URLs). Hand-edited configs write these
        // unquoted; the comment stripper preserves them, so extraction must too.
        let urlPattern = "^\\s*([A-Za-z][A-Za-z0-9+.-]*://\\S*)"
        if let regex = try? NSRegularExpression(pattern: urlPattern),
           let match = regex.firstMatch(in: rest, range: scanRange),
           let range = Range(match.range(at: 1), in: rest) {
            return String(rest[range]).trimmingCharacters(in: CharacterSet(charactersIn: ","))
        }
        return ""
    }

    private static func unescapeConfigValue(_ value: String) -> String {
        var result = value
        result = result.replacingOccurrences(of: "\\\\", with: "\u{0000}")
        result = result.replacingOccurrences(of: "\\'", with: "'")
        result = result.replacingOccurrences(of: "\\\"", with: "\"")
        result = result.replacingOccurrences(of: "\\n", with: "\n")
        result = result.replacingOccurrences(of: "\\r", with: "\r")
        result = result.replacingOccurrences(of: "\\t", with: "\t")
        result = result.replacingOccurrences(of: "\u{0000}", with: "\\")
        return result
    }

    static func applicationSupportDir() -> String {
        let paths = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)
        guard let appSupport = paths.first else {
            return NSHomeDirectory() + "/Library/Application Support/JellyfinMpvPlay"
        }
        return appSupport.appendingPathComponent("JellyfinMpvPlay").path
    }

    static func configPath(fileName: String = "config.js") -> String {
        return applicationSupportDir() + "/\(fileName)"
    }

    static func selectedConfigFileName() -> String {
        return UserDefaults.standard.string(forKey: "selectedConfigFile") ?? "config.js"
    }

    static func loadConfigContent(fileName: String? = nil) -> String? {
        let name = fileName ?? selectedConfigFileName()
        return try? String(contentsOfFile: configPath(fileName: name), encoding: .utf8)
    }

    // Same default as shim.js: $XDG_RUNTIME_DIR/mpv-ipc.sock when set, else /tmp.
    /// Default IPC socket for the active config. Per-config like the shim's
    /// own default: two configs must never share a socket (the shim's startup
    /// reaper would quit the other config's live mpv).
    static func defaultIpcSocketPath(fileName: String = selectedConfigFileName()) -> String {
        let base = (fileName as NSString).deletingPathExtension
        if let xdg = ProcessInfo.processInfo.environment["XDG_RUNTIME_DIR"], !xdg.isEmpty {
            return xdg + "/mpv-ipc-\(base).sock"
        }
        return "/tmp/mpv-ipc-\(base).sock"
    }

    // Homebrew path matching the CPU architecture, falling back to PATH lookup.
    static func defaultMpvPath() -> String {
        var sysinfo = utsname()
        uname(&sysinfo)
        let machine = String(bytes: Data(bytes: &sysinfo.machine, count: Int(_SYS_NAMELEN)), encoding: .utf8) ?? ""
        return machine.contains("arm64") ? "/opt/homebrew/bin/mpv" : "/usr/local/bin/mpv"
    }

    // Builds config file content from the managed key lines (the ones the UI owns),
    // then passes through every OTHER line of the existing content unchanged —
    // comments, user-added keys, arrays — so saving never silently deletes options.
    // `managedKeys` must list every key the UI controls (whether or not a line is
    // emitted for it) so stale values of those keys are replaced, not duplicated.
    static func buildConfig(managedKeys: [String], managedLines: [String], preservingFrom existing: String?) -> String {
        var out: [String] = ["module.exports = {"]
        out.append(contentsOf: managedLines)
        if let existing = existing {
            let managed = Set(managedKeys)
            for rawLine in existing.components(separatedBy: .newlines) {
                let trimmed = rawLine.trimmingCharacters(in: .whitespaces)
                if trimmed.isEmpty { continue }
                if trimmed.contains("module.exports") { continue }
                if trimmed == "};" || trimmed == "}" { continue }
                if let key = lineKey(trimmed), managed.contains(key) { continue }
                out.append(rawLine)
            }
        }
        out.append("};")
        return out.joined(separator: "\n")
    }

    private static func lineKey(_ trimmedLine: String) -> String? {
        guard let regex = try? NSRegularExpression(pattern: "^([A-Za-z_][A-Za-z0-9_]*):"),
              let match = regex.firstMatch(in: trimmedLine, range: NSRange(trimmedLine.startIndex..., in: trimmedLine)),
              let range = Range(match.range(at: 1), in: trimmedLine) else {
            return nil
        }
        return String(trimmedLine[range])
    }

    static func escapeConfigValue(_ s: String) -> String {
        return s
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "'", with: "\\'")
            .replacingOccurrences(of: "\n", with: "\\n")
            .replacingOccurrences(of: "\r", with: "\\r")
            .replacingOccurrences(of: "\t", with: "\\t")
    }

    static func testConnection(server: String, username: String, password: String, deviceId: String = "test", deviceName: String = "Jellyfin MPV Play", completion: @escaping (Bool, String) -> Void) {
        let trimmedServer = server.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !trimmedServer.isEmpty, !username.isEmpty, !password.isEmpty else {
            completion(false, "Fill in all fields")
            return
        }

        guard let url = URL(string: "\(trimmedServer)/Users/AuthenticateByName"),
              let scheme = url.scheme?.lowercased(),
              (scheme == "http" || scheme == "https") else {
            completion(false, "Invalid URL (use http:// or https://)")
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        request.addValue("application/json", forHTTPHeaderField: "Content-Type")
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0.0"
        let authHeader = "MediaBrowser Client=\"Jellyfin MPV Play\", Device=\"\(deviceName)\", DeviceId=\"\(deviceId)\", Version=\"\(version)\""
        request.addValue(authHeader, forHTTPHeaderField: "Authorization")
        let body: [String: Any] = ["Username": username, "Pw": password]
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)

        URLSession.shared.dataTask(with: request) { data, response, error in
            DispatchQueue.main.async {
                if let error = error {
                    completion(false, "Failed: \(error.localizedDescription)")
                    return
                }
                guard let httpResponse = response as? HTTPURLResponse else {
                    completion(false, "Invalid response")
                    return
                }
                if httpResponse.statusCode == 200 {
                    completion(true, "Connected")
                } else {
                    completion(false, "Failed: HTTP \(httpResponse.statusCode)")
                }
            }
        }.resume()
    }
}
