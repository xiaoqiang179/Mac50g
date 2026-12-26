# HP 50g replay of fixed key sequences

This directory covers all 100 cases in the Mac50g Agent v1.1 main suite. Replay checks
device behavior for known key paths. The script never calls a model, connects to a
running Mac50g instance, or accesses user documents, autosaves, or printer rolls.
Use the [review guide](../GUIDE.md) separately to assess whether the agent understood
the request, respected authorization, and replied correctly.

## Offline checks

With Node.js 20 or later, pnpm, and the tools dependencies installed, run these commands
from the repository root. No ROM is required.

```sh
pnpm --dir tools --filter @mac50g/shared build
node tools/evals/rom/check.mjs
```

The script checks the initial stack and empty paper roll, each segment's record,
unchanged state across zero-key segments, and total key counts. It also decodes raw
objects with the shared package to check the original expressions, limit conditions,
results, and preexisting stack levels for calc-01 through calc-04. For matrix-02, it
recomputes the rank of the actual 10 × 10 matrix using integer elimination. For multi-09,
it expands the determinant of the 3 × 3 matrix along the first row and checks the original
matrix. These six checks do not cover the full semantics of the other cases.

## Replay on the actual ROM

Use Python 3.9 or later, Clang, a SwiftPM debug build of the current source, and a locally
obtained HP 50g 2.15 packed ROM you have permission to use. The default path is
`emu48/hp4950emurom/rom.49g` in the repository. You can set `HP50G_ROM` to another copy of
the baseline file. The script checks the SHA-256 before startup. Missing inputs or
dependencies, unknown case IDs, unstable readings, and mismatches all produce nonzero
exit status. Run these commands from the repository root.

```sh
swift build
python3 -B tools/evals/rom/replay.py --quick
python3 -B tools/evals/rom/replay.py --show calc-01 calc-02
python3 -B tools/evals/rom/replay.py
python3 -B tools/evals/rom/replay.py --trim basic-05 exact-07
```

When running Python or Node.js from `tools/`, remove the leading `tools/` from script paths.
The quick suite selects cases 01 and 02 from each category for 20 cases and 57 checkpoints.
The full suite has 100 cases and 281 checkpoints. Set `--jobs` to control the number of
concurrent cases (default 3). Each case cold-starts in its own process and initializes
its own printer. The probe builds in a temporary directory and receives the ROM only
through standard input. It leaves no machine state file on exit.

The probe advances the CPU and devices through the C ABI in fixed cycle increments.
After a cold start, it presses F6 twice, sets RPN and DEC, and applies `setupKeys` from
the [paths](../paths.jsonl). Here `>` means hold and `<` means release. The default
starting stack contains only the integer 73. ALG cases switch back to algebraic mode
during setup and begin with an empty stack.

For each user turn, the probe runs `segments` in order, preserving state between them.
At the start and after every segment, including empty segments, it waits for idle and
takes two readings. It compares every LCD pixel, the raw objects at each stack level,
and the paper columns. On a mismatch it prints the actual frame. Use `--show` to inspect
all frames after the paired readings. A terminal width of at least 131 columns works best.

After the selected original paths pass, `--trim` removes one actual press at a time and
reruns each case from the start. This takes considerably longer. It compares frames only
at the end of each user turn and checks the total, identical final states, and positions
with unstable evidence against the [single-key deletion records](deletions.jsonl).
Turn, segment, and key indices start at 1. Even when the final state is identical, check
that the operations satisfied the original request. For example, squaring in basic-05
can hide an omitted minus sign.

## Baseline and Python API

The [device records](frames.jsonl) retain the original v1.1 checkpoints. The first frame
of each case records setup. Each subsequent frame records one segment.

- `lcdZ` is a 131 × 80 LCD bitmap packed row by row, most significant bit first, compressed
  losslessly with zlib, and encoded as Base64.
- `rpl` stores each object's hexadecimal nibble string, beginning at the top of the stack.
- `paper` stores hexadecimal paper columns, 166 per row, with the low bit at the top of
  each column.

Only assertion data for fixed evaluation cases is stored. You can reuse the probe from
Python at the repository root. Each call to `run` or `capture` cold-starts the calculator
and returns the initial and per-segment results after the paired reads. The `lcd` value
is the decompressed 1,310-byte bitmap. The `rpl` and `paper` fields use the formats above.

```python
import tempfile
from tools.evals.rom import replay

paths = replay.entries(replay.HERE.parent / "paths.jsonl")
with tempfile.TemporaryDirectory() as tmp:
    probe = replay.build(tmp)
    frames = probe.capture(paths["basic-02"])
    other = probe.run(paths["basic-02"]["setupKeys"], [["two", "enter", "three", "add"]])
    print(replay.screen(other[-1]["lcd"]))
```
