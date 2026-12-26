# Mac50g engineering documentation

New to the project? [Build the app and trace a change](../CONTRIBUTING.md).
Before working on the code, read the [conventions](PROJECT_CONVENTIONS.md),
[project plan](PROJECT_PLAN.md), and latest [development log entry](DEVELOPMENT_LOG.md).

## Where to start

The native application hosts a single running calculator. The host coordinates keyboard
events, document state, and display readback with the emulator. The optional assistant
communicates with the host through the control service. The
[agent architecture](AI_AGENT_ARCHITECTURE.md#current-status) is the current design for assistant work.
Use the [evaluation guide](../tools/evals/README.md) to reproduce a result.

| Task | References |
| --- | --- |
| Use Mac50g | [Overview](../README.md) · [Keyboard shortcuts](emulator/KEYBOARD_SHORTCUTS.md) · [Assistant setup](../tools/ai-assistant/README.md) |
| Check emulator support | [Phases and acceptance](emulator/EMULATOR_PLAN.md#5-phases-and-acceptance-criteria) · [Emu48+ migration audit](emulator/EMU48_MIGRATION_AUDIT.md) · [Model differences](emulator/MODEL_EXPANSION_PLAN.md) |
| Investigate state or input | [Document format](emulator/CALCULATOR_DOCUMENT_FORMAT.md) · [Debug CLI](emulator/DEBUG_CLI.md) · [Differential traces](emulator/CORE_DIFFERENTIAL_TRACE.md) |
| Identify a key, command, or glyph | [Key legends](reference/HP50G_KEY_FUNCTIONS.md) · [RPL objects and commands](reference/HP50G_RPL_COMMAND_TABLE.md) · [Bitmap fonts](reference/HP50G_SYSTEM_FONT_EXTRACTION.md) |
| Trace a device operation | [ROM](emulator/HP50G_ROM_REVERSE_ENGINEERING.md) · [SD card](emulator/HP50G_SD_BUSCC_REVERSE_ENGINEERING.md) · [Printer](emulator/EMU48_MIGRATION_AUDIT.md#built-in-hp-82240b) · [Saturn references](../reference/README.md) |
| Follow an assistant request | [Request lifecycle](AI_AGENT_ARCHITECTURE.md#request-lifecycle) · [Inspect a run](AI_AGENT_ARCHITECTURE.md#investigating-a-run) · [Manual retrieval regression](../tools/evals/README.md#manual-retrieval-regression) |
| Look up an HP 50g operation | [English and Chinese chapters](../tools/ai-assistant/skills/hp50g-user-guide.md#chapter-sources) · [Offline chapter search](../tools/ai-assistant/README.md#read-the-english-chapters-offline) |
| Connect a client | [Agent service](../tools/packages/mac50g-agent/README.md) · [MCP bridge](../tools/packages/mac50g-mcp/README.md) |
| Prepare a release | [Packaging](release/RELEASING.md) · [Notices](../NOTICE.md) · [Source matrix](release/THIRD_PARTY_SOURCE_MATRIX.md) · [Website](../website/README.md) |

By default, `rg` skips specialist directories and the [archive](archive/README.md).
Specify a directory explicitly, for example `rg RPL docs/reference`. Consult archived
material only for historical decisions and evidence.
