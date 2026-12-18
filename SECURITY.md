# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 1.19.x  | Yes       |
| 1.18.x  | Yes       |
| 1.17.x  | No        |
| < 1.17  | No        |

## Reporting a Vulnerability

If you find a security issue, please report it privately:

1. **Do NOT open a public issue**
2. Email: [Use GitHub's private vulnerability reporting](https://github.com/MrGameVlogger/jellyfin-mpv-play/security/advisories/new)
3. Include:
    - Description of the vulnerability
    - Steps to reproduce
    - Potential impact

## Security Notes

- `config.js` holds your Jellyfin credentials — secrets are encrypted at rest (`enc:` values), but the file still grants access to your server, so never share it
- The app connects to your local Jellyfin server over HTTP/HTTPS
- The IPC socket is per config (`/tmp/mpv-ipc-<config>.sock` on macOS, `$XDG_RUNTIME_DIR/mpv-ipc-<config>.sock` on Linux, user-private) — set `ipcSocketPath` to customize
- The app is not sandboxed (it spawns child processes and connects to network)
