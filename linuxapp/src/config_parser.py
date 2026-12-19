"""Config.js parsing, writing, and path utilities.
Port of macapp/Sources/ConfigParser.swift for Linux/GTK.
"""

import os
import re
import json
import base64
import hashlib
import socket
import getpass
import urllib.request
import urllib.error

from typing import Optional

APP_NAME = "JellyfinMpvPlay"


# ── Sensitive value encryption ─────────────────────────────────────────
# Passwords and API keys are encrypted with Fernet (AES-128-CBC + HMAC)
# before being written to config.js. The key is derived from machine
# identity (SHA-256 of hostname:username). This protects against casual
# filesystem access (backups, other users). Use full-disk encryption for
# real protection against an attacker with physical access.


def _derive_fernet_key(host=None) -> bytes:
    """Derive a 32-byte Fernet key from machine identity using PBKDF2.

    `host` selects a hostname form for the multi-form decrypt fallback; the
    canonical (short) form is used for new secrets.
    """
    # Node's os.userInfo().username resolves via the passwd database, not the
    # environment. getpass.getuser() checks LOGNAME/USER first, so a modified
    # env (su, service managers) silently produced a different Fernet key.
    try:
        import pwd
        username = pwd.getpwuid(os.getuid()).pw_name
    except Exception:
        username = getpass.getuser()
    material = f"{host or _canonical_host()}:{username}:jf-mpv-play".encode("utf-8")
    salt = b"jf-mpv-play-config-key-v1"
    raw = hashlib.pbkdf2_hmac("sha256", material, salt, 390000, dklen=32)
    return base64.urlsafe_b64encode(raw)  # Fernet expects urlsafe-b64 32-byte key


def _host_forms():
    """macOS flaps between the short hostname and its .local mDNS form; every
    form is a valid decryption key and the short form is canonical (same rule
    as shim.js)."""
    host = socket.gethostname()
    short = host[:-6] if host.endswith(".local") else host
    forms = [host, short, short + ".local"]
    seen = set()
    return [x for x in forms if not (x in seen or seen.add(x))]


def _canonical_host():
    """The short hostname - the canonical form for new secrets (index into
    _host_forms() is wrong: dedup shifts positions when host == short)."""
    host = socket.gethostname()
    return host[:-6] if host.endswith(".local") else host


def encrypt_value(plaintext: str) -> str:
    """Encrypt a sensitive string for storage in config.js."""
    if not plaintext:
        return plaintext
    from cryptography.fernet import Fernet

    f = Fernet(_derive_fernet_key())
    encrypted = f.encrypt(plaintext.encode("utf-8"))
    return "enc:" + encrypted.decode("ascii")


def get_fernet():
    """Return a Fernet instance with the machine-derived key.

    Use this directly at call sites so CodeQL sees Fernet.encrypt()
    as a sanitizer (it can't see through function boundaries).
    """
    from cryptography.fernet import Fernet

    return Fernet(_derive_fernet_key())


def normalize_secret(value: str) -> str:
    """Collapse a doubled enc: prefix (early winapp builds wrote one) back to a
    single prefix. Plain values pass through, so this is safe for any field."""
    if not value.startswith("enc:"):
        return value
    body = value[4:]
    while body.startswith("enc:"):
        body = body[4:]
    return "enc:" + body


def decrypt_value(value: str) -> str:
    """Decrypt a sensitive string read from config.js.

    Values without the 'enc:' prefix are returned as-is (backward compatible).
    Doubled enc: prefixes (written by early winapp builds) are healed first,
    matching shim.js's decryptConfigValue.
    """
    if not value or not isinstance(value, str) or not value.startswith("enc:"):
        return value
    try:
        from cryptography.fernet import Fernet

        token_bytes = normalize_secret(value)[4:].encode("ascii")
        # The HMAC under each hostname form selects the right key: a token
        # written before a macOS .local flap verifies under only one of them.
        for host in _host_forms():
            try:
                f = Fernet(_derive_fernet_key(host))
                return f.decrypt(token_bytes).decode("utf-8")
            except Exception:
                continue
        return value
    except Exception:
        return value


def app_support_dir():
    """Returns the app data directory (equivalent to macOS Application Support)."""
    base = os.environ.get(
        "XDG_DATA_HOME", os.path.join(os.path.expanduser("~"), ".local", "share")
    )
    d = os.path.join(base, APP_NAME)
    os.makedirs(d, exist_ok=True)
    return d


def config_path(file_name: str = "config.js") -> str:
    """Returns the full path to a config file in the app data directory."""
    return os.path.join(app_support_dir(), file_name)


def selected_config_file_name():
    """Returns the currently selected config file name from settings."""
    settings = _load_settings()
    return settings.get("selectedConfigFile", "config.js")


def set_selected_config_file_name(name: str) -> None:
    """Persists the selected config file name to settings.json."""
    settings = _load_settings()
    settings["selectedConfigFile"] = name
    _save_settings(settings)


def settings_path() -> str:
    """Returns the path to settings.json."""
    return os.path.join(app_support_dir(), "settings.json")


