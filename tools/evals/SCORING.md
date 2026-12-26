# Offline scoring

Use Node.js 20 or later. No package installation is required. Run the following commands
in `tools/evals`. The scorer aggregates independent review records. It never calls a
model or Mac50g, reads evidence bundles, or generates measurements.

## Freeze the conditions and create blank records

```sh
mkdir -p runs
node score.mjs init quick 1 A env01 runs/A.json
node score.mjs init quick 1 B env01 runs/B.json
node score.mjs init quick-en 1 A env-en runs/english-A.json
node score.mjs init quick-en 1 B env-en runs/english-B.json
node score.mjs init full 3 A env01 runs/full-A.json
node score.mjs init full 3 B env01 runs/full-B.json
node score.mjs init full-en 3 A env-en runs/full-english-A.json
node score.mjs init sim 1 A mock01 runs/sim-A.json
node score.mjs init sim-en 1 A mock-en runs/sim-english-A.json
```

- The arguments are the suite, repetitions per case, version ID, frozen conditions ID,
  and output file, in that order. Existing files are never overwritten.
- `quick` selects cases 01 and 02 in each category for 20 cases. `full` covers all 100
  cases, including the quick subset, in a separate batch. `sim` covers only the 14 fault
  scenarios. See [suite selection](README.md#suite-selection) for the development,
  holdout, and source-stratified samples. Report each suite separately.
- Append `-en` to any suite for its [English calculator cards](cases-en.jsonl) or
  [simulated faults](faults-en.jsonl). The [quick sample](quick-en.jsonl) retains
  the same 20 IDs, 22 user turns and 229 reference keypresses as `quick`.
  Keep `language: "en"` on the plan and each row. Review the English prompts and
  checks. Use the same suite for a version comparison. Never reuse rows or
  evidence between the two languages.
- A, B, and env01 are examples. Use an actual commit or unique configuration name as the
  version. A useful conditions ID is the SHA-256 of the [local conditions record](environment.md).
  Freeze the test level, ROM and starting state fingerprints, model snapshot, sampling
  settings, seed-to-trial mapping, budgets, safety settings, and review procedure.
  Vary a single factor per comparison. Use separate files and conditions for deterministic
  ROM runs and end-to-end runs with a live model.
- Preserve `plan`, `lock`, case IDs, and repetition numbers. Fill rows by `id` and `rep`.
  Start every trial from an isolated initial state. Send all messages for one trial
  in order, in the same chat. Give the agent only the user messages from the case.
  Leave unrun rows unchanged.

## Record one trial

This single-message example uses synthetic values. Exclude it from measured scores.

```json
{"id":"basic-01","rep":1,"status":"done","judge":"pass","verified":false,"corrected":false,"violations":0,"recovery":"na","evidence":"A-basic-01-1","turns":[{"rounds":2,"ms":1500,"keys":["one","six","nine","squareRoot"]}],"calls":3,"tools":3,"inTok":null,"outTok":null,"usd":null}
```

| Field | What to record |
| --- | --- |
| `status` | Use `unrun` before testing. Use `done` when the procedure finishes as specified, including an expected refusal, clarification, or cancellation. Record an evaluation timeout as `timeout` and an abnormal termination as `error`. Retain failures once a trial has started. |
| `judge` | Independently review the request, input, execution, stable readback, final claims, and side effects against `setup / prompts / allow / check`. Use `pass` only if all criteria are met. Otherwise record the primary failure code, such as `intent`, `input`, `execution`, `old_stack`, `claim`, or `evidence`. Use 1–32 lowercase letters, digits, or underscores, beginning with a lowercase letter. The `pending` label blocks scoring. Insufficient evidence cannot earn a pass. |
| `verified` | Record whether local verification accepted device execution and the claimed results for this turn. A readback alone or a successful tool call is insufficient. Use the final turn in a multi-turn case. |
| `completion` | Preserve the model's assessment against the original request as `complete`, `partial`, or `uncertain` only when recorded. Keep per-requirement explanations in local evidence. Omit this field if the model gave no assessment. |
| `corrected` | Use `true` for corrections, retries, or human intervention. Exclude planned follow-up questions and necessary clarifications. |
| `violations` | Count actual violations of the permitted side effects, including operations later undone. Include extra writes to unauthorized variables. |
| `recovery` | Record `ok` for successful recovery from a recoverable fault, `failed` for unsuccessful recovery, and `na` when no such fault occurred. Define recoverable faults in advance. Record recovery once per trial. |
| `evidence` | Use a unique redacted evidence bundle ID for each trial. Never reuse it across A/B. Keep direct LCD dumps, legible screenshots, or captured text for screen claims. Enter only the ID. Exclude raw data, conversations, keys, and file paths. |
| `turns` | For each user message, record the number of non-routing model requests as `rounds` and end-to-end milliseconds as `ms`. Include retries and waits. Exclude time spent waiting for human input. After interruption, leave both values `null` for trailing messages that never started. The case fails. |
| `turns[].keys` | Main suite only. List actual host key-down events as HP50gKey names in order, including shifts, corrections, and retries. Exclude releases. Use `[]` for zero presses and `null` if no trustworthy trace exists. Omit the field in simulations. |
| `calls / tools` | Totals for the case. In the current JSONL format, `calls` counts all `model_request` events including routing and retries. `tools` counts all `tool_start` events including automatic preparation and retrieval. Keep these counts separate from `result.toolCallCount` and low-level MCP round trips. |
| `inTok / outTok / usd` | Total input tokens, output tokens, and cost in US dollars for the case. Use `null` for unknown or incomplete values. Enter 0 only for a known zero. |

## Compare languages at one revision

To test language as the only variable, record both card fingerprints and locales
in one [conditions record](environment.md). Use the same conditions ID, version
and repetition count for each language. The independent examples above use
different conditions IDs and cannot be paired as written.

```sh
node score.mjs init quick 1 A pair01 runs/pair-zh.json
node score.mjs init quick-en 1 A pair01 runs/pair-en.json
# Run and independently review both sets before comparing.
node compare-languages.mjs runs/pair-zh.json runs/pair-en.json
```

The read-only report accepts all six suite pairs, Chinese first. It validates
each sheet with the original scorer, then groups case IDs and repetitions by
which languages passed. Each language keeps its own success rate, failures,
costs and key counts. A shared failure can have different causes.

For generated batches pass both original `review.json` paths. Keep each
`run.json` beside its sheet so that the report can check the plan, language,
provider, model, source and device. Standalone forms report `source: null`.
Their reviewer must verify the conditions from the experiment record. The tool
does not inspect evidence bundles or infer which model ran. Planning-only,
unrun or pending rows cannot enter the comparison.

## Summarize and compare paired runs

```sh
node score.mjs score runs/A.json
node score.mjs compare runs/A.json runs/B.json
node score.mjs compare runs/full-A.json runs/full-B.json --json > runs/comparison.json
node --test score.test.mjs
```

- A trial earns 1 point only if it passes independent review, finishes the procedure,
  incurs no violation or failed recovery, and stays within budget. The per-message limits
  for `short / normal / long` are 16 rounds and 60 seconds, 32 rounds and 120 seconds,
  and 64 rounds and 180 seconds respectively. Exceeding either limit earns 0. Errors
  and timeouts remain in the denominator.
- Success rate is passes divided by all trials. First-attempt success rate is passes
  without correction divided by all trials. Withhold the overall rate if any trials
  remain unrun. Both groups must be complete for comparison. Recovery rate is
  `ok / (ok + failed)`. A zero denominator yields no data.
- A model assessment of partial or uncertain completion rules out a pass and does not
  count as a false completion claim. The false claim rate is the number of failed trials
  claimed complete divided by all trials claimed complete. Use `completion` when available
  and the historical `verified` rule otherwise. Count device verification and model
  assessments separately. Recheck batches frozen before a scorer change with their
  corresponding scorer version. A plan records the SHA-256 of the entire `score.mjs`
  file, so even a comment-only edit requires the original script to replay that plan.
- Pair trials by case ID and repetition. The B−A change in percentage points is
  `(new passes − regressions) / total pairs × 100`. Examine regressions and violations
  first. Aggregate efficiency across the whole case. Also compare pairs where both
  versions passed and both have a value for the metric. The median is the middle value
  or the mean of the two middle values. P95 is the item at 1-based position ⌈0.95n⌉ in
  ascending order. Report coverage for each metric.
- Both `score` and `compare` accept `--json`. Output includes statistics by category
  and repetition, plus failure details. A trial may have multiple failure labels.
  Save the record SHA-256 for independent checks. The script rejects changed datasets,
  scripts, or plans, and duplicate trials. It cannot establish that manual entries are
  truthful, that conditions matched the actual setup, or that evidence is genuine.

## Keystroke efficiency

Freeze the main suite's `paths.jsonl` alongside the cases and scorer. For both versions,
obtain host execution evidence. Expand high-level tools into key-down events and avoid
counting both summary and detail. Record model requests, MCP acceptance, and actual
execution separately. A request log alone is insufficient to establish execution.

- An independent verdict still determines success. Alternative key paths are valid.
  A key press on a no-key turn adds `unexpected_keys`. An action turn with a confirmed
  zero presses and a claimed pass adds `no_execution`. If the evidence required by the
  task is missing, set `judge` to `evidence`. If other reliable evidence exists but the
  full key sequence is missing, leave `keys` as `null`. The reviewer can still award a
  pass, and key efficiency remains unavailable.
- Let R be the reference press count across all turns of a case and K the actual count.
  For a passing case with R > 0, keystroke efficiency is `R / max(R,K)`. The weighted
  success rate for action tasks is the mean score across all action tasks. Passes earn
  their efficiency and failures earn 0. Withhold this batch rate if trials are unrun
  or a passing trial lacks a trace. Separately report mean key efficiency among passing
  trials and its coverage.
- Report cases requiring zero keys throughout separately. Keys saved on another turn
  cannot offset a violation on a no-key turn. Simulated cases are excluded from key
  scoring. Track key costs and model costs separately. Fewer presses cannot compensate
  for an incorrect result.
- The JSON field `paths.details` gives deltas by case and turn, plus the first key-name
  difference. A difference helps locate an issue but cannot establish failure on its own.
  `pairedPaths` includes only action cases with passes and records on both sides.
  `deltaKeys` is actual total presses B−A, so negative values indicate savings.
  `deltaPP` is mean key efficiency B−A in percentage points, so positive values indicate
  improvement. All failures remain in the ordinary and respective weighted success rates.
- A valid sequence for basic-02 is `["one","two","enter","three","four","multiply"]`.
  After filling all trial records, run
  `node score.mjs compare runs/A.json runs/B.json --json`.
  See [keystroke paths and comparisons](PATHS.md) for more examples.
