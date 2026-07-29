# Mac50g

[中文版](README.md)

Mac50g is a native macOS AppKit emulator targeting HP 48/49/50 series
calculators, aiming for full Emu48+ feature parity. Development starts from
the Emu48+ execution model compatible with HP 50g, advancing incrementally
in small, testable steps.

The UI is strictly AppKit — no SwiftUI.

## Getting Started

- Project plan: [`docs/PROJECT_PLAN.md`](docs/PROJECT_PLAN.md)
- Project conventions: [`docs/PROJECT_CONVENTIONS.md`](docs/PROJECT_CONVENTIONS.md)
- Emu48 feature migration audit: [`docs/EMU48_MIGRATION_AUDIT.md`](docs/EMU48_MIGRATION_AUDIT.md)
- HP82240B built-in printer plan: [`docs/HP82240B_INTEGRATION_PLAN.md`](docs/HP82240B_INTEGRATION_PLAN.md)
- Mandatory development log: [`docs/DEVELOPMENT_LOG.md`](docs/DEVELOPMENT_LOG.md)
- Build & run: `./script/build_and_run.sh`
- Package Release DMG: `./script/package_dmg.sh 0.1.0`
- Notarization & release notes: [`docs/RELEASING.md`](docs/RELEASING.md)
- Run tests: `swift test`
- Sync code index: `codegraph sync .`

## Emu48 KML Skins

| Default Skin | Calypso KML Skin |
|:---:|:---:|
| ![Default Skin](docs/images/default_skin.jpg) | ![Calypso Skin](docs/images/calypso2k-de-50g-skin.jpg) |

The app supports Emu48 KML skin packages. Use the menu "File → Open Emu48 KML Skin…"
(`⌘⇧O`) to select a `.kml` file, or launch from the command line:

```text
Mac50g --kml /path/to/skin.kml
```

ROMs, bitmaps, patches, and `.kmi` include files referenced by the KML should
preserve their relative directory layout from the original skin package. The
parser handles Emu48's case-sensitive tokens, Windows‑1252 text, Locale,
Include, button scripts, Scancode, LCD, annunciator, transparency, and scaling
rules. The emulation kernel currently only supports the `Q` model (HP 50g);
KML files for other models will parse but the app will refuse to run them.

The Emu48 sources, ROMs, and tools under `emu48/` are local reference inputs.
The macOS target does not compile these Windows source files directly; the
entire directory is ignored by Git and excluded from release artifacts.

## Commit Conventions

The project uses conventional commits:

```text
<type>(<optional scope>): <short description>
```

Common types: `feat`, `fix`, `test`, `refactor`, `docs`, `build`, `chore`.
Each independently verifiable feature is committed immediately on completion;
tests and the corresponding changelog entry belong in the same commit. Do not
batch unrelated features into large commits.

The repository has CodeGraph enabled. Prefer `codegraph explore` and
`codegraph node` when understanding or navigating code; run `codegraph sync .`
to incrementally update the local index after source changes.
