# Packaging Mac50g for macOS

The release script assembles the SwiftPM `Mac50g` release executable into a macOS app
and creates a drag-to-Applications DMG. Use `script/build_and_run.sh` during development.
The separate release script leaves any running app alone and does not launch it.

## Local verification builds

Use Node.js, pnpm, Python 3, and the macOS build toolchain. The DMG includes the assistant
web client, backend, MCP server, and the repository’s `hp50g.sqlite` summary database.
The installed assistant requires Node.js 20 or later. The summary and optional per-page
databases support in-process queries. Set `MAC50G_PDF_KNOWLEDGE_DB` to select a local
per-page database. The [assistant guide](../../tools/ai-assistant/README.md) explains
the separate original manual database and query runtime. The PDF database builder stays
outside the app.

Both development and release builds use `script/install_licenses.py` to collect notices,
the GPL, key legend font terms, and frontend and backend licenses. Development builds use
the current workspace. Release builds use dependencies locked in the matching source
archive and include `SOURCE_MANIFEST.txt`. When upgrading dependencies, check licenses
and nested notices for new packages. Investigate missing package-level licenses upstream.

From a clean checkout, substitute the release version in this example.

```sh
./script/package_dmg.sh 0.1.0
```

By default the script builds release slices for `arm64` and `x86_64` and combines them
into a Universal 2 app. It performs the following checks and assembly steps.

1. Use `Packaging/Info.plist` for the bundle version, build number, minimum system, and
   app category.
2. Generate a deterministic complete source archive and SHA-256 from the same clean HEAD.
   Include `COPYING`, `NOTICE.md`, dependency licenses, and the source manifest under
   `Contents/Resources/Licenses`. Exclude ROMs, skins, calculator documents, old state
   files, and local manuals.
3. Install dependencies using the archived lockfile. Build the assistant and bundle its
   runtime files and third-party licenses.
4. Run `script/verify_package.py` to check the `.mac50g` document association and inspect
   filenames and file headers in the app and source archive for personal saves and ROMs.
   Sign the entire app ad hoc with Hardened Runtime enabled by default. Verify the
   signature, architectures, and plist.
5. Create a compressed DMG containing only `Mac50g.app` and `Applications -> /Applications`.
6. Mount the DMG read-only. Check the layout, signature, and assistant resources again.
   Use Node.js to check the backend entry point and query the bundled manual offline with
   an empty PATH. Report the SHA-256.

Publish `dist/Mac50g-<version>.dmg` and `dist/Mac50g-<version>-source.tar.gz` together.
The source checksum file adds a `.sha256` suffix to the archive name. The default ad hoc
signature supports local checks only and provides no evidence of Gatekeeper approval.

To build only the source archive, run the following from the repository root.

```sh
./script/package_source.sh 0.1.0
```

This script runs `git archive` on HEAD, including tracked engineering documents without
requiring specific documentation paths. It uses gzip without timestamps and checks the
licenses, build scripts, public C ABI, resources, and three Saturn references. It refuses
uncommitted changes. Ignored ROMs, the local HP82240B reference project, skins, local
PDFs, saves, and build products stay out. Repeated runs for the same commit and version
should produce identical bytes and SHA-256.

The DMG script stages the archive, app, signatures, image, and read-only mount verification
in a temporary directory. It moves the DMG, source archive, and checksum into `dist/` only
after verification succeeds. A failed build therefore cannot replace an earlier source
archive while leaving an older DMG under the same version.

| Environment variable | Purpose |
| --- | --- |
| `BUILD_NUMBER` | `CFBundleVersion`, default `1` |
| `BUNDLE_IDENTIFIER` | Defaults to `com.sunyongqiang.Mac50g` |
| `ARCHS` | Defaults to `arm64 x86_64`. Set one architecture to build a single slice. |
| `CODE_SIGN_IDENTITY` | Developer ID Application certificate name for distribution |
| `NOTARYTOOL_PROFILE` | Keychain profile for notarization, stapling, and `spctl` assessment |

## Developer ID signing and notarization

Install a Developer ID Application certificate in the local or CI keychain. Save the
notarization credentials once.

```sh
xcrun notarytool store-credentials mac50g-notary
```

For a distribution build, supply the certificate name, Keychain profile, and build number.

```sh
CODE_SIGN_IDENTITY="Developer ID Application: Example (TEAMID)" \
NOTARYTOOL_PROFILE="mac50g-notary" \
BUILD_NUMBER=42 \
./script/package_dmg.sh 1.0.0
```

The distribution build signs the app with Hardened Runtime and signs both app and DMG
with secure timestamps. It waits for notarization, staples the ticket to the DMG, and
validates it. Read credentials only from the Keychain profile. Never put them in scripts
or the repository. The assistant backend runs through the user’s Node.js installation.
The app uses the default Hardened Runtime permissions.

The script assesses the DMG with `open` and the app with `execute` only when the system
reports that Gatekeeper assessment is enabled. If the policy is off, it warns and skips
these checks. A local assessment override cannot establish Gatekeeper acceptance.

## Verification limits

Without a Developer ID, local checks cover the release build, bundle, Universal 2 slices,
ad hoc signature, DMG layout, and disk image integrity. Developer ID trust and Apple
notarization remain unverified.

Mac50g includes GPL-2.0-or-later code. The script embeds the source commit, archive name,
and SHA-256 in the signed app and verifies them after mounting the image read-only.
Provide the matching source archive and DMG at the same public release location with
equivalent access. The manifest alone is insufficient. Exclude HP calculator ROMs from
every release artifact. See the [source matrix](THIRD_PARTY_SOURCE_MATRIX.md).
