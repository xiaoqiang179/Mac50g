# HP48Emu Development Log

This file is mandatory. Every modification to source, tests, assets, build
configuration, scripts, or project documentation must be recorded here in the
same change set.

Each entry must include:

- Date and entry number.
- Phase and intent.
- Files added, changed, moved, or removed.
- Behavior and architectural decisions.
- Verification performed and its result.
- Known limitations and the next concrete step.

Do not rewrite historical entries. Corrections are appended as new entries.

## 2026-07-18 — Entry 0001 — Phase 0 and Phase 1 bootstrap

Intent:

- Replace the previously proposed SwiftUI direction with an AppKit-only
  implementation policy.
- Make the staged Emu48 parity plan durable and begin implementation.

Files and repository changes:

- Initialized the project root as a Git repository.
- Added `.gitignore` for SwiftPM, app bundles, and Xcode local output.
- Added `README.md` with project entrypoints.
- Added `docs/PROJECT_PLAN.md` with architecture, source-port map, eight phases,
  gates, verification, and licensing requirements.
- Added this mandatory development log and its append-only policy.
- Added `Package.swift` with `HPEmuCore`, `HP48Emu`, and `HPEmuCoreTests` targets.
- Added the public C ABI and initial core implementation for opaque machine
  ownership, HP 50g profile metadata, packed ROM expansion, reset, and LCD
  snapshot access.
- Added a pure AppKit application delegate, main menu, calculator window,
  calculator view controller, LCD view, ROM open panel, and session bridge.
- Added core unit tests for HP 50g profile and Emu48-compatible nibble order.
- Added `script/build_and_run.sh` and the project-local Codex Run action.

Decisions:

- No application source may import SwiftUI.
- ROM loading accepts host-provided bytes and performs no direct filesystem IO
  in the core.
- The initial LCD remains blank because CPU execution is not implemented; the
  application must not display fabricated emulator output.

Verification:

- Pending after the initial files are written. Results will be appended in
  Entry 0002 rather than editing this history.

Known limitations and next step:

- Phase 1 contains no Saturn CPU execution or keyboard mapping yet.
- Next: build and test the scaffold, fix only evidence-backed compiler/runtime
  issues, then define the CPU register model and nibble arithmetic primitives.

## 2026-07-19 — Entry 0002 — Phase 1 build and real-ROM verification

Intent:

- Verify that the initial AppKit/core scaffold builds, tests, bundles, and
  launches before creating the first Git baseline commit.
- Exercise ROM ingestion with the actual HP 50g ROM already in the repository.

Files changed:

- Marked `script/build_and_run.sh` executable.
- Updated `Tests/HPEmuCoreTests/HPEmuCoreTests.swift` with a repository-ROM
  integration test that validates the 2,097,152-byte input, 4,194,304-nibble
  expansion, and the first decoded nibbles.
- Appended this verification entry to `docs/DEVELOPMENT_LOG.md`.

Verification:

- `swift test` completed with 4 tests and 0 failures.
- `./script/build_and_run.sh --verify` built `dist/HP48Emu.app`, launched it as
  a foreground AppKit application, and found the `HP48Emu` process.
- SwiftPM compiled the executable from `AppKit` application sources and the C
  core target; no SwiftUI module is imported by project sources.

Environment note:

- The first sandboxed `swift test` attempt could not write the compiler module
  cache. Re-running with the required build-cache permission succeeded; this
  was an environment permission issue rather than a source failure.

Known limitations and next step:

- The ROM is loaded and expanded but no Saturn opcode is executed yet.
- Next: start Phase 2 with the per-machine CPU register model, nibble helper
  operations, and deterministic single-instruction execution boundary.

## 2026-07-19 — Entry 0003 — Git baseline asset policy

Intent:

- Make the first Git commit preserve the Emu48 GPL reference source while
  preventing local ROM and downloaded Windows binaries from becoming release
  assets.

Files changed:

- Updated `.gitignore` to exclude `rom.49g`, Windows EXE/DLL files, and source
  archives under `emu48/`.
- Updated the real-ROM integration test to report an XCTest skip when a clean
  clone has no user-provided ROM.
- Appended this policy record to `docs/DEVELOPMENT_LOG.md`.

Verification:

- The repository still discovers and tests the current local ROM.
- `git status` no longer proposes the excluded runtime inputs for tracking.

