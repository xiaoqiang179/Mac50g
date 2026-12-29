# Mac50g project plan

Mac50g is a native AppKit calculator emulator targeting the HP 50g, 48GX, 48SX, and 49G.
Each model targets full Emu48+ parity. The calculator assistant is a separate phase 5
experiment with its own acceptance criteria.

## Current work

**Calculator assistant.** The [agent architecture](AI_AGENT_ARCHITECTURE.md#current-status) is the sole
current design and tracks review progress and migration criteria. Only Calculator mode
is available. The HP 50g is the validation baseline. Other models need separate validation
of knowledge, capabilities, execution, and readback.

R5–R7 are paused. Follow the [execution efficiency plan](AI_AGENT_ARCHITECTURE.md#execution-efficiency-plan)
for task-scoped Auto-run, predictable batches and bounded model context. Preserve
the R1–R4 recovery, takeover and readback invariants. Verify both direct object
entry and actual editor and menu work on the isolated HP 50g ROM.

**Emulator.** Follow the [emulator plan](emulator/EMULATOR_PLAN.md#9-current-work). Phases 0 and 1 are
complete. One window can switch between 50g documents and 48GX documents without external
cards. The 48SX and 49G currently support configuration queries only. `Emu48LegacyCore`
is the default runtime. `HPEmuCore` remains a frozen test reference.
The [local SaturnCore pilot](emulator/EMULATOR_PLAN.md#saturncore-pilot)
can run the HP 50g 2.15 image through a headless Swift consumer or a temporary
AppKit session. The local switch preserves the legacy document in memory.
Save conversion and the other devices remain outside the pilot.

The [phase 0–8 deliverables and acceptance criteria](emulator/EMULATOR_PLAN.md#5-phases-and-acceptance-criteria)
are part of this plan. Consult the relevant phase when working on it. Use the
[development log](DEVELOPMENT_LOG.md) to distinguish verified results from planned work.
