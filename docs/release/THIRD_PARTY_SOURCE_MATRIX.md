# Third-party code, data, and provenance

Source inventory reviewed 2026-12-22

This inventory traces code, behavior, data, and images to external projects for migration
audits, packaging, and source distribution. It records engineering evidence. A description
of a behavioral rewrite makes no legal determination of derivative status. The project
applies GPL-2.0-or-later conservatively to the release as a whole.

## 1. Distribution boundaries

- The app builds `Mac50g`, `Mac50gHost`, `Emu48LegacyCore`, `HP82240Core`,
  `Mac50gL10n`, and `Mac50gAIAssistant`. Only tests link the frozen historical
  reference `HPEmuCore`.
- The DMG contains the app with `COPYING`, `NOTICE.md`, dependency licenses, and the
  source manifest. It excludes local `emu48/` snapshots, ROMs, skins, state files,
  tests, and documentation images.
- The complete corresponding source archive includes the matching code, build scripts,
  interfaces, `COPYING`, `NOTICE.md`, and this matrix. Follow the [release guide](RELEASING.md)
  and publish the archive alongside the DMG. Including licenses in the DMG alone does
  not provide the source.
- Git ignores `emu48/`, `skins/`, official HP PDFs at the root of `reference/`, and
  local KML packages. Only development uses these inputs. Git tracks `reference/satrun/`
  for inclusion in the source archive. For future ports of code, fonts, images, or data
  from these materials, update file headers, tests, this matrix, and `NOTICE.md` together
  in the same small commit.

## 2. Emu48LegacyCore and printer code in the app

The main port uses the local, read-only `emu48/e48sp67plus/emu 48 plus source/` snapshot.
Sebastien Carlier, Christoph Gießelink, and other contributors developed Emu48/Emu48 Plus
under GPL version 2 or later. Git does not track the snapshot. The newer Emu48 1.68 copy
in `emu48/e48sp68/` serves as a local differential reference outside the mechanical import
baseline.