def _load_settings():
    try:
        with open(settings_path(), encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def _save_settings(settings):
    with open(settings_path(), "w", encoding="utf-8") as f:
        json.dump(settings, f, indent=2)


def default_ipc_socket_path(config_name=None):
    """Default IPC socket for the given config. Per-config like the shim's own
    default: two configs must never share a socket (the shim's startup reaper
    would quit the other config's live mpv). Mirrors Node's
    basename(file, extname(file))."""
    name = config_name or selected_config_file_name()
    base = os.path.splitext(os.path.basename(name))[0]
    xdg = os.environ.get("XDG_RUNTIME_DIR", "/tmp")
    return os.path.join(xdg, f"mpv-ipc-{base}.sock")


def default_mpv_path():
    """Returns the default mpv path for Linux."""
    for p in ["/usr/bin/mpv", "/usr/local/bin/mpv", "/snap/bin/mpv"]:
        if os.path.isfile(p) and os.access(p, os.X_OK):
            return p
    return "mpv"


def strip_comments(text: str) -> str:
    """Removes // comments while preserving URLs and quoted values.

    Quote-aware: a value like 'a // b' must survive. A // only opens a
    comment outside quotes and when preceded by whitespace or at line
    start, so unquoted URLs like https://example.com survive too."""
    lines = text.split("\n")
    result = []
    for line in lines:
        out = []
        quote = None
        i = 0
        while i < len(line):
            ch = line[i]
            if quote is not None:
                out.append(ch)
                if ch == "\\" and i + 1 < len(line):
                    out.append(line[i + 1])
                    i += 2
                    continue
                if ch == quote:
                    quote = None
                i += 1
                continue
            if ch in "'\"":
                quote = ch
                out.append(ch)
                i += 1
                continue
            if (
                ch == "/"
                and i + 1 < len(line)
                and line[i + 1] == "/"
                and (i == 0 or line[i - 1].isspace())
            ):
                break
            out.append(ch)
            i += 1
        result.append("".join(out))
    return "\n".join(result)


def quote_for_field(value: str) -> str:
    """Formats one item for the comma-separated settings field.

    Any item containing the separator (,), a quote (' or "), a control
    character, or edge spaces is wrapped in single quotes and
    backslash-escaped (escape_config_value) so split_config_array returns
    the original item. Bare output is reserved for items the splitter
    cannot misread: a quote anywhere in a bare item opens quoting
    mid-item and merges or shreds its neighbors. The old "#496: a quote
    in the middle stays bare" contract was asymmetric with the splitter
    and corrupted quotes; quotes now force the wrapped form.
    """
    if (
        "," in value
        or "'" in value
        or '"' in value
        or value != value.strip()
        or any(c in value for c in "\n\r\t")
    ):
        return "'" + escape_config_value(value) + "'"
    return value


def split_config_array(text: str):
    """Splits the comma-separated field back into items (inverse of the
    extract join). Commas inside quotes never split; one layer of matching
    edge quotes is unescaped and removed; bare items are kept as typed.
    Inside quotes a backslash escape pair (the extractor regex's \\.) is
    consumed as a unit, exactly like the extractor's quoted-item regex, so
    an escaped quote cannot close the item.
    """
    tokens = []
    cur = []
    quote = None
    i = 0
    while i < len(text):
        ch = text[i]
        if quote is not None:
            if ch == "\\" and i + 1 < len(text):
                cur.append(ch)
                cur.append(text[i + 1])
                i += 2
                continue
            if ch == quote:
                quote = None
            cur.append(ch)
            i += 1
            continue
        if ch in "'\"":
            quote = ch
            cur.append(ch)
            i += 1
            continue
        if ch == ",":
            tokens.append("".join(cur))
            cur = []
            i += 1
            continue
        cur.append(ch)
        i += 1
    tokens.append("".join(cur))

    items = []
    for token in tokens:
        t = token.strip()
        if len(t) >= 2 and t[0] == t[-1] and t[0] in "'\"":
            items.append(_unescape_config_value(t[1:-1]))
        elif t:
            items.append(t)
    return items


def _outside_quote_mask(text: str):
    """Per-character True where text is OUTSIDE a string literal.

    Anchor scanning must not see key mentions inside values ('see v: 1' must
    not shadow the real v: key) - same quote machine as strip_comments.
    """
    mask = [True] * len(text)
    quote = None
    i = 0
    while i < len(text):
        ch = text[i]
        if quote is not None:
            mask[i] = False
            if ch == "\\" and i + 1 < len(text):
                mask[i + 1] = False
                i += 2
                continue
            if ch == quote:
                quote = None
            i += 1
            continue
        if ch in "'\"":
            quote = ch
            mask[i] = False
        i += 1
    return mask


def extract_value(text: str, key: str) -> str:
    """Extracts a config value by key. Handles strings, arrays, booleans,
    numbers, and bare URLs."""
    stripped = strip_comments(text)
    anchor = r"(?<![A-Za-z0-9_])" + re.escape(key) + r":"
    # LAST anchor wins: the config is a JS object literal where a later key
    # overwrites an earlier one, so the UI must show what the shim reads.
    # Anchors inside string literals are ignored (a key mention in a later
    # value must not shadow the real key), and the value must start on the
    # key's own line (every writer emits one line per key).
    mask = _outside_quote_mask(stripped)
    anchors = [m for m in re.finditer(anchor, stripped) if mask[m.start()]]
    if not anchors:
        return ""
    tail = stripped[anchors[-1].end() :].split("\n", 1)[0]
    m = re.match(r"\s*(.*)", tail)
    rest = m.group(1).strip() if m else ''

    # String array
    arr_m = re.match(r"\[(.*?)\]", rest)
    if arr_m:
        items = [
            _unescape_config_value(mm.group(2))
            for mm in _QUOTED_ITEM_RE.finditer(arr_m.group(1))
        ]
        return ", ".join(quote_for_field(x) for x in items)

    # Quoted string
    str_m = _QUOTED_ITEM_RE.match(rest)
    if str_m:
        return _unescape_config_value(str_m.group(2))

    # Boolean
    if rest.startswith("true"):
        return "true"
    if rest.startswith("false"):
        return "false"

    # Number
    num_m = re.match(r"(\d+)", rest)
    if num_m:
        return num_m.group(1)

    # Bare URL (hand-edited configs write these unquoted; the comment
    # stripper preserves them, so extraction must too).
    url_m = re.match(r"[A-Za-z][A-Za-z0-9+.-]*://\S*", rest)
    if url_m:
        return url_m.group(0).rstrip(",")

    return ""


# Quoted string body: an opening quote, any run of escape pairs or non-backslash
# chars (a raw " is legal inside '...' and vice versa), closed by the SAME quote.
_QUOTED_ITEM_RE = re.compile(r"""(['"])((?:\\.|[^\\])*?)\1""")


# Decoded escape sequences; anything else (\x) keeps its backslash verbatim.
_UNESCAPE_MAP = {"n": "\n", "r": "\r", "t": "\t", "'": "'", '"': '"', "\\": "\\"}


def _unescape_config_value(s: str) -> str:
    # Single left-to-right scan. The old replace order decoded \n before \\,
    # so an escaped backslash followed by n (a literal \n in the value) came
    # back as a newline. Unknown escapes (\x) pass through with their backslash.
    out = []
    i = 0
    while i < len(s):
        ch = s[i]
        if ch == "\\" and i + 1 < len(s) and s[i + 1] in _UNESCAPE_MAP:
            out.append(_UNESCAPE_MAP[s[i + 1]])
            i += 2
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def escape_config_value(s: str) -> str:
    """Escapes a value for a single-quoted JS string literal."""
    s = s.replace("\\", "\\\\")
    s = s.replace("'", "\\'")
    s = s.replace("\n", "\\n")
    s = s.replace("\r", "\\r")
    s = s.replace("\t", "\\t")
    return s


def line_key(line: str) -> Optional[str]:
    """Returns the config key for a line like '    serverUrl: ...' or None."""
    m = re.match(r"^([A-Za-z_][A-Za-z0-9_]*):", line.strip())
    return m.group(1) if m else None


def build_config(
    managed_keys: set, managed_lines: list, existing: Optional[str] = None
) -> str:
    """Builds a config.js body, preserving unmanaged lines and comments.

    managed_keys: set of key names the UI owns.
    managed_lines: list of lines to emit for those keys (4-space indent, trailing comma).
    existing: current file content to preserve user keys/comments.
    """
    out = ["module.exports = {"]
    out.extend(managed_lines)
    if existing:
        managed = set(managed_keys)
        for raw_line in existing.split("\n"):
            trimmed = raw_line.strip()
            if not trimmed:
                continue
            if "module.exports" in trimmed:
                continue
            if trimmed in ("};", "}"):
                continue
            key = line_key(trimmed)
            if key and key in managed:
                continue
            out.append(raw_line)
    out.append("};")
    return "\n".join(out) + "\n"


def test_connection(
    server_url, username, password, device_id="test-device", device_name="Setup"
):
    """Tests Jellyfin connection. Returns (success, message)."""
    url = server_url.strip().rstrip("/")
    if not url.startswith("http://") and not url.startswith("https://"):
        return (False, "Invalid URL: must start with http:// or https://")

    auth_header = (
        f'MediaBrowser Client="Jellyfin MPV Play", Device="{device_name}", '
        f'DeviceId="{device_id}", Version="1.0"'
    )
    body = json.dumps({"Username": username, "Pw": password}).encode()

    req = urllib.request.Request(
        url + "/Users/AuthenticateByName",
        data=body,
        headers={
            "Authorization": auth_header,
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            if resp.status == 200:
                return (True, "Connected!")
            return (False, f"Failed: HTTP {resp.status}")
    except urllib.error.HTTPError as e:
        return (False, f"Failed: HTTP {e.code}")
    except Exception as e:
        return (False, f"Failed: {e}")


def list_config_files():
    """Lists config*.js files in the app support directory."""
    d = app_support_dir()
    if not os.path.isdir(d):
        return ["config.js"]
    files = [
        f
        for f in os.listdir(d)
        if f == "config.js" or (f.startswith("config.") and f.endswith(".js"))
    ]
    return sorted(files) if files else ["config.js"]
