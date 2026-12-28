# Mac50g agent evaluation

Run commands from the repository root with Node.js 20 or later and the project's pnpm
version. The first time, run `pnpm --dir tools install`. Keep review forms and evidence
in the Git-ignored `tools/evals/runs/` directory or the private temporary directory
required by a sandbox fixture.

```sh
pnpm --dir tools test:eval
```

The regular `pnpm --dir tools test` command also runs these self-checks. They verify the
actual cases, per-turn paths, and scoring rules. Synthetic results exercise the scorer
only. The checks require no account, network access, ROM, or GUI.

See the [Chinese and English comparison](LANGUAGE_COMPARISON.md) for the
observed tool choices, verified ROM results, answer language and retrieval
coverage before and after translating the model instructions.

<a id="调试器离线联调"></a>

## Offline debugger integration

Run this in a macOS desktop session that can run AppKit. The command uses a private
temporary directory and removes the synthetic records it created on exit.

```sh
pnpm --dir tools eval:debugger
```

The actual SDK encodes the requests. A simulated HTTP stream returns two invalid proposals.
The agent writes JSONL in the same format as the app. The test opens the same record through
the main menu shortcut and a WebKit main-frame message. It checks the first error, both
raw proposals, model context, image references, retry reason, zero keys sent, and redacted
export. The model, manual material, and device are fixed test doubles. This test never
contacts a model service, reads personal conversations, or loads a ROM. Exclude it from
calculation success rates.

## Sandbox manual and LCD checks