| Local file | Main upstream files | Origin and porting method | Distribution |
| --- | --- | --- | --- |
| `Sources/Emu48LegacyCore/Legacy/Apple.c` | `APPLE.C` | Selective mechanical adaptation. Retains and incrementally restores `o80B00`, `o80B50`, `o80B90`, `o80BExt`, and BUSCC selectors. Only part of the file was ported. | App. Original copyright and GPL SPDX retained. |
| `Sources/Emu48LegacyCore/Legacy/Apple.h` | `APPLE.H` | Direct copy except encoding, line endings, and SPDX. | App, GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/Legacy/Fetch.c` | `FETCH.C` | Direct port with minimal ABI wrapper. Retains `EvalOpcode` and jump tables, replaces the PCH, and adds a public entry point. | App, GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/Legacy/IO.h` | `IO.H` | Direct copy retaining I/O addresses and bit definitions. | App, GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/Legacy/Opcodes.c` | `OPCODES.C` | Mechanical copy adapted for Clang. Removes MSVC/PCH dependencies and normalizes filename case. | App, GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/Legacy/Opcodes.h` | `OPCODES.H` | Direct copy. | App, GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/Legacy/Ops.h` | `OPS.H` | Direct copy retaining nibble and field operation macros. | App, GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/Legacy/Types.h` | `TYPES.H` | Direct copy with upstream `CHIPSET` layout. | App, GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/LegacyFlash.c` | `I28F160.C`, `I28F160.H` | Mechanically derived state machine with a reorganized API. Ports commands, status registers, locks, write buffer, ID, and CFI semantics. | App. GPL-2.0-or-later header. |
| `Sources/Emu48LegacyCore/LegacyFlash.h` | `I28F160.H` | Project interface for the ported flash state machine, written separately. | App. GPL-2.0-or-later header. |
| `Sources/Emu48LegacyCore/LegacyRPL.c` | `RPL.C`, `MOPS.C` | Selective port of Q-type temporary allocation without GC, five-nibble system pointer access, and overlapping return stack shifts. Excludes the Win32 GC loop. | App. Original copyright and GPL SPDX retained. |
| `Sources/Emu48LegacyCore/LegacyRPL.h` | Semantics from `RPL.C` | Project-internal helper interface. No upstream header copied or public C ABI added. | App. GPL-2.0-or-later header. |
| `Sources/Emu48LegacyCore/LegacyMemoryBus.c` | Mainly `MOPS.C`, also `FILES.C` and `DISPLAY.C` | Reimplements MMU, I/O, ROM bank, configuration, and LCD register behavior. Project code handles ROM import, storage snapshots, transactional restoration, probes, and the step ABI. | App. Mixed provenance across files. |
| `Sources/Emu48LegacyCore/LegacyTimerIO.c` | `TIMER.C`, `MOPS.C`, timing from `ENGINE.C` | Deterministic rewrite of Timer/SRQ/WKE and I/O side effects using cycle deltas in place of Win32 timers and threads. | App. Includes project snapshot and probe interfaces. |
| `Sources/Emu48LegacyCore/LegacyRedeye.c`, `LegacyRedeye.h` | Christoph Gießelink’s `REDEYE.C`, I/O effects from `MOPS.C` | Ports the Redeye start pattern, half-bit decoding, correction masks, and error characters. Makes static state resettable and adds a bounded queue, cycle and correction diagnostics, and a drain C ABI. | App. Author, source, and GPL-2.0-or-later retained. |
| `Sources/HP82240Core/HP82240Core.cpp` | Christoph Gießelink’s HP82240B 1.18 `Data.cpp`, `Graph.cpp` | Ports `Write82240`, bounded self-test, text and graphics columns, separators, line feeds, and paper-end behavior. Uses a chunked roll and stable C ABI without UI, MFC, GDI, threads, networking, or file APIs. | Linked through Mac50gHost. Author and GPL-2.0-or-later header retained. |
| `Sources/HP82240Core/HP82240FontData.cpp` | HP82240B 1.14 `GraphFont.cpp` by Christoph Gießelink | Direct transcription of both HP82240B Roman-8 and ECMA-94 tables, each with 224 characters of 5 columns. Excludes HP82240A/HP82143A tables. | Linked through Mac50gHost. Copyright and GPL-2.0-or-later header retained. |
| `Sources/HP82240Core/HP82240Internal.hpp`, `include/HP82240Core.h` | Data structures and state semantics from the HP82240B files above | Project font declarations and C ABI for ownership, power, reset, feed, clear, batch input, raw stream replay, status, and paper column snapshots. | Project interfaces. No MFC classes or Windows public interfaces copied. |
| `Sources/Emu48LegacyCore/LegacyPlatformProbe.c` | `ENGINE.C`, `KEYBOARD.C`, `SOUND.C`, globals from `FILES.C` and `MOPS.C` | Host adaptation follows upstream keyboard scanning, KDN, and some tone entry points. Project code provides event queues, pthread protection, state snapshots, and drain ABI. | App. Recorded conservatively as mixed provenance. |
| `Sources/Emu48LegacyCore/Emu48LegacyCompat.h` | Mainly `EMU48.H` | Compatibility layer replaces Win32 types and PCH, collecting upstream global and function declarations. | App. Multiple sources. |
| `Sources/Emu48LegacyCore/include/Emu48LegacyCore.h` | Fields based on `Types.h`, `IO.h`, and device state | Public C ABI defines ownership, status codes, ROM, stepping, keyboard, audio, printer transport, LCD, storage, and observation boundaries. | App. Project interface. |

The 48GX extension shares these sources and licenses. Configuration follows
`FILES.C::NewDocument` and `ENGINE.C::SetT2Cycles`. Cardless G-type mapping, DA19,
CRC, SRQ, timers, and display dimensions follow `MOPS.C`, `TIMER.C`, `DISPLAY.C`,
and `EMU48.H`. Ordinary stack readback uses the G-type system pointers and object
length rules from `RPL.C`. The model query ABI, save isolation, and deterministic CLI
are project implementations.

## 3. Other tracked sources

| Local path | Origin and method | Distribution | Review status |
| --- | --- | --- | --- |
| `Sources/Mac50g/KeyLegends.svg` | `script/draw_key_legends.swift` uses Latin Modern Math 1.959 and Fira Sans 4.301. It draws arrows and backspace and reuses shift indicators. | Only SVG outlines embedded. No font files. | Font credits, GUST Font License, and SIL OFL 1.1 in `NOTICE.md`. |
| `Sources/Mac50gHost/Emu48KML.swift` | Swift KML parser and runtime following tokens, parameters, and interpretation from `KML.C` and `KML.H`. | App | Included conservatively under the GPL with the KML subsystem. Source and SPDX recorded. |
| `Sources/Mac50g/Emu48KMLSkinView.swift` | AppKit rewrite of KML coordinates, hit testing, scaling, pressed state, and input behavior. No literal copying found. | App | AppKit-only platform code tracked with KML. |
| `Sources/HPEmuCore/HPEmuCore.c`, `HPEmuNibble.c`, `HPEmuSaturnField.c`, `include/HPEmuCore.h` | Historical CPU, ROM/MMU, nibble, and field implementation based on Emu48. `HPEmuSaturnField.c` traces directly to `OPCODES.C/H`. | Tests only. Excluded from app and DMG. | Frozen reference for existing behavior. Eventually remove or reduce to a facade without duplicate logic. Freeze boundary, sources, and SPDX recorded. |
| `Sources/Mac50gHost/HP50gKey.swift` | Early records used Real Calcs 3.0. All 50 regular row/mask pairs were checked against Carl Reinke’s GPL-2.0-or-later Calypso 2K KML. ON wakes separately. | App via host | See [credits and reference version](../../NOTICE.md#keyboard). `KeyboardShortcutsTests` checks each contact and the wake line. |
| `Sources/Mac50gHost/HP48GXKey.swift`, `Sources/Mac50g/HP48GXKeyboardPanel.swift` | Layout, legends, and matrix checked against Eric Rechlin’s Real 48GX. All 49 contacts cross-checked with x48’s `buttons_gx`. | AppKit drawings, logical keys, and matrix in app | No upstream UI, images, skins, or scripts copied. Method below. |
| `docs/archive/images/calypso2k-de-50g-skin.jpg` | Carl Reinke’s Calypso 2K HP 50g skin. Local KML specifies GPL version 2 or later. | Source archive only | Credits retained in documentation. Review firmware output, trademarks, and artwork reproduction before release. |
| `website/src/media/workspace-en.jpg`, `website/src/media/workspace-zh.jpg` | Mac50g three-pane workspace images shared by the website and both READMEs. | Website and source archive only | Review LCD and printer contents before release. |
| `Packaging/AppIcon-legacy.png` | Full system-rendered Mac50g icon. Both READMEs use the original 1024×1024 image. | Older toolchains build the app icon from it. | Toolchains with Icon Composer use `Packaging/AppIcon.icon`. |
| `docs/archive/images/mac50g-ai-assistant.jpg` | Earlier three-pane workspace screenshot. | Source archive only | Review LCD and printer contents before release. |
| `docs/archive/images/default_skin.jpg` | Project AppKit interface with ROM output on the LCD. | Source archive only | Project asset. Review firmware output and trademarks before public release. Substitute a synthetic display if needed. |
| `reference/satrun/` | Saturn assembly, processor, and Saturn+ opcode references by Gilbert Fernandes, Eric Rechlin, and Matthew Mastracci. See [reference inventory](../../reference/README.md) for identity, sources, and terms. | Source archive only | Preserve bytes, credits, and distribution terms. Record port provenance separately for each file. |

### Offline licenses

- `Packaging/FontLicenses.txt` collects only the terms from `doc/fonts/fira/LICENSE`,
  `doc/fonts/lm-math/GUST-FONT-LICENSE.txt`, and `doc/latex/base/lppl.txt` in the
  same TeX Live 2024 distribution as the drawing script.
- Frontend and backend notices follow their pnpm production dependency lists and include
  Tailwind CSS compiled into the interface. The embedded ISC notice in
  `@ai-sdk/provider-utils` covers only its converter. The main package uses the AI SDK
  declaration from the same repository and the full Apache 2.0 text. The inventory covers
  listed build dependencies even when the bundler removes parts of the code.

### Checking the 48GX keys

- The [Real Calcs 3.0](https://www.hpcalc.org/details/3684) ZIP has SHA-256
  `10d64353d116b6210a3de8ad32227df5ac65447c72a8a9691abf239df7165c3d`.
  Combine one-based physical row and column numbers into decimal Button IDs. The OutIn
  values in `real48gx-l`, `real48gx-lc`, `real48gx-m`, and `real48gx-mc` agreed for
  all 49 keys. Runtime checks used `real48gx-m.kml` with digest
  `9259623c31d2120d483f120ae0eae54f8c01b1f663ca1142236b34e606b659fc` and
  `keyb48.kmi` with digest `377129bf22d56e5a2ee66a3b3cd1d93cfc93d1c1765496850cbdd68152959a4f`.
- [x48’s src/x48_x11.c](https://github.com/czodroid/x48/blob/main/src/x48_x11.c#L455-L577)
  credits Eddie C. Dost under GPL-2.0-or-later. Read the key codes in `buttons_gx` order.
  The high nibble gives the Out row and the low nibble the In bit index. ON has its own
  code, `0x8000`. Every key matched the native matrix.

## 4. Local read-only upstream references

The HP 50g `calypso2k.kml` SHA-256 is `c54e11178d319c09b3030a0cdd4ff169850534ce626922231181113630ddf09f`.
Compare OutIn row numbers and masks for regular keys. Check ON separately as `(0, 32768)`.

`emu48/e48sp67plus/` is the Emu48 Plus port baseline. `emu48/e48sp68/` is the Emu48
1.68/Service Pack 68 differential reference. `emu48/hp4950emurom/` contains the
user-supplied ROM and notes. Git ignores the entire `emu48/` directory. SwiftPM, the DMG,
and the Git source archive exclude it. Keep formatters away from these read-only inputs.

Both main snapshots declare GPL version 2 or later. The full text is in
`emu48/e48sp67plus/emu 48 plus source/gpl.txt` and the root `COPYING`. The `e48sp68`
copy of `EMU48.C` includes the same declaration. Both snapshots include the same version
of `LODEPNG.C/H`, LodePNG 20250506, Copyright 2005–2025 Lode Vandevenne. Preserve its
zlib-style notice verbatim in the file header in addition to the Emu48 GPL statement.

## 5. Local inputs excluded from current artifacts

Git ignores these inputs, and the packaging scripts leave them out of the app, DMG, and
source archive.

- `emu48/` contains Emu48/Emu48 Plus, HP82240B, x49gp, ROMs, upgrades, reverse-engineering
  inputs, storage images, and local utilities. Read them locally only. Record each file
  separately when porting.
- `skins/` and local KML or skin archives are for compatibility tests only. Exclude them
  from commits and artifacts.
- Official HP manuals in the root of `reference/` are local development references.
  See [identities and hashes](../../reference/README.md). The tracked `reference/satrun/`
  directory is a separate collection.
- Exclude ROMs, `.mac50g` documents containing firmware, legacy state files, downloaded
  ZIP/EXE/DLL inputs, and build artifacts from project sources.

<a id="6-发布阻断项"></a>

## 6. Release blockers

Before a public release, complete all three checks.

1. Provide the matching script-generated source archive and SHA-256 on the release page
   alongside the DMG. The bundled `COPYING`, `NOTICE.md`, and manifest alone are insufficient.
2. For every HP82240B port of reference code, protocol tables, fonts, or images, record
   file provenance, upstream copyright, license, and binary and source archive boundaries.
3. Complete the final review of third-party skins, HP trademarks, and ROM output in
   public documentation screenshots.
