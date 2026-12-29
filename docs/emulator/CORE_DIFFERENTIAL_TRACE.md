# Core differential trace format

Last updated 2026-12-29

`CoreDifferentialTests` records the state that `Emu48LegacyCore` and the frozen historical comparator
`HPEmuCore` can both expose after each instruction. The versioned JSON trace identifies the first
instruction and field that diverge and preserves the full run for later analysis.
Keep `HPEmuCore` frozen. Never add CPU, MMU, IO, Flash, or device behavior to make a comparison pass.

## 1. Top-level structure

`Tests/CoreDifferentialTests/CoreDifferentialTrace.swift` defines the format.
The current `schemaVersion` is `1`.

```json
{
  "scenario": "synthetic-rom-control-flow-v1",
  "schemaVersion": 1,
  "steps": []
}
```

The encoder uses `JSONEncoder.sortedKeys`, leaves slashes unescaped, and ends the output with
exactly one newline. Identical input and state should produce byte-for-byte identical UTF-8 JSON.
Field changes must preserve backward compatibility or increment the schema version. Never silently
reuse a field with a different meaning. The decoder rejects any version other than the current one.

## 2. Per-step fields

Each element of `steps[]` records these fields.

- `index` gives the execution sequence number, starting at 0.
- `instructionWindow` contains the 21 nibbles read at the PC before execution.
  The test checks that the windows match before recording the step.
- `frozenComparatorInstructionNibbleCount` gives the instruction length reported by the frozen
  comparator. LegacyCore does not yet expose a general length field, so this diagnostic value
  stays out of the equality check.
- `legacy` and `frozenComparator` hold the same set of observations from each core after execution.

The shared observations cover the execution PC, opcode prefix, next PC, step and cumulative cycles,
D0/D1, P, carry, decimal mode, return stack pointer, all 8 return stack slots, every nibble of
A/B/C/D/R0–R4, hardware status, shutdown, and the IO/P0 configuration currently comparable across cores.

## 3. First divergence

`firstMismatch` scans in ascending `Step.index` order and reports every differing field of the first
mismatched step in a fixed field order. Reordering the array in an external JSON file cannot change
which step counts as first. A failure can start with the following message.

```text
first mismatch step 3: cycles
```

The complete canonical JSON follows the message. Save it directly from XCTest output as a `.json` file.
Both cores can produce the same incorrect trace. Independent hard-coded expectations, upstream
reference traces, and real-ROM regressions remain necessary.

## 4. Extension rules

1. Prefer new fields drawn from the `Emu48LegacyCore` observation ABI, upstream reference traces,
   or test-layer conversions. Keep the frozen comparator’s implementation unchanged.
2. Add RAM/MMU, IO, Timer, Flash, keyboard, LCD, or peripheral state to the shared structure only
   when both cores expose observations with the same meaning. Clearly name one-sided diagnostics
   and exclude them from equality checks.
3. Give every new scenario a stable `scenario` name, fix its ROM and event sequence, and keep
   independent expectations.
4. File artifacts must retain the trailing newline, UTF-8 encoding, sorted keys, and schema version.

## 5. Standalone legacy CPU observations

For a synthetic HP 50g program, run these commands at the Mac50g repository root.

```sh
tools/legacy-trace/smoke-test.sh
runner=$(tools/legacy-trace/build-legacy-trace.sh)
"$runner" 31AB7000 2
```

The build writes a test executable to a fresh temporary directory and prints its path.
It links the unmodified legacy core, requires a clean core source tree and uses only
the public C ABI. Supply 1–4096 hexadecimal nibbles in fetch order and a decimal
instruction count of 1–1024. No firmware file is read.

The text stream is separate from the XCTest JSON format. Its header is
`saturn-cpu 1 PROGRAM COUNT mac50g-REVISION legacy`, with uppercase program digits
and the abbreviated Git revision at build time. Each instruction produces one line
of `key=value` pairs. Step numbers start at one. Steps, cycles and flags use decimal,
other values use hexadecimal, and `rstk` lists all eight slots with the top first.
Accept output only on exit 0. Invalid arguments return 2. Early shutdown or an
instruction starting outside the program returns 1. The ABI exposes no general
instruction length, so supply complete instructions. Prefetch uses zero-filled padding.