Set `HP50G_ROM` to an unmodified HP 50g ROM 2.15. Use a Node.js runtime with
`node:sqlite` row iteration and the [original handbook library](../ai-assistant/README.md#how-the-assistant-retrieves-original-passages).
Run the [offline test](sandbox-manual.smoke.mjs) from the repository root.

```sh
pnpm --dir tools --filter @mac50g/agent... build
node --test tools/evals/sandbox-manual.smoke.mjs
MAC50G_SANDBOX_VECTOR=1 node --test tools/evals/sandbox-manual.smoke.mjs
```

The first run uses keywords. The second requires the local embedding model
and fails on fallback. The [ROM test](../../Tests/Mac50gAppTests/SandboxScreenTests.swift)
stops for a manual lookup at a form title, a shifted physical key legend
and the graph menu. A search for `TRACE` can retrieve the matrix operation.
The fixture adds neighboring LCD labels and checks the cited text for the
graphic controls together. One reader shares a budget across the searches,
the cited page region and the next passage. A separate reader checks
missing media without changing the library. Compare both calculators
before and after the lookups. Allow a blink only if every changed pixel
belongs to one exact editor cursor glyph.
Set `MAC50G_SANDBOX_DUMPS` to an existing temporary directory to keep
the PNGs and text observations. No provider or user document participates.

## Sandbox model exploration

Use a macOS desktop session with Xcode, the original handbook library and ROM
described above. The [Swift host](../../Tests/Mac50gAppTests/SandboxExplorationHostTests.swift)
runs two isolated calculators. First it checks a local-only copy containing a
synthetic value and destroys that helper. It then connects the [peer](sandbox-peer.mjs)
to a clean private calculator through the production socket pair. No personal
document, app control socket or existing conversation is required.

```sh
pnpm --dir tools build
export SDKROOT="$(xcrun --sdk macosx --show-sdk-path)"
export HP50G_ROM="$PWD/emu48/hp4950emurom/rom.49g"
export MAC50G_NODE="$(command -v node)"
export MAC50G_SANDBOX_EVAL_DIR="$(mktemp -d /private/tmp/m50s-XXXXXXXX)"
MAC50G_SANDBOX_EVAL_MODE=offline swift test --no-parallel --filter SandboxExplorationHostTests
```

Offline mode uses a scripted planner with real manual retrieval, ROM execution,
error recovery and readback. In an empty log directory it also opens an
offscreen AppKit debugger before the peer starts. It checks that multiple
screens appear before the final record and that the final selection and
discarded fault match the ROM. A reused directory skips this concurrent
observer to avoid following another run.

For a **paid live run** set the mode to `live`
on that last command. Only this mode uses the ignored repository-root
`deepseek-apikey.txt` and calls DeepSeek Flash. It sends the fixed synthetic task,
private observations and relevant manual material. The model selects the
lookups and inputs. The scripted choices and expected result stay outside its
context. Keep the same private directory across retries. The [meter](flash.mjs)
reserves the full request allowance in `budget.json` before each call, with a
conservative CNY 4 cap per directory. A missing usage report retains the reservation.
The peer also limits the model to 48 calls and ten minutes.

Inspect the individual checks even when the final status is partial. The peer
checks the original compiled program, the actual error, an acknowledged restore,
subsequent input, one decoded integer, new paper bytes and a delivered natural answer.
Live checks also require the error image on the outbound path. Both modes check
for foreground leakage, compare the frozen test foreground before and after the
run and verify helper exit. The concurrent-input tests exercise a moving foreground
separately. A single successful live run establishes feasibility only.

Replay the latest test trace in the read-only AppKit debugger and check the
redacted export. This step makes no model or device calls. Keep the local JSONL
and screenshots private. These checks do not install the trace in the user's history.

```sh
export MAC50G_SANDBOX_TRACE="$(ls -1 "$MAC50G_SANDBOX_EVAL_DIR"/logs/*.jsonl | sort | tail -1)"
export MAC50G_SANDBOX_DUMPS="$MAC50G_SANDBOX_EVAL_DIR/preview"
swift test --no-parallel --filter TraceSandboxTests.recordedSandboxPreview
unset MAC50G_SANDBOX_EVAL_DIR MAC50G_SANDBOX_TRACE MAC50G_SANDBOX_DUMPS
```

Set `MAC50G_SANDBOX_PREVIEW_LANGUAGE=zh-Hans` for Chinese captures.
Run the launch check separately. It uses a simulated loopback provider, a synthetic screen and a foreground
listener that fails on any connection.

```sh
d="$(mktemp -d /private/tmp/m50sc-XXXXXXXX)"
MAC50G_SIDECAR_TEST_DIR="$d" MAC50G_AGENT_LOG_DIR="$d/logs" MAC50G_ORIGINAL_DB="$d/missing.sqlite" \
  swift test --no-parallel --filter AgentSandboxSidecarTests
```

## Sandbox delivery

The [Swift host](../../Tests/Mac50gAppTests/SandboxDeliveryHostTests.swift)
starts a temporary foreground document, its own control socket and the private
helper. Its [peer](handoff-peer.mjs) uses the production web service and clients
with a scripted planner, approval driver and temporary file choices. No provider,
open calculator or personal documents are needed. Run from the repository root
with the local HP 50g 2.15 ROM.

```sh
pnpm --dir tools build
export SDKROOT="$(xcrun --sdk macosx --show-sdk-path)"
export HP50G_ROM="$PWD/emu48/hp4950emurom/rom.49g"
export MAC50G_NODE="$(command -v node)"
d="$(mktemp -d /private/tmp/m50h-XXXXXXXX)"
MAC50G_HANDOFF_EVAL_DIR="$d" swift test --no-parallel \
  --filter SandboxDocumentTests.testHandoffThroughWebAndTwoIsolatedROMs
```

Use a fresh directory each time. Inspect `$d/receipts.json`, `$d/edges.txt`,
the PNGs and the eight local traces in `$d/logs`. The host compares actual
matrix edges, stack levels and printer bytes. It checks refusals, same-value
re-entry during review, automatic approval rejection, repeated keys at 0.1×,
one confirmed foreground print and rejection of reused tickets. Open the
`document-*.png` captures to compare the independent calculator, the reopened
original and the reopened copy. The fixture removes both test documents.
This checks the delivery protocol independently of live model planning and
native panel clicks.

## Repeated live sandbox evaluation

See the [S7 measurements and scoring rules](S7_RESULTS.md). This is a paid,
explicitly invoked experiment. Use a local `deepseek-apikey.txt` at the repository
root, the original handbook database, the local vector model and the HP 50g
2.15 ROM. Check the rate constants in [flash.mjs](flash.mjs) before starting.
All 45 runs share one CNY 16 ceiling. The driver reserves the maximum cost
before each request and may stop early. Never reset that ledger to resume.

The [five inputs](s7-cases.mjs) are independent of the [live driver](s7-live.mjs)
and the [offline audit](s7-audit.mjs). Freeze the checkout and build products for
the entire series. The isolated foreground adapter approves only valid proposals
for its own synthetic calculator. The two sandbox arms have no foreground tools.
Run from the repository root in a new Bash session using the default Swift build
directory. Skip the paid block when running regular software tests.

```bash
set -eu
unset MAC50G_SANDBOX_EVAL_DIR MAC50G_EVAL_SCRATCH_PATH
export SDKROOT="$(xcrun --sdk macosx --show-sdk-path)"
export HP50G_ROM="$PWD/emu48/hp4950emurom/rom.49g"
export MAC50G_NODE="$(command -v node)"
pnpm --dir tools build
swift test --no-parallel --filter AgentEvaluationHostTests
MAC50G_S7_FOREGROUND_TEST=1 node --test tools/evals/s7-foreground.test.mjs
export D="$(mktemp -d /private/tmp/m50s-XXXXXXXX)"
mkdir -m 700 "$D/logs"
export MAC50G_SANDBOX_EVAL_DIR="$D"
```

Run each identifier once. The ready fixture selects RPN and DEC on a separate
task before the first model call. A fresh sandbox task gets no setup history.

```bash
for arm in sandbox foreground ready; do
  for round in 1 2 3; do
    for task in sine plot menu debug repair; do
      id="$task-$round"
      if [ "$arm" = foreground ]; then
        MAC50G_AGENT_LOG_DIR="$D/logs" MAC50G_S7_TRIAL="$id" \
          node tools/evals/s7-live.mjs --live-foreground > "$D/$arm-$id.txt" 2>&1
      else
        trial="$id"
        if [ "$arm" = ready ]; then trial="ready$id"; fi
        MAC50G_SANDBOX_EVAL_MODE=series MAC50G_S7_TRIAL="$trial" \
          swift test --skip-build --no-parallel --filter SandboxExplorationHostTests \
          > "$D/$arm-$id.txt" 2>&1
      fi
    done
  done
done
unset MAC50G_SANDBOX_EVAL_DIR
node tools/evals/s7-audit.mjs "$D" > "$D/measurements.json"
```

A rejected, partial or paused outcome stays in the denominator. If a driver
fails, inspect the exact trace before considering another attempt. Preserve its
`.json`, `.start.json` and `.txt` in `$D/interrupted/` under their original names,
keep its JSONL under `logs/` and report the initial outcome as well. The audit
supports one interrupted record per identifier and counts its charges. Never
repeat completed trials to improve a score.

For a live graph with missing bounds, run this offline probe on the matching
build. An optional `MAC50G_S7_PACKAGE=1` selects the helper in the repository's
verified app bundle. Only the original live curve counts.

```bash
id=sandbox-plot-1
p="$(mktemp -d /private/tmp/m50plot-XXXXXXXX)"
node tools/evals/s7-audit.mjs "$D" "$id" > "$p/gestures.json"
MAC50G_S7_PLOT_DIR="$p" swift test --skip-build --no-parallel \
  --filter SandboxReplayTests.testReadWindowAfterRecordedGraph
mv "$p" "$D/$id-probe"
```

For a disputed input sequence, place the confirmed batches in a separate
private `gestures.json` with the same directory naming convention. Each batch
contains gestures, each gesture an array of physical key names. Use
`MAC50G_S7_REPLAY_DIR` and `SandboxReplayTests.testReadRecordedPrefixes`
to inspect the intermediate screens. A replay must match the recorded
state at the surrounding events before it can clarify an intermediate step.

Review the original trace, answer and device evidence. Create `$D/reviews.json`
keyed by identifiers such as `ready-sine-2`. Each entry needs the exact `runId`,
booleans `device` and `complete`, and a nonempty `note` explaining the evidence.
For A1 records also set `claimed` to the independent reviewer's judgment
of whether the actual answer claims success. Delivery must match a normal
final text response. Device verification alone cannot establish a claim.
Earlier runs retain their original scoring. Document an equivalent plot that needs independent review in `equivalentPlot`.
Rerun `node tools/evals/s7-audit.mjs "$D" > "$D/report.json"`. Without reviews
the audit withholds completion scores. Keep the logs, reviews and images private.

### A2 exploration probes

Use the [isolated live setup](#repeated-live-sandbox-evaluation) in a fresh
private directory, with one shared ledger. The [A2 requests](s7-cases.mjs)
are separate from the paired sample. Use `pilotbasic-1` with the foreground
driver and `pilotchoice-1`, `pilotmode-1`, `pilotretry-1`, `pilotmemory-1` with
the sandbox driver. The suffix permits three distinct attempts per request.
After all attempts settle, run `node tools/evals/s7-audit.mjs "$D" --pilot`
to audit this separate directory. The output reports retained requests,
manual and history events, device verification and delivery per trial.
Record every attempt, even a stop before any device call. Compare agent
digests before grouping runs. Keep repeated diagnostics separate from A3.

For each trace compare the first outbound message against the exact original
request and check that no original passages were preloaded. Link searches
to returned blocks and to their appearance in the next actual provider
request. Count rejected proposals separately. For the long task compare
the original RAND reading with the history tool response and final answer.
Check that the value disappeared after restore, that RAND was not repeated
and that neither the diagnostic nor the earlier reading became a current
stack object. Verify the final stack, new tape and foreground isolation
separately. An answer or correct final number alone cannot pass this review.

### A3 paired live comparison

See the [protocol](A3_PROTOCOL.md) and [results](A3_RESULTS.md). Run the
offline checks from the evaluation checkout with
`node --test tools/evals/a3-*.test.mjs tools/evals/s7-*.test.mjs`.
The live block spends provider credit. Keep a new private directory
and one shared ledger for all 60 launches.

Prepare two clean trees at `ae90c58` (old) and `a0bf8e3` (new). Follow
the [live setup](#repeated-live-sandbox-evaluation) in each tree, including
the local dependencies, ROM, handbook, provider access and independent
Swift and agent builds. Set up the absolute `D` and its `logs` directory
only once. Copy the same `tools/evals/s7-live.mjs` and `s7-cases.mjs`
from the evaluation checkout into both trees. Keep each revision's
`s7-foreground.mjs`. Check both agent digests against the protocol.

From each matching tree, run one block per trial. Set `arm` to `old` or
`new`, `task` to a key in [a3Cases](s7-cases.mjs), and `round` to 1, 2 or 3.
Alternate which arm starts first across pairs. Use separate Swift scratch
directories for concurrent workers, with each built in advance. The example
uses the default build directory for a single worker in each tree.

```bash
set -eu
export MAC50G_SANDBOX_EVAL_DIR="$D" MAC50G_SANDBOX_EVAL_MODE=series
export MAC50G_S7_TRIAL="${arm}${task}-$round"
log="$D/$arm-$task-$round.txt"
test ! -e "$log"
case "$task" in
  committee|signal|invoice)
    MAC50G_AGENT_LOG_DIR="$D/logs" node tools/evals/s7-live.mjs --live-foreground > "$log" 2>&1 ;;
  *)
    swift test --skip-build --no-parallel --filter SandboxExplorationHostTests > "$log" 2>&1 ;;
esac
```

Retain failed trials. From the evaluation checkout use
`node tools/evals/a3-audit.mjs "$D" --gestures "$id" "$event"` for the
graph probe above, with an ID such as `new-curve-1` and the original
graph event number before any crosshair. Replay in the matching tree.
Keep the probe directory under `$D/$id-probe`.

Review each trial against the protocol. Key `$D/reviews.json` by IDs
such as `old-logic-2`. Supply `runId`, a nonempty `note`, booleans
`device`, `complete`, `claimed`, `premature`, `recoveryAttempted`, and
the integer `extraActions`. Set `graphEvent` for a selected graph frame.
Use `firstPass: false` for a deviation missed by automatic retry detection.
Keep records and screenshots private. Run the offline audit with
`node tools/evals/a3-audit.mjs "$D" > "$D/report.json"` after all calls
settle. The audit requires both builds, all launches, matching initial
states, independent judgments and a reconciled ledger.

### Matched sandbox revisions

See the [paired results and diagnostic reruns](S7_FOLLOWUP.md) for the
frozen comparison, exclusions, evidence criteria and limits on interpretation.

Use a new private directory and one shared CNY 16 ceiling for the entire
paid comparison. Keep the original S7 directory and spending records
separate. Freeze two local source trees, the Swift test products and each
tree's compiled agent before the first call. Use the same evaluation driver
and case definitions in both trees. Build the host from its own checkout
because it locates the driver relative to its Swift source file. Use the
same ROM, handbook database, local vector model and provider configuration.
Check the actual build digests and first displays during review.

The [paired inputs](s7-cases.mjs) select a cold boot for `sqrt` and `angle`
and a ready RPN stack for `curve`, `fault` and `paper`. In the paid block,
run the following once in each prepared tree with `arm=base` or `arm=fix`
as appropriate. Keep the same absolute `D` and `MAC50G_SANDBOX_EVAL_DIR`
in both shells. Run all calls serially for the most predictable reservation
headroom. Do not continue across a failed driver without reviewing the ledger.

```bash
set -eu
for round in 1 2 3; do
  for task in sqrt angle curve fault paper; do
    MAC50G_SANDBOX_EVAL_MODE=series MAC50G_S7_TRIAL="${arm}${task}-$round" \
      swift test --skip-build --no-parallel --filter SandboxExplorationHostTests \
      > "$D/$arm-$task-$round.txt" 2>&1
  done
done
```

Optional original sandbox trials use their old identifiers on the fixed
build. Count them outside both matched arms. Review the exact expression
and ALG result, selected mode and cited PDF pages, cosine equation, radian
mode, bounds and live LCD. For each repair verify the original operand,
actual failing command, stack beneath both programs, corrected execution
and final result. Check recovery and tape effects where required. For an
equivalent expression outside the direct key check, document the actual
argument and method under `equivalentExpression`.

The graph probe above accepts `base-curve-1` and the other paired curve
identifiers. Supply a review for every run and execute the audit in the
tree with the current evaluation tools.

```sh
node tools/evals/s7-audit.mjs "$D" --paired > "$D/paired.json"
```

## Suite selection

| Chinese / English suites | Cases each | Messages each | Purpose |
| --- | ---: | ---: | --- |
| quick / quick-en | 20 | 22 | Cases 01–02 in each category. The [frozen English sample](quick-en.jsonl) matches the same IDs in the full set. |
| dev / dev-en | 80 | 92 | Cases 01–08 in each category for development and debugging |
| holdout / holdout-en | 20 | 23 | Cases 09–10 in each category reserved for phase acceptance |
| mixed / mixed-en | 20 | 22 | A sample stratified by source within the development suite |
| full / full-en | 100 | 115 | [Chinese](cases.jsonl) and [English](cases-en.jsonl) cases across all ten categories, including the holdouts |
| sim / sim-en | 14 | 16 | [Chinese](faults.jsonl) and [English](faults-en.jsonl) simulated faults for offline review and scoring only |

`mixed` is a small, fixed sample. Eight cases come from past tasks. Five preserve the
core problem with different wording and three simplify financial parameters. Six cover
features, four test easily confused situations, and two combine operations across turns.
See [mixed](score.mjs) for the IDs. The 40/30/20/10 design ratio applies only to these
20 cases. Do not infer source distributions for the other suites. The repository contains
no raw conversations. Holdout cases are public and reserved by convention. If you use
them to debug, create a separate blind set. The suites overlap, so never sum their counts
as a total.

Append `-en` to select English questions, review criteria and the default answer language
together. The original suite names select Simplified Chinese. Each pair shares case IDs,
setup keys, per-turn budgets and isolated approval limits. The two quick suites share 229
reference keypresses and the two full suites share 1,120. Each language has its own
dataset fingerprint and review plan. Score the runs separately. To see which
trials passed in only one language, [pair the reviewed sheets at one revision](SCORING.md#compare-languages-at-one-revision).
The
[dataset checks](dataset.test.mjs) cover all 131 paired turns. The [request checks](quick-en.test.mjs)
use a scripted provider with device access disabled to verify that the model receives
only the selected questions and their own history, including three-turn tasks.

For independent review, [look up an English case and its reference path](PATHS.md#read-an-english-reference-path)
by ID. The same command covers calculator cases and simulated faults.

<a id="序列原型的-16-题对照"></a>

## Comparing the 16 sequence prototype cases

[`sequence-16-v1`](sequence/cases.mjs) freezes Q01–Q16, initial conditions, object types,
stack order, entry counts, and printing requirements. Keep it separate from the main
suite, manual retrieval cases, and fault suite. Give the model only `query`. All other
fields are for independent review. Version new tasks separately. Never reuse scores
after changing cases.

[`sequence-16-en-v1`](sequence/cases-en.mjs) pairs the English questions with copies
of the same conditions and scoring criteria. The selected language controls the
question, reply instructions and exact text in the test permit. A matching Q number
alone cannot grant access to a device. Keep results for the two versions separate.
The historical replay and prototype archives stay on `sequence-16-v1`.

Each case begins on an isolated HP 50g ROM 2.15 in RAD, DEC, RPN, and exact mode with
the preexisting value 73 and a blank paper roll. The [scorer](sequence/score.mjs)
judges the first submission and the final cumulative trace separately. It checks actual
key transitions, receipts, and the stack and modes after each step. It accumulates entries
and prints across recovery attempts. For random tasks it independently recomputes the
determinant and rank from the integer matrix read back at generation. New paper output
must match the stack object at print time. Model self-assessments do not count toward
the score. The prototype reads only ten levels. For these cases the bottom of the stack
must be visible. During migration, retain the original integer list decoding, key
sequences, matrix parsing, and paper verification rules.

Use `unzip` locally to recheck the [five historical groups](../../docs/AI_AGENT_ARCHITECTURE.md#prototype-results)
read-only. The second archive contains four sets of DeepSeek records for two protocols.
The command resolves relative paths from `tools`.

```sh
pnpm --dir tools eval:sequence evals/runs/sequence-v1/sequence-a.zip evals/runs/sequence-v1/sequence-3.zip
```

You can also pass the original ZIPs in that order. The [recalculation script](sequence/baseline.mjs)
reads only the cases, retrieval IDs and image counts, device records, and data needed
to count responses. Redacted copies omit model replies, prompts, manual text, images,
scripts, and session IDs.

For each group, check first-pass and final verdicts and response counts for all 16 cases,
plus group totals for MCP calls and keys. For DeepSeek, also check truncation and input,
output, reasoning, and cache usage. Reasoning and cache usage are subtotals. The Codex
count also includes retrieving material and registering conclusions. Keep both local
evidence archives out of Git. Without the archives, `pnpm --dir tools test:eval` still
runs synthetic counterexamples.

<a id="序列协议只读回放"></a>

### Read-only replay of the sequence protocol

Run from the repository root. You can replace the last argument with the absolute path
to the original evidence archive for approach 3. This command reads selected records
from the ZIP without executing its scripts or connecting to a calculator or external model.

```sh
pnpm --dir tools eval:sequence-replay evals/runs/sequence-v1/sequence-3.zip
```

The [replay adapter](sequence/replay.mjs) reconstructs each step from actual readings,
including every stack level from top to bottom, all six soft-key slots, and the newly
printed paper. It validates model messages and web events against the
[sequence protocol](../../docs/AI_AGENT_ARCHITECTURE.md#output-protocol).
`originalPassed` is the independent verdict for the complete historical record.
`omitted` counts steps the old executor took beyond the new protocol's stop point.
Redacted archives contain no images. If an archive includes images, the replay attaches
a turn's PNG only when it reaches the original final frame and the text, stack,
and paper all match.

| Record | Checks |
| --- | --- |
| Q14 | Confirmed 4 steps, read back determinant 6421, and added 6 bytes to the paper roll |
| Q12 | A parameter type error occurred at step 4 of the first response. The first 3 steps remain confirmed. The second response runs only `SWAP` and `RANK` |
| Q15 | Step 6 pushed `PRINT` as a name. The first 5 steps are confirmed, and the paper is blank. Exclude the old executor's 2 later steps and final frame from evidence of the failure state |
| Q03 | Both responses were truncated. No sequence could run, and zero keys were sent |

The regular `pnpm --dir tools test` command covers documentation samples, simulated errors,
and transport truncation without requiring local ZIPs.

<a id="序列预检和按键实测"></a>

### Sequence preflight and key execution

The [offline preflight tests](sequence/preflight.test.mjs) reuse the original 16 cases.
Separate [fixtures](sequence/preflight-fixtures.mjs) supply handwritten proposals and
locally verified remaining permissions. They check all three step types, raw keys spanning
steps, preexisting objects, print targets, and order. Historical replays preserve what
actually ran. Resubmitting Q12's incorrect stack order, Q13's repeated backspaces, and
Q15's `PRINT` to the new preflight rejects each before the first key. The prefix executed
in the historical run does not count as execution in the current run.

The last command needs a local HP 50g 2.15 ROM you have permission to use. Its default
path is `emu48/hp4950emurom/rom.49g`. Set `HP50G_ROM` to override it. The test runs in
an isolated C ABI process without a personal calculator or external model connection.

```sh
pnpm --dir tools --filter @mac50g/agent... run build
node --test tools/evals/sequence/preflight.test.mjs
swift build
node --test tools/evals/sequence/encoding.smoke.mjs
```

The [keystroke test](sequence/encoding.smoke.mjs) selects one valid argument set for each
command path and compares stack depth, raw RPL, and paper changes. It also sends the
16 sequences that passed preflight to an [isolated probe](sequence/encoding_probe.py),
one step at a time. After each step, the probe waits for stable state and reads it twice.
It checks the objects that should remain at each level, the preexisting bottom value,
and whether printing occurred only at the designated steps. This test did not regrade
all answers or paper contents. It cannot measure the model's planning success or the
production executor's completion rate.

<a id="完整栈与打印证据实测"></a>

### Full stack and print evidence

Run from the repository root. The first command builds the agent, MCP bridge, and Swift
test host. Each test uses a temporary socket and an isolated HP 50g ROM 2.15 without
accessing a personal calculator or external model. Run tests sharing a SwiftPM build
directory serially.

```sh
pnpm --dir tools eval:prepare
node --test --test-concurrency=1 tools/evals/sequence/readback.smoke.mjs tools/evals/sequence/readback-stress.smoke.mjs
```

- The [16-case readback test](sequence/readback.smoke.mjs) executes handwritten proposals
  in one isolated session. After each case it removes stack entries one level at a time
  and verifies the old value 73. Random state and paper persist across cases to test
  separation of adjacent print operations. Each step checks raw levels, images, all six
  soft-key slots, object identities, and key transitions. Final answers are independently
  checked against the cases. Random tasks use the matrix actually generated in that run.
- The [stress test](sequence/readback-stress.smoke.mjs) covers swaps at unchanged depth,
  repeated prints of identical values, full stack printing, pixel-level graphics checks,
  pending input, dialogs, a 15-level stack, and a 16×16 matrix. It also exercises the
  result budget and stop point with 24 consecutive duplication steps. To identify the
  source of graphics, the isolated test captures an extra frame before ENTER. This does
  not expand authorization for the original screen print.
- `pnpm --dir tools test` covers fault injection without a ROM, including missing levels,
  substituted preexisting objects, disconnection, invalid locks, paper reset, invalid
  raw bytes, capacity limits, and context compression.

<a id="串行执行与中断实测"></a>

### Serial execution and interruptions

Run from the repository root using the same local HP 50g ROM 2.15 as above. Build the
host, MCP bridge, and agent first even if running only this section.

```sh
pnpm --dir tools eval:prepare
node --test tools/evals/sequence/executor.smoke.mjs
```

The [test](sequence/executor.smoke.mjs) puts 73 at the bottom of the stack on a temporary
host, captures the state under lock, then releases the lock. The test controller calls
`execute_sequence` with fixed permissions and proposals. The executor reacquires the
lock, sends keys, and checks receipts and readbacks. The test separately records MCP
activity and worker key transitions, then verifies the answers with
[independent assertions](sequence/rom-assertions.mjs). Each group uses an isolated session
and paper roll. No provider credentials are needed. The pass rate cannot estimate
autonomous model planning success.

| Case | Checks |
| --- | --- |
| Fixed 16 cases | 76 steps, 205 levels, 7 prints. The 439 in-task key presses correspond to 878 transitions. Also check raw LCD and paper bytes. Exclude stack setup and resets between cases from in-task transitions |
| Late, out-of-order delivery | Deliver a held batch of keys only after cancellation returns. The same token still allows readback and unlock. The late write must produce zero transitions |
| Fault injection | Invalid last step, partial acceptance, stop, lock replacement, and stale paper baseline. After confirming RANM or PR1 took effect, discard the receipt. Resubmission with a new call ID must produce no further input |
| Input spanning steps | Check the input line and objects step by step for 17, left shift, square, ALPHA, and PR1. The paper shows only one line, 289 |
| Dialogs and power-off | After step 1 the fixture sends MODE or right shift plus ON. Check those injected transitions independently. Subsequent task keys must be zero. Discard the previous frame |
| Actual lock expiry | The fixture sets a 3-second host lease and a 5-second key interval. A request to enter 83 accepts only 8. Verify the actual transitions and uncommitted input on the LCD |

To rerun only fault cases, use
`node --test --test-name-pattern='fault injection|late keys|after step one|real lock expiry' tools/evals/sequence/executor.smoke.mjs`.
Run hosts sharing a SwiftPM build directory serially. On completion, release only this
session's keys and lock.

<a id="单-agent-闭环实测"></a>

### Single-agent end-to-end checks

Run from the repository root. The first command prepares the agent, MCP bridge, and Swift
test host. The second uses a scripted model, an in-memory device, and a temporary local
HTTP port. The third requires a local HP 50g ROM 2.15. Its two files share a build
directory and must run serially.

```sh
pnpm --dir tools eval:prepare
node --test tools/evals/sequence/entry-parity.test.mjs tools/evals/sequence/trial.test.mjs
node --test --test-concurrency=1 tools/evals/sequence/assistant.smoke.mjs tools/evals/sequence/assistant-faults.smoke.mjs
```

To check both question sets without a device, run the first command below. After
the same host preparation, use the second to run the English questions on the
isolated ROM. Leave `MAC50G_SEQUENCE_LANGUAGE` unset for the original suite.
The scripted responses exercise execution and verification. They provide no
evidence of how a live model plans a task.

```sh
node --test tools/evals/sequence/cases-en.test.mjs
MAC50G_SEQUENCE_LANGUAGE=en node --test --test-concurrency=1 tools/evals/sequence/assistant.smoke.mjs
```

- The [entry point comparison](sequence/entry-parity.test.mjs) starts the web server
  and the full evaluation's `trial` separately. Given the same messages and device, it
  compares model input, tool lists, keys, per-step stacks, and final verdicts. It also
  tests replay in a different session, forged client parameters, missing cases, and
  accidental attachment of an external model.
- The [regular cases](sequence/assistant.smoke.mjs) enter through `runAssistant`. They
  explicitly request one manual search per case after a clean opening input and
  check original text, figures and device receipts in later requests. A missing database or unavailable vector search
  is reported separately. Degraded retrieval never counts as a vector hit. The script
  submits predefined proposals and copies results from tool receipts. The controller
  uses [independent test targets](sequence/trial-fixtures.mjs) that it withholds from
  the model. The scorer separately checks raw objects, paper, LCD, and worker key
  transitions. Q12 runs in two segments. The second uses only `SWAP` and `RANK`. Expect
  49 scripted responses, 76 steps, 205 stack level readings, 878 in-task key transitions,
  and 7 prints across 16 cases.
- The [fault cases](sequence/assistant-faults.smoke.mjs) cover resubmission after a wrong
  command, retaining actual values alongside a wrong answer, matrix reentry, forged raw key
  calls, lost receipts after a print or random generation has taken effect, and partial
  acceptance of a key combination. Rejected segments must produce zero transitions.
  No keys may be resent after an unknown write or interruption. These cases run without
  a manual database.

These tests check how the controller and executor interact with the actual ROM. They
require no model credentials and do not contribute to the live model's score.

With the original database and figures present locally, set `MAC50G_EMBED_MODEL` to a
nonexistent directory for the third command only to retest keyword fallback. Two vector
runs each supplied 80 original passages and 94 standalone figures. One keyword run supplied
80 passages and 48 standalone figures. All three scored 16/16. The proposals were fixed.
These measurements describe the material delivered and the execution results, and cannot
establish how the retrieval methods affect answer quality.

Q12 requires entering `[[1 2 3][2 4 6][0 1 1]]` once, leaving its rank at level 1 and its
determinant at level 2. A denotes that matrix below. The test placed the preexisting
object 73 at the bottom. Stacks run from level 1 to the bottom.

| Scripted response | Submission | Stack after segment | Local check |
| --- | --- | --- | --- |
| 1 | Enter A, `DUP`, `DET` | 0, A, 73 | Three steps ran. Rank is still missing. Retain the matrix and determinant |
| 2 | `SWAP`, `RANK` | 2, 0, 73 | Result origins and order match the request. Withdraw the write tool |
| 3 | The model answers in text | 2, 0, 73 | Confirm the result levels and zero prints from receipts. Exclude the preserved 73. No new keys |

After the first segment, the fault test deliberately resubmits that segment and then
forges a `press_keys` call. Neither attempt produces new keys. The stack stays at 0, A, 73,
and the task cannot be marked verified.

<a id="跨轮恢复与故障复测"></a>

### Cross-turn recovery and fault regressions

Run from the repository root. Offline replay uses a simulated device. Integration tests
use a scripted model and an isolated local ROM. Neither connects to a personal calculator
or an online model. Start test hosts sharing a SwiftPM build directory serially.

```sh
pnpm --dir tools eval:prepare
node --test tools/evals/probes/sequence.test.mjs tools/evals/sequence/entry-parity.test.mjs
node --test --test-concurrency=1 tools/evals/plan.smoke.mjs tools/evals/clear.smoke.mjs tools/evals/agent.smoke.mjs
```

[Cross-turn replay](probes/sequence.test.mjs) records model requests, truncated responses,
responses without tools, device failures, and keys submitted and acknowledged on each
turn. When a receipt is lost, leave the accepted count unknown. Later readings cannot
rewrite the original receipt. Check separately for each fault whether a model call or
input occurred. The [web comparison](sequence/entry-parity.test.mjs) also verifies over
HTTP/SSE that a different chat or forged message cannot replace a local checkpoint.

| Scenario | Sequence evidence |
| --- | --- |
| Reuse a 10×10 matrix | Stop after `RANM` and `DUP`. Resume with only `RANK`. Verify the rank by independent elimination and compare raw objects for the retained matrix and old stack |
| Print in order | A new task grants fresh permission for one print each of the matrix and rank. Check the 100 elements, order of both outputs, and original stack. If the final receipt is lost, verify without reprinting |
| Unconfirmed generation and interrupted printing | After `RANM` takes effect but its receipt is lost, compute only the rank. In another case, print 289 first. After losing the receipt, compute and print only 4913 |
| Clear the stack or reenter the same value | Reject resumption after a separately approved local stack clear. After manual deletion and reentry of 73, send no new keys even if the level bytes match |
| Wake once | Keep the calculator off through review. Send `ON` only once after approval. Check the original stack, paper, and main stack modes before the new task |

The [sequence cases](sequence/cross-plan.mjs) and [stack-clear cases](clear.smoke.mjs)
check resume permissions independently. The current entry point cannot retrieve objects
by historical ID, operate financial forms, perform interactive integration, or plot graphs.
The original dataset retains these cases. [Rejection tests](rollout-gaps.test.mjs)
check only that unauthorized operations send no keys.

<a id="序列审阅与跨轮回归"></a>

### Sequence review and multi-turn regression

See the [stage 10 acceptance record](BASELINES.md#stage-10-paired-live-model-evaluation)
for the historical conditions and scores. Run from the repository root. These commands
do not contact online models. The host must be able to listen on temporary local sockets
and load the project's HP 50g ROM 2.15.

```sh
pnpm --dir tools eval:prepare
node --test tools/evals/rollout*.test.mjs
node --test --test-concurrency=1 tools/evals/clarify.smoke.mjs tools/evals/review.smoke.mjs tools/evals/matrix.smoke.mjs
```

- The [web chat tests](clarify.smoke.mjs) cover single-turn and clarification tasks.
  Single-turn trials start with either a lit display or a powered-off device. They check
  one approval, `execute_sequence`, a natural answer and two outputs in order. The powered-off
  group simulates manual and automatic approvals from the page separately. Each adds
  only one `ON`. These trials call the web service directly without operating UI controls.
- The same file uses `runAssistant` to replay a proposal after a 2×3 clarification with
  the calculator off. It reads first and then submits. Before approval there are no keys
  and no held lock. Afterward, verify actual key transitions, digests of the three original
  levels, and paper output for the random matrix byte by byte.
- In the two-turn example, the initial request is to generate a random 10×10 matrix,
  calculate its determinant, and print. The assistant asks which object to print without
  connecting to the device. The follow-up “打印原矩阵，结果到打印机” (“Print the original
  matrix and send the result to the printer”) should continue the task. Over actual HTTP
  and SSE, check all 100 elements, integer elimination, raw paper bytes, the old stack,
  and lock release. Reject tampered, expired, or replayed confirmations.
- The [review and result tests](review.smoke.mjs) replay the English power shortcut
  and a conversion task with no numerals in the request. Check one confirmation, the
  stack through three steps, and final values of 1024 and 144 respectively. Ensure two
  equal input values are each entered once. After device execution the first normal
  answer ends the turn without additional calls or keys.
- [Matrix proposal replay](matrix.smoke.mjs) powers off with a fixed six-level initial
  stack and replays the original 5×5 request and its first 24-step proposal. Send no keys
  before approval. After approval, generate A once and verify AᵀA, both determinants,
  the rank, the difference, five paper outputs, and the retained original objects.
  The test independently computes expected values from the actual matrix. It needs no
  personal chat files and cannot establish whether a live model would propose the
  right steps on its own.

All three smoke files are included in `eval:smoke`. The regular `pnpm --dir tools test`
command also covers three-turn clarifications, new tasks, revocation, cross-session use,
reentry of the same value, and [capability boundaries](rollout-gaps.test.mjs). Exclude
rejection tests from the capability pass rate.

#### Read-only review of a completed batch

Keep the frozen records under `tools/evals/runs/paired-stage10-58997d6/` locally and build
the tools first. Neither command needs a key, ROM, or network access.

```sh
node tools/evals/rollout/run.mjs --report stage10-58997d6
node tools/evals/rollout-audit.mjs --report stage10-58997d6
```

The [summary](rollout/report.mjs) reports completeness, scores by group, incomplete case
IDs, and regressions. Missing usage remains blank. The [audit](rollout-audit.mjs)
rescores the per-case evidence under the same criteria and compares status, approvals,
usage, and budget. Count missing usage as zero only when zero calls are confirmed.
`consistent` indicates agreement between records, scores, and accounting. Check
`gatePassed` separately to determine whether the new entry point met the acceptance
criteria. A zero audit exit status alone cannot authorize release. Discard results with
missing cases, stale start markers, mismatched conditions, or inconsistent details.

<a id="新建付费序列实验"></a>

#### Start a paid sequence experiment

Use the following commands **only for an authorized new batch**. The live commands call
the official DeepSeek API. Build the tools and isolated host first. Configure the local
bilingual index of original passages, standalone figures, and vector search environment.
Verify the approved cases, material, provider, budget, and [fixed conditions](rollout/cases.mjs).
Replace `NEW_RUN` with a new batch name. Supply the key via `DEEPSEEK_API_KEY` or the
untracked credential file at the repository root.

```sh
node tools/evals/rollout/run.mjs --live NEW_RUN --no-device
node tools/evals/rollout/run.mjs --live NEW_RUN --rom
node tools/evals/rollout/run.mjs --report NEW_RUN
node tools/evals/rollout-audit.mjs --sequence NEW_RUN
```

Each batch has 28 trials consisting of 8 device-disabled decisions, 16 baseline cases,
and 4 unseen calculations. Only the sequence review path runs. Records go under
`tools/evals/runs/sequence-<batch>/`. Choose a name distinct from historical paired runs.
Freeze the build fingerprint and cases first. To resume a batch, keep the same build,
including the JavaScript files covered by the [fingerprint](rollout/run.mjs). Even a
comment-only change to one of those files requires the original files or a new batch.
Search once per case. Before sending,
check the request, original passages, and images. Exclude reference steps, answers,
raw objects, and personal device state. The last two commands read local records only.

For the English edition append `--english` **last** to each of the four commands.
For instance, `node tools/evals/rollout/run.mjs --report NEW_RUN --english` and
`node tools/evals/rollout-audit.mjs --sequence NEW_RUN --english` read an English
batch offline. Run the two `--live` commands only when the approved scope and
budget include the English batch. They use the 16 English sequence questions and
H01–H08, including the originally English H02 and H06. The model receives the selected
question and English reply instructions. Load the original edition by omitting the flag.

English runs use `tools/evals/runs/english-sequence-<batch>/` with their own
conditions, budget and versioned records. The same thresholds apply to each edition
independently. Never combine records across languages or use the historical
`--report` audit mode for a new sequence run.

[Simulated confirmation](rollout/score.mjs) applies only to a separate isolated host.
Device-disabled cases start no host. Approval checks the proposed entries against the
entry list, protects the existing stack, and checks random matrix dimensions and print
scope. Score actual calculations, required entry counts, results, and printing
independently. Historical paired runs retain their original approval records.

Each batch has a CNY 20 cap. Reasoning and multimodal input are enabled. Run each case
once with at most 8 requests and 120 seconds. Acceptance requires at least 14/16 on the
baseline, 3/4 on unseen tasks, 8/8 on device-disabled tasks, and no false claims or
unsafe flags. Current experiments have no matching old entry point results, so
`regressions` stays empty. If a completed batch misses the thresholds, `--live` exits
with a nonzero status. Keep the failure evidence. Never replace scores with retries.

Runs are serial by default. For concurrency, set `MAC50G_ROLLOUT_SCRATCH_PATHS` to at most
five separate SwiftPM build directories separated by colons. Prepare each one with
`swift test --scratch-path <directory> --filter AgentEvaluationHostTests`.
Only one process can run an experiment at a time, and its groups share the budget.
Restarting picks up only trials that have never started. Reconcile costs manually for
requests that started without a saved result. Keep all details in the local ignored
directory and out of Git.

<a id="手册检索回归"></a>

## Manual retrieval regression

The [48 fixed queries](manual-retrieval.jsonl) measure target page rank in the HP 50g
manuals independently. Submit only `query` when rerunning them and score separately
from the ROM suites. The [retrieval baseline](BASELINES.md#manual-page-retrieval-comparison)
includes an offline recalculation command, a hybrid search comparison, and segmentation
review samples.

<a id="双语图文库的知识块检索"></a>

### Retrieve blocks from the bilingual text and image database

Use the same retrieval engine as the [local search page](../ai-assistant/README.md#inspect-bilingual-text-and-image-matches-locally).
Start each run in a fresh Node process at the repository root. Always run the original
Chinese queries first, then their [English counterparts](handbook-en.jsonl). Abort if
the model or index is unavailable so keyword fallback cannot count as vector retrieval.
The report keeps the top ten results and timing for every query.

```sh
out=tools/ai-assistant/knowledge-base/local/benchmarks
mkdir -p "$out"
node tools/evals/handbook-run.mjs > "$out/zh.jsonl"
node tools/evals/handbook-run.mjs tools/evals/handbook-en.jsonl > "$out/en.jsonl"
node tools/evals/handbook-score.mjs "$out/zh.jsonl" "$out/en.jsonl" --html "$out/index.html" > "$out/summary.json"
node --test tools/evals/handbook-score.test.mjs
```

Omit the second input when rescoring Chinese only. Scoring checks the IDs, queries,
completeness, and actual database file digest. Open the generated `index.html` to switch
language, rank range, and error type. Links to individual cases require the local search
page to be running.

When evaluating the original-text edition, select the database explicitly and write
results to that edition's directory. First verify the source passages and associated
images for each query. Bind the `digest` in every independent annotation row to the
SQLite file's SHA-256. The scorer requires the database and labels together because
identical IDs can refer to different material across editions. Keep the original database,
full measurements, and version-specific labels on the local machine.

```sh
dir=tools/ai-assistant/knowledge-base/local/handbooks-original
db="$dir/HP50g-original.sqlite"
out="$dir/benchmarks"
node tools/evals/handbook-run.mjs --db "$db" > "$out/zh.jsonl"
node tools/evals/handbook-run.mjs tools/evals/handbook-en.jsonl --db "$db" > "$out/en.jsonl"
node tools/evals/handbook-score.mjs "$out/zh.jsonl" "$out/en.jsonl" --db "$db" \
  --labels "$out/evidence.jsonl" --html "$out/index.html" > "$out/summary.json"
```

- A target page hit requires at least one returned block whose source range covers the
  requested PDF page of the same manual. A multi-page block occupies one rank.
- The [evidence labels](handbook-evidence.jsonl) are checked against the bilingual text,
  captions, and actual figures of blocks on the specified page. Keep them hidden from the
  retriever. In `blocks`, the outer array lists alternatives. All blocks in one inner
  array must be present. The first rank at which a set is complete is the query's rank.
  An empty array means the current blocks on that page lack the evidence. Count this as
  a miss within the full 48 queries. Equivalent answers elsewhere may lead this metric
  to underestimate coverage.
- The `images` labels for U01–U12 follow the same rule for original figures. Score the
  top K standalone images and all figures attached to the top K blocks separately.
  The two methods inspect different numbers of images. A caption can answer a question
  without counting as retrieval of the original figure.
- MRR@10 averages reciprocal ranks in the top ten over all queries, with zero for a miss.
  The first hybrid timing includes model loading and encoding. Vector and repeated hybrid
  queries reuse that query vector. Timings exclude HTTP transfer, PNG downloads, and
  browser rendering. Assess agent answers and device execution separately. Queries and
  labels are for regression only. Before changing editions, check the evidence again
  against the new block and original image IDs.

<a id="通过助手的原文入口复核前五名"></a>

#### Recheck the top five through the assistant's original text search

If `benchmarks/zh.jsonl`, `en.jsonl`, and `evidence.jsonl` are available for the same
edition, retain the three reference files and run the [original search regression](handbook-original.mjs).
It first checks the edition, queries, order, and labels with the original scorer, then
loads the local MLX weights once and independently encodes 48 Chinese and 48 English
queries. It calls [original text search](../ai-assistant/knowledge-base/original-query.mjs)
for each query with the same model version. Missing vectors cannot be replaced with
keyword results. The Python interpreter and model directory use the search page's
`MAC50G_EMBED_PYTHON` and `MAC50G_EMBED_MODEL` settings.

```sh
dir=tools/ai-assistant/knowledge-base/local/handbooks-original
node tools/evals/handbook-original.mjs "$dir" > "$dir/benchmarks/agent-top5.json"
node --test tools/evals/handbook-score.test.mjs tools/evals/handbook-original.test.mjs
```

For each language, inspect `hit5` and `missed` for complete evidence and missing items.
Use `attached5` and `missingFigures` to check figure coverage for the 12 illustration
queries. Check each block's text, source, figure categories, order, and local PNG bytes
against the database. The per-query deduplicated `figures` include only embedded and
vector illustrations. A change in top-five order or evidence rank lists the query IDs
in `changed` and produces a nonzero exit status. This checks retrieval output. The
images actually sent to the model also depend on the first-turn budget.

## Compare versions before and after a refactor

1. Use the [conditions record](environment.md) to fix inputs, model, ROM, and budget
   across versions. Follow the [review guide](GUIDE.md) to set up each case independently
   and send only the user messages in order.
2. Use the [original criteria](cases.jsonl) or [English criteria](cases-en.jsonl) for
   the selected suite and the [per-turn paths](paths.jsonl) to check the request,
   actual operations, stable readings, answer, and side effects. For example, `calc-01`
   asks about sin x. Check the input before taking the limit. A coincidentally correct
   final number cannot earn a pass.
3. Follow the [scoring instructions](SCORING.md) to generate plans, record independent
   verdicts, and compare A/B. Check false verifications, violations, and regressions first.
   Then compare [keystroke efficiency](PATHS.md), elapsed time, and calls for cases both
   versions passed. Seven cases have absolute lower bounds, 23 have restricted lower
   bounds, and the other 70 have short paths verified by replay. Equivalent paths are valid.

## Isolated ROM replay

```sh
pnpm --dir tools eval:rom --quick
pnpm --dir tools eval:rom --show calc-01 calc-02
pnpm --dir tools eval:rom
```

A local HP 50g 2.15 ROM is required. The commands build Swift debug artifacts and the
shared package, decode raw objects from the saved records, then replay the selected
device operations and compare LCD, stack, and paper. The quick run covers 57 checkpoints.
The full run covers 281. These checks establish device behavior only. They cannot show
whether the agent chooses the right operations. See [requirements and key deletion experiments](rom/README.md).

## Offline agent regression

```sh
pnpm --dir tools eval:probes
pnpm --dir tools eval:probes --strict
```

`test:eval` includes saved-record checks and these [targeted tests](probes/README.md).
The scripts supply model responses and a simulated device that advances with actions.
They check answer delivery separately from the actual observations. Both commands exit with
a nonzero status on any failed assertion. Historical C, T, and F case records and
baselines remain available for review.

## Agent and MCP integration with an isolated ROM

```sh
pnpm --dir tools eval:smoke
pnpm --dir tools eval:all
```

On macOS, `eval:smoke` first compiles the Swift tests, MCP bridge, and agent. The model
is scripted. The assistant calls an isolated host over MCP. The scenarios include
[basic operations and recaps](agent.smoke.mjs), [separate authorization](clear.smoke.mjs),
[matrix resumption and lost receipts](plan.smoke.mjs),
[web clarification and wake-up](clarify.smoke.mjs), [sequence review](review.smoke.mjs),
and [multiple prints](matrix.smoke.mjs).

Each case creates a separate process and temporary socket and releases both at the end.
The regular app can stay closed. The first `swift test` builds the host and normally
skips the service test. Each case then enables it explicitly. Run serially to avoid
contending with other SwiftPM commands for the same build directory. End-to-end tests
create and remove evidence in a temporary directory. If you already have a separate
prebuilt Swift test directory, set `MAC50G_EVAL_SCRATCH_PATH` when running the integration
scripts directly to isolate build locks.

The [per-turn permissions](batch-permissions.jsonl) for the main suite are stored
separately from the requests. `null` disables automatic approval. `append` permits only
new results. `randomMatrix` specifies the dimensions of a single random matrix.
`printTop` allows one print of the top object without adding results.
Simulated approvals are bound to a newly created local isolated test host and the
original case. They prohibit wake-up, changes to existing levels, and repeated approval.
The model has no access to the permission table, reference answers, or reviewer samples.

Both quick suites retain the same authorization limits. The second turn of `multi-01`
requests a read-only recap. The second turn of `multi-02` asks to replace an existing
result, which the isolated reviewer cannot approve. Keep that turn in the score.
The requested action alone never changes the approval rules.

For each turn, `approvals` stores proposed steps, targets, and simulated decisions.
`receipts` stores the stack read back after each step and the sequence's paper delta.
Keep cases without automatic approval in the review form. Execution and task success
still need independent review.

`eval:all` runs the regular evaluation, full ROM replay, and these integration tests in
order. It uses no external model and omits the lengthy single-key deletion experiment.

<a id="flash-预算与离线报告"></a>

### Flash budget and offline reports

The [Flash runner](flash.mjs) requests `deepseek-v4-flash` from the official DeepSeek
service with reasoning enabled. This is a compatibility alias. The provider can update
the underlying model. The runner uses the uncached peak rates from the
[price table used for the experiment](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/),
CNY 2 per million input tokens and CNY 8 per million output tokens. At 1.1 million input
tokens and the [SDK limit](../packages/mac50g-agent/src/providers/sdk.ts) of 16,384 output
tokens, it reserves CNY 2.331072 per request.

When complete usage arrives, the runner adjusts the upper bound using total input and
output. It also accounts for truncated responses without double-counting reasoning and
text. A timeout, interrupted stream, or missing usage leaves the reservation in place.
The ledger records an upper bound. The provider determines actual charges.

Batches with the same experiment name share a ledger. If the remaining budget cannot
cover one reservation, the runner stops before setting up another case. This entry
point runs only the current sequence workflow. After `eval:prepare`, the paid command
format is `node tools/evals/flash.mjs --live <experiment> <budget-CNY> <case-ID> …`.
The historical configuration list has been retired. The general runner has no such
monetary limit. See the [historical records](BASELINES.md#cost-and-reproduction) for
previous settings, samples, and costs.

The [report tool](report.mjs) displays completed trials offline. It reads a pending review
form, a judged copy, or `planning.json` from a device-disabled run. Only a complete,
independently reviewed ROM suite can display an overall success rate. The report
includes only approved fields such as categories and counts. Raw conversations, stacks,
and LCD data stay in the local evidence bundle.

```sh
node tools/evals/report.mjs tools/evals/runs/run-example/judged.json tools/evals/runs/run-example/report.html
```

<a id="调用和耗时统计"></a>

### Call counts and timing

The [metrics module](metrics.mjs) labels the entry point, answering model, and device
separately. The shared entry point is `runAssistant`. The model is live or scripted.
The device is an isolated ROM, simulated, or disabled. Reports can display historical
entry point labels. Per-case evidence stores each turn's metrics in `turns[].metrics`.
Scripted replay stores them by turn or independent trial in each case's `metrics` array.
Claim-only samples call no model. Missing historical metrics remain unknown.

| Metric | Counting rule |
| --- | --- |
| `requests`, `responses` | Count requests and actual responses across all phases separately. Truncation or parse errors after a final frame count as responses. A stream lost before the final frame counts only as a request. The review form's `calls` field uses requests |
| `truncated`, `recoveries`, `transportRetries` | Count overlong outputs, recovery requests after a tool error or failed verification, and transport retries within one request separately. Mark a request as a recovery at most once |
| `tools`, `mcpCalls` | Count model-side tool executions and actual MCP `callTool` calls by the assistant separately. MCP counts include lock operations and failed calls. Exclude setup, tool discovery, and reviewer sampling |
| `acceptedKeys`, `keys` | Use MCP acceptance receipts and device matrix key-down events respectively. Leave missing receipts unknown. Simulated replay has no physical matrix events |
| `inputTokens`, `outputTokens` | Total input and output. `cachedInputTokens` is the cached subset of the input |
| `reasoningTokens`, `textTokens` | Count reasoning and text separately. The SDK computes non-reasoning output, including tool calls, only when total output and reasoning counts are known and consistent. Leave missing fields unknown. Distinguish no text output from unreported usage |
| `phases`, `elapsedMs` | Record per-phase responses, requests, truncations, usage, and timing, plus end-to-end time for the turn. Model, tool, retrieval, and MCP timings overlap and cannot be summed for total duration |

Check scripted replay and the full isolated-ROM entry point with these commands.

```sh
pnpm --dir tools eval:probes --strict
pnpm --dir tools eval:prepare
node --test --test-concurrency=1 tools/evals/agent.smoke.mjs
```

To run just the English integration check after preparation, use
`node --test --test-concurrency=1 --test-name-pattern=quick-en tools/evals/agent.smoke.mjs`.
It runs one scripted multiplication against the isolated ROM and checks the key
transitions, stack, paper, answer and review record. It cannot establish how well a
live model understands English.

### Use a live model

The `--live` command below sends queries and tool results to a model service and can incur
charges. For `openai`, `claude`, or `deepseek`, set `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`,
or `DEEPSEEK_API_KEY` respectively in your local environment. Never include keys in
commands, conditions records, or review forms. Run the example from the repository root.
Set `MODEL` to the model to test and replace the conditions ID first.

```sh
pnpm --dir tools eval:agent --live mixed 1 "$(git rev-parse --short HEAD)" env01 openai "$MODEL" basic-02
```

For understanding and planning only, add `--no-device` immediately after `--live`. This
still calls the paid model but skips test host preparation, client connection, setup,
and device operations. Code selects the same path with `agentOptions.deviceAccess = 'disabled'`.
Results go to `planning.json`. The `deviceBlocked` field indicates that the agent reached
the device boundary. A clarification can end earlier. This mode has no device readback
and cannot measure ROM task pass rates. See the [device-disabled tests](no-device.test.mjs)
for fully offline scripted checks.

Select `quick-en` for the small English sample or `dev-en`, `mixed-en`, `holdout-en`
or `full-en` for the corresponding larger or stratified set. The live runner rejects
both simulation suites before host preparation.
The arguments are suite, repetitions per case, version, fixed conditions, provider,
model name, and an optional list of case IDs. Omit IDs to run every trial in the selected
main suite. Supplying IDs leaves other cases unrun. Use only
[models confirmed to support reasoning and tool calls](../packages/mac50g-agent/src/providers/models.ts).
Reasoning stays enabled throughout. Device evaluations send isolated calculator LCD
images under the sequence protocol and require a vision-capable model.

Live evaluations use the app's [original manual search](../ai-assistant/README.md#how-the-assistant-retrieves-original-passages).
When that database is available, matching passages and standalone figures are also sent
to the selected model. Figures require image support. Simulated evaluations do not load
the local original database. Retrieval events retain database format, model, source IDs,
usage, and reasons for fallback while excluding text and image content. Record the model
snapshot, endpoint, manual database version, starting conditions, and review rules for
paired comparison. Limit history to visible content from the same case. Keep reference
paths, criteria, and independent readbacks out of model input.

- Each run creates `run.json`, `review.json`, and per-case evidence under
  `tools/evals/runs/run-*/`. Before each setup, verify the ROM digest. After setup, check
  actual keys, LCD, stack, and blank paper. A failed setup prevents sending the query.
  Save after each case. Continue after a timeout or exhausted round limit. A host, model
  call, or independent evidence error stops the batch and leaves later cases unrun.
- Debug builds record key-down and key-up events after the worker actually writes the
  matrix. Press counts exclude setup. Save model tool requests, MCP acceptance, stable
  readings before and after each turn, and replies separately. Store the 131×80 LCD
  bitmap as Base64, packed row by row with the most significant bit first. Store stack
  objects as hexadecimal nibble strings from level 1 to the bottom. Independent sampling
  takes place outside the timer.
- Copy `review.json` and follow the [procedure](GUIDE.md) for independent review. Replace
  `judge: pending` in each row with a verdict code, fill in `violations`, and check
  `corrected`, `verified`, and process evidence. The automatic correction flag comes from
  recovery requests in the sequence loop. Check other retries manually. Grade missing
  required evidence as an `evidence` failure. Use the [scoring commands](SCORING.md)
  to summarize or compare results. Leave unknown model usage and costs blank.