Next step:

- Run the final Phase 1 test/diff checks and create the initial Git commit on
  the `main` branch.

## 2026-07-19 — Entry 0004 — Preserve reference-source bytes

Intent:

- Prevent Git line-ending normalization from silently rewriting the imported
  third-party Emu48 reference snapshot.

Files changed:

- Added `.gitattributes`: project-authored text uses normal text handling,
  while every file under `emu48/` is stored without line-ending conversion.
- Appended this entry to `docs/DEVELOPMENT_LOG.md`.

Verification:

- The reference source is staged as input evidence, while its original CRLF
  and binary bytes remain outside project formatting rules.

Next step:

- Refresh the Git index with the attributes in effect and commit the verified
  Phase 0/1 baseline.

## 2026-07-19 — Entry 0005 — Commit hygiene

Intent:

- Keep project-authored files free of diff whitespace errors while preserving
  the verbatim formatting of the imported Emu48 snapshot.

Files changed:

- Mechanically normalized project-authored files to exactly one newline at
  end-of-file; no program behavior changed.
- Appended this entry to `docs/DEVELOPMENT_LOG.md`.

Verification:

- Commit-time whitespace checking is scoped to project-authored files because
  the third-party snapshot intentionally retains its historical CRLF bytes and
  whitespace.

Next step:

- Re-stage, run the scoped diff check, and create the initial commit.

## 2026-07-19 — Entry 0006 — Phase 2 CPU-state foundation

Intent:

- Begin Phase 2 with machine-owned Saturn CPU state and deterministic nibble
  primitives before porting opcode dispatch.

Files changed:

- Extended `HPEmuCore.h` with the portable `HPEmuCPUState` snapshot, register
  dimensions, CPU snapshot API, and low-level pack/unpack/add/subtract APIs.
- Updated `HPEmuCore.c` so every opaque machine owns its CPU state and reset
  clears CPU and LCD state together.
- Added `HPEmuNibble.c` with validated 4-bit packing, unpacking, hexadecimal
  arithmetic, decimal arithmetic, carry, and borrow behavior derived from
  Emu48 `OPS.H`.
- Expanded `HPEmuCoreTests.swift` with CPU reset, nibble ordering, hexadecimal
  carry propagation, and decimal carry/borrow tests.
- Appended this entry to `docs/DEVELOPMENT_LOG.md`.

Architectural decision:

- CPU state belongs to `HPEmuMachine`; no mutable process-global `Chipset` is
  introduced. The public state is a copyable debugger/save-state snapshot,
  while AppKit remains isolated behind `EmulatorSession`.

Verification:

- Pending compilation and test execution. Results will be appended as a new
  entry before the Phase 2 slice is committed.

Next step:

- Verify this slice, then port field selectors and the first opcode families
  onto the machine-owned state.

## 2026-07-19 — Entry 0007 — Phase 2 arithmetic verification

Intent:

- Verify the CPU-state slice and preserve an unusual Emu48 decimal-mode edge
  case instead of silently replacing it with conventional integer arithmetic.

Files changed:

- Adjusted `HPEmuNibble.c` subtraction to reproduce Emu48's byte-wrap and
  invalid-decimal-digit masking behavior exactly.
- Added a regression test for subtracting nibble `F` in decimal mode.
- Appended this entry to `docs/DEVELOPMENT_LOG.md`.

Verification:

- The initial Phase 2 implementation built with the AppKit executable.
- `swift test` passed 8 tests before the edge-case refinement; the final suite
  is rerun after this entry and must pass before commit.

Next step:

- Run the 9-test suite, check the project-authored diff, and commit this Phase
  2 foundation separately from the AppKit/ROM baseline.

## 2026-07-19 — Entry 0008 — Phase 2 foundation accepted

Verification:

- `swift test` passed 9 tests with 0 failures, including real-ROM ingestion,
  per-machine CPU reset, nibble packing, hexadecimal carry, decimal
  carry/borrow, and invalid-decimal-digit compatibility.
- The AppKit executable linked successfully against the expanded C ABI.
- Project-authored diffs passed whitespace checks and contain no SwiftUI
  import.

Outcome:

- The first Phase 2 slice is accepted for its own Git commit.

Next step:

- Port Saturn field selectors and deterministic instruction fetch/step APIs.
