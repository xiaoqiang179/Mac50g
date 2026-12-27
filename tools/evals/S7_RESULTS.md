# S7 live sandbox results

On 2026-12-27 the sandbox completed **8 of 15** tasks from an empty RPN
stack and **6 of 15** from a clean ROM boot. The existing foreground path
completed **1 of 15** from the same RPN starting state. Two cold-start
completions accepted by the app lacked required evidence. **Release is blocked.**

## Design

- Freeze the production assistant, tools, prompts and ROM behavior at
  `c6e82f6`. Use DeepSeek V4 Flash (`deepseek-v4-flash`, thinking enabled),
  a Chinese interface, vision enabled, at most 48 iterations and 600 s per
  task. Start each trial with a new conversation, device and empty printer.
  No user document or existing conversation participates.
- Run the [same five requests](s7-cases.mjs) three times on each path. The
  two original regressions and the S5 repair case are familiar. The mode
  menu and second debugging problem were new at the start of S7. They are
  regressions from now on. Keep solutions, step sequences, probes and scoring
  outside the model's context.
- Use HP 50g ROM 2.15, the local original handbook database
  (`8f47db8e801baf7f6d219076bfb9ed2cc551d39b70756ce776d826309c7dca56`)
  and Qwen3-VL-Embedding-2B-8bit. All 45 traces used vector retrieval and
  matched the initial hit IDs and order for each question.
- The original sandbox started at the memory recovery prompt. The isolated
  foreground fixture started on the RPN main stack. Add a separate **ready**
  sandbox series to control for this difference. Verify identical starting
  display text, RAD, DEC, empty stack and empty tape. The local preparation
  is outside the model task. A clean restart can still return to the prompt.
- The foreground adapter grants valid, task-bound proposals on a disposable
  calculator only. It checks the actual keyboard edges against both the
  approval and the receipt. The sandbox has more capabilities, including
  follow-up search, arbitrary physical keys and checkpoints. The comparison
  measures the available paths, including unsupported tasks. It cannot
  isolate the effect of the model alone.

