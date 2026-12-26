# Contributing to Mac50g

Mac50g runs a calculator ROM in a port of Emu48+. The AppKit application owns windows,
documents, and input. The calculator performs the arithmetic. The optional assistant can
propose operations and explain results through the same running device.

Start with the [conventions](docs/PROJECT_CONVENTIONS.md), [project plan](docs/PROJECT_PLAN.md),
and the most recent [log entry](docs/DEVELOPMENT_LOG.md). The [documentation index](docs/README.md)
links to subsystem guides, compatibility gaps, and acceptance criteria.

## Build a development bundle

Use macOS 13 or later, a Swift 6 toolchain with the macOS SDK, Node.js 20 or later, pnpm,
and Python 3. Run the following from the repository root. The web and assistant dependencies
live in the `tools` workspace. The product website has a [separate npm build](website/README.md).

```sh
pnpm --dir tools install --frozen-lockfile
./script/build_and_run.sh --build
```

The script builds the Swift package and the assistant, assembles `dist/Mac50g.app`,
installs resources and licenses, and checks the bundle. Quit any running Mac50g instance
normally before rebuilding so it can save its session. Omit `--build` to launch after
building. A build requires no ROM, API key, or online model.

Supply your own ROM to run a calculator. Set `HP50G_ROM` or `HP48GX_ROM` to an absolute
local path and use `./script/build_and_run.sh 50g` or `./script/build_and_run.sh 48gx`.
With a 50g ROM available, `./script/build_and_run.sh --verify` starts a separate debug
session, checks for a nonempty LCD dump, and exits. Without that ROM it reports a skipped
launch check. See [ROM identification](docs/emulator/MODEL_EXPANSION_PLAN.md#opening-a-rom) for supported
revisions and [debug CLI](docs/emulator/DEBUG_CLI.md) for state and reset behavior.

## Trace a change through the repository

| Area | Start here | What to verify |
| --- | --- | --- |
| Window, input, or document | [AppKit application](Sources/Mac50g/) and [host](Sources/Mac50gHost/) | Follow [EmulatorSession](Sources/Mac50g/EmulatorSession.swift) across the worker boundary. Check focus, press/release order, and save compatibility. |
| CPU, memory, or I/O | [Core C API](Sources/Emu48LegacyCore/include/Emu48LegacyCore.h) and [migration audit](docs/emulator/EMU48_MIGRATION_AUDIT.md) | Compare with a local read-only Emu48+ reference and capture [differential traces](docs/emulator/CORE_DIFFERENTIAL_TRACE.md). The older `HPEmuCore` is a frozen test reference. |
| Printer | [HP82240Core](Sources/HP82240Core/) and [host tests](Tests/Mac50gHostTests/) | Compare raw bytes and rendered output separately. |
| Calculator assistant | [Current design](docs/AI_AGENT_ARCHITECTURE.md), [agent](tools/packages/mac50g-agent/), [MCP bridge](tools/packages/mac50g-mcp/), and [native and web clients](tools/ai-assistant/) | Trace a proposal through approval, device input, readback, and the final answer. Preserve the model's role in interpreting intent. |
| Language changes | [Native resources](Sources/Mac50gL10n/Resources/) and [web translations](tools/ai-assistant/web/src/i18n.ts) | Check both languages, matching placeholders, and live switching. Preserve calculator output, key legends, user input, and protocol values. |

When this checkout has a `.codegraph/` index, start source navigation with
`codegraph explore "EmulatorSession CalculatorControlService"` or a relevant symbol.
Run `codegraph sync .` after editing source.

## Check your work

```sh
swift test --no-parallel
pnpm --dir tools typecheck
pnpm --dir tools test
```

- For a small native change, start with a filter such as
  `swift test --filter LanguageSwitchTests`. Some tests use local `HP50G_ROM`,
  `HP48GX_ROM`, `HP50G_KML` (Calypso), or `HP48GX_KML` (Real 48GX) inputs. Report
  skips separately from passes.
- The tools suite includes offline evaluation checks. The [evaluation guide](tools/evals/README.md)
  separates offline tests, isolated ROM sessions, and paid model runs. State which you used.
- For device changes, capture input edges, actual stack or printer output, and a
  side-effect-free LCD dump. A hash alone cannot confirm displayed text. Use an isolated
  session for destructive tests. Check the [document format](docs/emulator/CALCULATOR_DOCUMENT_FORMAT.md)
  before changing persistence.
- For documentation, follow the local links, including heading fragments, and check the
  commands against the current scripts. Keep historical evidence distinguishable from
  current instructions.

## Report a problem or submit a patch

[Report a bug](https://github.com/xiaoqiang179/Mac50g/issues/new/choose) with the build,
macOS version, calculator model and ROM revision, initial mode, minimal key sequence,
expected result, and observed result. Include only sanitized evidence. A `.mac50g` document
contains firmware and personal calculator data. Keep ROMs, documents, skin archives,
credentials, raw assistant logs, local manuals, and build products out of issues and commits.

Keep each change independently reviewable and reversible. Explain critical constraints
in short English comments, add regression coverage, and append an English entry to
[the log](docs/DEVELOPMENT_LOG.md) in the same commit. Use an English Conventional Commit
such as `fix(keyboard): release held keys on cancel`. Run `git status --short`,
`git diff --check`, and `git diff --cached --name-status` before committing.
In your pull request, describe the behavior, evidence, remaining gaps, and any compatibility
or authorization effects.
