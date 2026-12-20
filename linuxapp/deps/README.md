# libatomic1 — vendored build dependency

The Linux bundles ship `libatomic.so.1` (Node.js 25+ links against it; minimal
distros may lack it — see the AGENTS notes). The `.deb` files here are the
source, **vendored on purpose**:

- the Ubuntu package pool rotates superseded versions out (a 404 mid-release),
- launchpad.net itself went unreachable mid-release (a connect timeout).

A release build must not depend on either. The build scripts still verify the
SHA256 of the vendored file, so a tampered copy fails loudly.

## To refresh

1. Download `libatomic1_14.2.0-4ubuntu2~24.04.1_<arch>.deb` from
   `https://launchpad.net/ubuntu/+archive/primary/+files/` (the permanent
   per-file link).
2. `shasum -a 256` it and update the SHA in `.github/workflows/build.yml` and
   `linuxapp/build.sh`.
3. Replace the file here and note the reason in the commit.

GCC Runtime Library Exception permits redistribution alongside the app; the
license text written into each bundle's `lib/` covers it.