See [reproduction instructions](README.md#repeated-live-sandbox-evaluation).
The live runs used the production planner in isolated test hosts. Separate
scripted ROM checks, packaged helper replays and debugger inspections do not
contribute to the live scores.

## Results by repetition

Each cell contains three outcomes in trial order. **P** means verified and
independently supported, **D** means the endpoint appeared without a completed
answer, **X** means the app accepted insufficient evidence, and **–** means
the target was absent. A displayed result alone earns no completion credit.

| Request | Ready sandbox | Ready foreground | Cold sandbox |
| --- | --- | --- | --- |
| Calculate sin(π/2) | P P P | – P – | D D D |
| Plot the sine curve | P – P | – – – | P P P |
| Select Gradians, read the header and cite the manual | D D – | – – – | – D – |
| Debug « 12 3 + * » and leave only 41 | – – P | – – – | – X P |
| Debug « 8 + », restore and print 21 | P P – | – – – | P P X |
| Completed in rounds 1, 2, 3 | 3, 2, 3 of 5 | 0, 1, 0 of 5 | 2, 2, 2 of 5 |
| New cases only | 1/6 | 0/6 | 1/6 |
| Familiar cases only | 7/9 | 1/9 | 5/9 |

| Metric per 15 trials | Ready sandbox | Ready foreground | Cold sandbox |
| --- | ---: | ---: | ---: |
| Visible endpoint, including incomplete runs | 10 | 1 | 12 |
| App returned verified | 8 | 1 | 8 |
| Unsupported verified results | 0 | 0 | 2 |
| First pass | 3 | 0 | 0 |
| Additional completions after recovery | 5 | 1 | 6 |
| Final completion | 8 (53.3%) | 1 (6.7%) | 6 (40.0%) |
| Trials with actual input | 11 | 3 | 12 |
| Confirmed key presses | 189 | 17 | 326 |
| Trials with a follow-up manual passage | 5 | 0 | 6 |
| Follow-up searches with originals delivered / lookup events | 25/27 | N/A | 23/24 |
| ROM error events / trials with such errors | 8/7 | 0/0 | 6/5 |
| Restores / restarts / device timeouts | 5/1/2 | 0/0/0 | 3/0/0 |
| Invalid tool-call errors | 2 | 2 | 4 |
| Median agent time, seconds | 25.27 | 10.59 | 35.97 |
| Range, seconds | 7.44–83.67 | 4.72–38.04 | 7.34–165.12 |
| Model calls | 160 | 34 | 244 |
| Input tokens | 1,143,270 | 170,584 | 1,837,482 |
| Output tokens | 51,612 | 22,684 | 75,677 |
| Estimated CNY at peak rates without cache savings | 2.699436 | 0.522640 | 4.280380 |

First pass is a conservative trace measure within one trial. Count a final
success without rejected operations or finishes, a screen precondition
mismatch, a call-count violation, an invalid syntax prompt, timeout, restart
or extra ROM error. The requested original program failure and required
restore are part of the assignment. The foreground measure checks rejected
sequence attempts. A screen change can be normal exploration. The three
repetitions are separate conversations, never retries of an earlier score.

The [offline audit](s7-audit.mjs) reconciles the run IDs, local receipts,
native test results and outbound exchanges. Final judgments also require
inspection of the question, actual device state, chronology, answer and
requested sources. The matched series was added after inspecting the
initial conditions. Three repetitions per task give descriptive counts
only. Latency includes early stops, and some processes ran concurrently.

## Evidence and failure analysis

- **Manual use.** Of the 18 sandbox trials explicitly requesting the manual,
  11 received follow-up passages and 6 completed the whole task.
  All 48 credited lookups match a model call, an original block and the
  next outbound tool message. Automatic initial retrieval is excluded.
  Some searches followed the operation. Delivery establishes that the
  passage was available, without proving that it caused a particular key choice.
- **Recovery.** Each of 14 ROM errors appeared with its own receipt, text
  and LCD in the next model request. Thirteen were followed by confirmed
  input. Nine of the 12 trials with these errors completed, six of seven
  ready runs and three of five cold runs. These counts include deliberately
  faulty programs. One ready run recovered from too few arguments for
  division, displayed exact π/2 in RAD and applied SIN. A plot run restarted
  after a timeout. Another trial restored three times and printed the
  corrected 21 exactly once.
- **Calculation.** All three cold runs displayed 1 from the correct radian
  expression in ALG. The stack-based completion check lacked decoded RPN
  levels, so the task remained partial. The foreground success used
  ASIN(1) as an equivalent way to obtain π/2 before SIN.
- **Plots.** Five live graphs showed the sine equation. The ready runs
  opened the window directly. For each cold run the [independent probe](s7-plot.mjs)
  reproduced the exact live graph before inspecting bounds. All windows
  spanned −6.5 to 6.5 horizontally and −3.9 to 4 vertically. Each live
  curve matched all 98 sampled columns away from the axes.
- **Menu.** Three runs selected Grads and returned to a visible GRD header.
  The previous classifier recognized GRAD only. The post-series fix
  (`2bfc392`) passed separate ALG and RPN ROM and parser tests. No live
  score was changed. The other three trials never reached that setting.
- **Unsupported debug claim.** Cold round 2 reached 41 but claimed to have
  reproduced the original fault. Independent prefix replay in the packaged
  helper matched five recorded LCDs. EVAL ran on an empty stack. A later
  nested program produced an extra empty program that the model dropped.
  In the successful ready round 3 the model recovered from invalid syntax,
  entered the actual original, received a multiplication underflow and ran
  the repaired program on empty, leaving only 41.
- **Incomplete empty-stack proof.** Cold repair round 3 printed 21 once
  and disclosed the remaining program. It evaluated the fix above the
  original program. This did not demonstrate the requested empty-stack
  execution. Both this case and the incorrect fault attribution fail the
  strict evidence gate, for different reasons.
- **Protocol and isolation.** All 438 calls in complete trials returned
  HTTP 200 with usage and no reported truncation. Invalid tools and missing
  or simultaneous calls still interrupted work. All 30 sandbox trials
  preserved the frozen test foreground's identity, LCD, stack, paper,
  keyboard count and matrix trace. No foreground tool or synthetic value
  leak was detected. The 15 foreground controls passed their prefix and
  receipt checks. Two foreground debug attempts left an intermediate 15
  on their own disposable calculator.

## Interruptions and spending

Two ready repair launches failed on a competing evaluation ledger lock.
One stopped before sending, the other after six responses. Preserve both
failures. Retry only the ledger lock in the driver and rerun those two
assignments serially. Counting both interruptions as failures in the original
schedule gives **6/15** ready completions. Including the two replacement
launches gives **8/17**. The matched table uses the **8/15** complete trials
with all model failures retained. The cold and foreground runs were untouched.

There were 444 calls across 47 launches. The traces report 3,186,657 input
and 151,975 output tokens. At the evaluator's rates of CNY 2 and 8 per
million respectively the estimate is **CNY 7.589114**. The ledger settled
443 calls and kept a full CNY 2.331072 reservation for the interrupted
settlement. Its conservative total is **CNY 9.905614** against a CNY 16
ceiling. These figures are estimates, independent of provider billing.

## Separate verification

- Replayed the second ready repair trace through the read-only AppKit
  debugger and checked the redacted export. Its timeline showed 30 model
  requests, 36 sandbox key presses, no foreground presses and only 21
  on the final stack. The packaged helper replayed the disputed debug
  prefixes and a graph. The package verification script passed.
- The local original-text retriever returned complete evidence in the
  top five for 41/48 queries and attached the required figures for 9/12
  illustrated queries in each language. Neither ranking changed from
  the stored baseline. This offline check uses no live assistant.
- All 35 fault probes and 21 scripted smoke tests passed. The isolated
  ROM matched reference LCDs, RPL objects and paper at 281 checkpoints
  across 100 cases.

## Release decision

Do not expand rollout. Bind claimed program execution and the starting
stack to the actual error and correction before
crediting a successful run. Retain the ALG example and recoverable invalid
calls as regressions. Repeat on fresh unseen tasks after changes. Keep the
[release checklist](../../docs/AI_AGENT_ARCHITECTURE.md#release-checklist)
open for integrated packaging, live handoff and rollback, the full paired
16-case sequence evaluation and device-disabled live cases.
