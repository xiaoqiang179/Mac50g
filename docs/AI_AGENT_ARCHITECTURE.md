# Calculator agent architecture

**One model chooses actions from the current device state.** The host owns
authorization and input. The calculator ROM performs the calculation. The
[interactive implementation](#interactive-implementation) is the production
path in the app and local web service.

<a id="从这里继续"></a>

## Current status

### Approved interaction refactor (2026-12-28)

The following decisions supersede conflicting prototype constraints and historical
acceptance criteria below. They describe the target. See the
[development log](DEVELOPMENT_LOG.md) for delivered stages. The comparison
baseline is `de55902`. Keep HP 50g ROM 2.15, isolated private and foreground
instances, AppKit, and one model-directed loop. A feature is ready only after
its controls, permissions, on-device evidence and regression checks agree.

1. The calculator belongs to the user. Indicate active foreground input with a
   transparent keyboard cover and a takeover button **below** the keyboard.
   Takeover or Escape revokes the task, stops queued input and releases held keys.
   Restore manual access only after release. Do not rewind or resume automatically.
2. Work with the current stack, directories, variables and programs regardless
   of who created them. Respect normal RPN consumption and explicit preservation.
   Require separate confirmation for destructive changes. Snapshot before input.
   Undo must not overwrite intervening user work or promise to retract real prints.
3. Offer physical gestures and command entry, with real legends, six soft-key slots,
   focus, mode and LCD feedback. Let the ROM judge mathematics. No command or key
   path registration, task-specific prompt or model-ID admission list may be required.
   Restore temporary settings after normal completion. Leave explicit changes intact.
4. Authorize ordinary work at task scope. Allow incremental plans, re-observation,
   clarification and progress updates without a fixed total step count or one-supplement
   restriction. Serialize device writes and recheck the live target before each batch.
5. Let the model recover from confirmed failures. Retain confirmed effects and
   diagnostics across retries and restores. Repeated actions alone do not imply
   failure. Unknown input outcomes suspend writes until reconciled.
6. Keep one local conversation per document, with retrievable history, object versions
   and a bounded working context. History cannot restore permission. Defer long-term
   preference memory. Keep credentials and provider replay out of durable history.
7. Use an independent sandbox to explore, optionally from an authorized local copy.
   Return to the current foreground to execute the verified method. Recheck dependencies
   after manual edits. Defer private-only delivery, object import and document export.
   A private receipt never proves a foreground calculation or real printing.
8. Discover or explicitly verify provider capabilities. Support manual IDs, protocol
   choice, adjustable reasoning and optional vision and streaming. Pause for a budget
   extension with progress intact. Keep hard resource bounds and account across retries.

### Recovery and authorization plan

The 2026-12-29 revision retains the eight decisions above. It supersedes
implementation constraints that linked screen recognition, input permission
and device evidence. Baseline `b751771` hid a readable stack and sent 56
identical correction requests after a wake. R1–R4 now run in the app.
R5–R7 are paused. Local ROM tests use scripted decisions and cannot
establish how often a live model will independently complete a task.

| Stage | Work and acceptance criteria |
| --- | --- |
| R1 | Include actionable failure feedback and distinguish changed proposals from a repeated request with no new evidence. Suppress unchanged automatic resubmission before charging or prompting for more budget. Keep useful exploration and account for actual calls. |
| R2 | Sample device objects, LCD interpretation and input receipts independently. Preserve device evidence on uncertain screens. Test a partly visible multi-line stack, an actual popup and unreadable pixels. Never promote hidden objects into visible operands. |
| R3 | Replace key-caption and spelling heuristics with evidence of the scope and effects of an operation. Ordinary arithmetic such as 12 × 34 requires one manual task decision or zero manual decisions in automatic mode. Protect destructive changes, external output and unknown effects before dispatch. |
| R4 | Distinguish zero input, a confirmed wake, an intervening edit and an unresolved write. Reobserve after a power transition without replaying accepted work. Revoke stale approvals and maintain the takeover barrier. Check matrix entry and rank starting with existing objects, including a sleep transition. |
| R5 | Add independent directory, variable, program and setting reads. |
| R6 | Extend historical object versions and verify temporary setting restoration. |
| R7 | Evaluate autonomous behavior with authorized live inference and a spending limit. |

Retain the original requests in regression fixtures. Vary object shape, stack
depth, focus and timing. Never encode the example, a recovery sequence or a
catalog of command effects in the product. Treat a stable device state,
the visibility of a particular object and permission to modify it as distinct facts.

### Execution efficiency plan

The 2026-12-29 execution review supersedes the earlier restriction to one
unmodified contact on the main stack. The real run at baseline `9180a90`
used 33 model requests, 25 manual decisions and 75 contacts in 249.846 seconds.
It succeeded, but every one of its 22 foreground batches required manual
review. The previous direct-entry exercise missed the interactive path.

The three stages below are implemented. R5–R7 remain paused. Compare the
[five execution scenarios](../tools/evals/sequence/interaction-efficiency.smoke.mjs)
with scripted decisions before interpreting a live model trace.

1. **Auto-run.** Bind ordinary effects to one task grant across stable device,
   editor and menu transitions. Measure effects locally. Preserve separate
   consent for irreversible output, destructive changes, unbounded effects,
   unresolved prior input, wake and budget renewal. A screen name, command
   string or model assertion alone never confers permission.
2. **Batch execution.** Submit known data and predictable gestures together.
   Observe locally and return at a real decision or an unexpected change.
   Match the current machine, focus, accepted prefix and paper, and stop
   immediately on takeover. Teach the general tool contract without embedding
   task-specific answers or key sequences.
3. **Working context.** Preserve the user goal, current device, recent
   evidence, unresolved issues and provider replay pairs. Compact older tool
   output, keep exact history retrievable and avoid repeated keyboard,
   screenshot and manual payloads. Report actual spend separately from estimates.

Use the original request and varied alternatives for regressions. Target
3–5 model decisions and under 30 seconds for the direct calculation, with
zero manual reviews of ordinary work in Auto-run. Record actual results for
the interactive path as well. Distinguish local ROM timing, approval time and
model latency. Offline scripted tests alone cannot establish live performance.

The final focused replay used the default task budget and an isolated 2.15
ROM. Repeating the original 75 contacts in 22 batches took 48.17 seconds,
including 19.73 seconds of local checks. Only the initial wake needed a
manual decision. The three-batch editor path used five scripted decisions
and took 30.14 seconds. Whole-object entry used three scripted decisions and
took 20.01 seconds in Auto-run and 19.69 seconds in manual mode. Both
optimized paths required zero manual decisions in Auto-run. The manual run
required one. All retained the original stack and paper. Timings exclude
boot and fixture setup, independent grading, human response time and network
inference. The editor path remains close to the target and can exceed it.

An offline projection of the original 33 requests reduced message JSON
from 1,681,015 to 361,038 UTF-8 bytes. Each latest tool result remained
intact. This comparison excludes the system prompt and tools and does not
measure token charges.

### Interactive implementation

The launcher enters [web.ts](../tools/packages/mac50g-agent/src/web.ts).
AppKit supplies a fresh window credential, an optional document UUID and the
private parent channel. The page receives only its own credential in the
matching loopback main frame. The launcher drops both private environment
variables before spawning children. The server authenticates the local API
before reading a body. A client cannot choose a socket or history file.

The production flow is

```text
user request + authorized history
    → model decision
        → answer, progress, clarification, manual or history
        → foreground observation or proposed input
            → task approval and a local effect check without a held key
            → separate manual review if an effect remains unproven
            → reread under a short lease
            → actual input, stable readback, release
        → private exploration
            → return, reread foreground, new proposal
    → model decision with the latest receipts
```

| Component | Responsibility |
| --- | --- |
| [run.ts](../tools/packages/mac50g-agent/src/interaction/run.ts) | Maintain one model loop, budget and paired tool exchanges. Keep private reasoning out of the UI. Stop on cancellation and report only actual effects. |
| [progress.ts](../tools/packages/mac50g-agent/src/interaction/progress.ts) | Compare rejected proposals, available tools and fresh observations. Keep request IDs, changing counters and narration out of the comparison. |
| [actions.ts](../tools/packages/mac50g-agent/src/interaction/actions.ts) | Expose tools for the current device. Bound each proposal to a single tool decision. Keep model text separate from host grants. |
| [input.ts](../tools/packages/mac50g-agent/src/interaction/input.ts) | Encode literal text and command captions from the live keyboard. Spell unprinted names with ALPHA. Physical taps, holds and chords remain available for other input. |
| [foreground.ts](../tools/packages/mac50g-agent/src/interaction/foreground.ts) | Compare session, revision, object identities, pixels, modifiers and paper. Check requested focus and soft-key labels. Record each accepted prefix and its observed effect. |
| [effects.ts](../tools/packages/mac50g-agent/src/interaction/effects.ts) | Bind a measured path to the active task, objects and panel. Verify every foreground result before the suffix proceeds. |
| [windows.ts](../tools/packages/mac50g-agent/src/interaction/windows.ts) | Partition long proposals at complete step boundaries using the current device capacity. Preserve receipt numbering and stop at a partial result. |
| [CalculatorProtection.swift](../Sources/Mac50g/CalculatorProtection.swift) | Validate the supported RAM layout and compare HOME, directory identity and flags in the worker's readback. Keep protected bytes local. |
| [ForegroundPreview.swift](../Sources/Mac50g/ForegroundPreview.swift) | Rehearse a bounded proposal on a temporary local helper with isolated input and paper. Destroy it on completion, cancellation or timeout. |
| [contacts.ts](../tools/packages/mac50g-agent/src/interaction/contacts.ts) | Own short input leases, receipt validation and the order of physical presses and releases. |
| [wake.ts](../tools/packages/mac50g-agent/src/sequence/wake.ts) | Check one separately approved wake, then report the power receipt and continuity separately from screen recognition. |
| [CalculatorControlService.swift](../Sources/Mac50g/CalculatorControlService.swift) | Own the task ID, native lease, held keys, worker release barrier and latest undo snapshot. Takeover invalidates input before the cover moves. |
| [history.ts](../tools/packages/mac50g-agent/src/interaction/history.ts) | Keep one private file per native document. Retrieve observed versions by turn, observation, device or level. Preserve sharing boundaries after restart. A standalone page uses process memory. |
| [history-context.ts](../tools/packages/mac50g-agent/src/interaction/history-context.ts) | Select complete exchanges under the current token allowance. Project older payloads without mutating history, reasoning replay or the current user goal. |
| [exploration.ts](../tools/packages/mac50g-agent/src/interaction/exploration.ts) | Open a clean, continuing or separately authorized copied machine. Retain failed attempts. Require fresh foreground evidence after returning. Never deliver a private document or import objects. |
| [capabilities.ts](../tools/packages/mac50g-agent/src/providers/capabilities.ts) | Combine explicit metadata with user-initiated probes. Isolate evidence by endpoint, protocol, credential, model, configuration and version. |
| [budget.ts](../tools/packages/mac50g-agent/src/interaction/budget.ts) | Account for model calls, measured or estimated tokens and active time. Ask at safe boundaries and exclude time waiting for consent. |

### Authorization and evidence in the interactive path

- Use the current RPN operands without requiring ownership by an earlier AI
  operation. Re-entry of an identical object changes the input revision. A
  change during review invalidates the pending input. The model receives a new
  observation and can revise its method.
- The device sample contains independent RPL, LCD and paper evidence. The
  numbered gutter bounds each visible stack object across multiple lines.
  A covered or uncertain stack can retain `deviceStack` as provisional
  evidence. Only `stack` supplies confirmed operands, results and level history.
- Task approval includes a local check on a disposable copy. The internal
  `preview_input` request uses the host socket and the active native task ID.
  The model has no preview tool. Only comparison digests, screen kinds and a
  navigation indicator return to the local verifier. No copy, private paper or preview
  value enters the conversation. The user's exploration machine is independent.
- A stable stock RPN screen can start ordinary work. Task-owned editor or
  menu focus can continue it. Use the actual device keyboard and an exact
  chain of measured contacts. Recheck protected storage, active panel,
  object identities and paper before continuing. A busy ROM can be observed
  again within a bounded interval without reissuing an input.
- A local measurement covers at most 64 contacts and 20 seconds. Split
  a longer proposal only between complete actions and reobserve at each
  boundary. Never split a chord or a single object during measurement.
  Review an unmeasurable action separately. Task control remains revocable.
- A successful preview covers only the observed effects on the supported
  device. Unknown storage mappings, changed protected data, stack erasure,
  printing or unsupported effects require a separate decision. A new task
  cannot silently inherit a user's open editor. Keep wake, prior uncertainty,
  budget extensions and model-directed copying separate from ordinary input.
- Keep the latest evidence and pair every retained provider call with its
  own results. Remove repeated layout fields and older manual payloads.
  Use `historyRef` for exact recoverable objects. Preserve the latest complete
  state and unresolved side effects when older context needs to shrink.
  A protected memory digest supplies no per-variable contents for R5.
- A passive observation never wakes the device. Recheck the sleeping machine
  after a separate user decision. If it woke in the meantime send no key.
  A confirmed ON accounts for the power transition alone. Show the new
  observation and require a fresh proposal. Neither a changed display nor
  an approved wake can resolve a previously unknown side effect.
- A native task spans several short locks. The user can operate the foreground
  while the model thinks, waits or runs privately. Use **Take over** below
  the keyboard or Escape during input. The release acknowledgment determines
  when manual input resumes. An explicit continuation starts a new task.
- Snapshot before the first write. **Edit → Undo Last AI Operation** restores
  the last eligible segment. Preserve real paper. Reject a restore that would
  overwrite a newer input revision. A mounted external SD card prevents a
  complete undo snapshot and therefore prevents assistant writes.
- The model can request more observations or revise its proposal without a
  fixed number of corrections. Return actionable diagnostics after a rejection.
  Stop unchanged correction cycles before another inference or automatic
  budget prompt. A missing receipt cannot authorize a retry.
  Preserve the last readable stack and paper. Require a fresh read and manual
  review before new input in a later turn. Keep failures across private resets.
- A verified foreground operation confirms accepted input and stable device
  feedback. It does not grade the model's explanation or certify the requested
  mathematical answer. A ROM error is visible. Private-only work remains
  incomplete even if its virtual output is correct.

### Working limits and remaining checks

The starting allowances are 64 calls, 180 seconds of active time and 500000
tokens. The user can adjust them and extend a running task. The process safety
bounds are 1024 calls, one hour and 4000000 tokens. Per-call output defaults to
16384 tokens, capped by the reported model capacity and the host maximum of
262144. A missing counter is marked as estimated. Individual device batches,
manual retrieval, output and ROM execution still have finite resource limits.

Stored object versions cover what the device returned and the decoder could
read. Directory navigation and program inspection use the actual keyboard and
LCD. A full directory inventory, a per-variable before-and-after comparison,
and independent verification of every temporary setting are open work.
Treat opaque effects conservatively. The provider capability cache currently
lasts for the server process. Persistent preference memory and multiple chats
are outside this release.

[Original failures](../tools/evals/sequence/interaction-baseline.json) and
[reference measurements](../tools/evals/sequence/interaction.smoke.mjs) are
kept separate from the [interactive keyboard exercise](../tools/evals/sequence/interactive.smoke.mjs)
and [two formula paths](../tools/evals/sequence/interactive-formula.smoke.mjs).
The [recovery exercise](../tools/evals/sequence/interaction-recovery.smoke.mjs)
checks a partially visible object, arithmetic, power transition and rank.
The [approval exercise](../tools/evals/sequence/interaction-approval.smoke.mjs)
checks the live HTTP stream and a real ROM behind a simulated provider.
Run the isolated host exercises serially after building the tests. They use
scripted model decisions. A real-provider comparison, including the full cable
problem, requires authorized inference and a spending limit.

## Historical prototype and comparison evidence

The remainder records the earlier design, evaluation methods, trace format and
migration history. Its sequence admission tables, permission rules, handoff
options and fixed stopping thresholds are frozen for comparison. They do not
specify the current product behavior. Do not expand a historical table to add
support for a new model, key, command, failure or request.

<details>
<summary>Earlier architecture and evaluation record</summary>

### Existing implementation before the interaction refactor

**A1 and A2 implemented.** The foreground and sandbox paths accept natural answers.
Neither offers `finish_task` or `finish_sandbox`. The sandbox opens without a
task declaration. Manual lookup is optional from the first response and remains
available after a device choice. The [A3 live comparison](../tools/evals/A3_RESULTS.md)
is complete. More correct results reached the user on new questions, with
lower latency and token use. The sample does not establish better device
skills. Unsupported answers and an extra private print remain open findings.

The old executor was removed on 2026-12-26. **Both the development app and the local
web UI use `execute_sequence` for foreground operations.** For an ordinary request,
the model reads the user's words in context and decides whether to consult the
manuals, inspect the calculator, review the previous run, ask a question,
pause the request, or propose operations. The host checks the proposed result levels,
protection of the existing stack, random generation, print order, and any need to turn
on the calculator. Each proposal requires confirmation by default. Users can enable
[Auto-run for the current conversation](#execution-mode-for-the-current-conversation)
next to the input field. Clearing the stack always requires separate confirmation.

This is the sole current design document for phase 5. It distinguishes intended
behavior, prototype evidence, and outstanding work.

**[Dual-instance sandbox](#dual-instance-sandbox) — S1–S6 implemented.
S7 measured. Release blocked.**
The development app can start a private calculator on demand. Choose **Sandbox only**
to exclude all foreground operations. On a fresh ordinary turn the model can also
choose the sandbox before touching the foreground. A live model explored the ROM,
consulted the manuals, recovered from an error and printed the corrected result
privately. See [S5](#sandbox-implementation-plan) for the partial runs and limits
of this evidence. Local state copying remains a separate native capability.
With an eligible private result the user can [review a foreground proposal or open a
separate document](#results-and-handoff). S6 used an offline planner and
two real ROM instances. In the [S7 live series](../tools/evals/S7_RESULTS.md)
the sandbox completed 8/15 trials from a ready RPN stack and 6/15 from
a cold boot. Two cold runs passed the app's checks without sufficient
evidence for the requested program execution.

**Release acceptance is still pending.** Batches
[01](#01-freeze-the-baseline-and-scoring-rules),
[02](#02-define-the-sequence-protocol),
[03](#03-require-reasoning-and-support-text-and-images),
[04](#04-integrate-the-original-manuals),
[05](#05-encode-objects-and-preflight-entire-sequences),
[06](#06-capture-complete-stacks-and-print-evidence-at-each-step),
[07](#07-execute-serially-on-an-isolated-rom),
[08](#08-connect-the-single-agent-loop), and
[09](#09-resume-across-turns-and-test-failure-handling)
have passed the checks defined for each batch.
[Batch 10](#10-switch-over-and-remove-the-old-path) completed the first paired evaluation and
removed the old entry points.

The development build includes the [Agent Debugger](#agent-debugger) and retains the existing
decision and retry limits. Use the traces to check stack order for multiple results,
print order, and decisions with device access disabled. Restore coverage of earlier
scenarios, then repeat the [release checks](#release-checklist).

- Only Calculator is available. Verify HP 50g ROM 2.15 first. Other models need
  separate checks of manuals, key mappings, objects, and readback. Standalone manual
  Q&A and guided practice remain on hold. Pause a mixed request in full if it includes
  either goal, and keep any pending calculation.
- Keep [input option 3](#input-protocol) and [output option A](#output-protocol)
  for foreground sequences. One model manages the stack and decides what to try.
  The same loop offers [private exploration](#exploration-loop). Keep a single
  guarded path to foreground writes. Avoid task-specific skills, a separate
  planner and execution tiers based on problem type.
- Accept only models that support reasoning. **Enable reasoning on every inference**
  and remove the user toggle. Runs without reasoning remain only as historical data.
- Use [prototype results](#prototype-results) to identify risks. Isolated evaluations can now drive
  a real ROM through `execute_sequence`. Report execution quality with fixed proposals
  separately from a live model's ability to propose and recover on its own.

## Model-directed agent loop

**Design decision, 2026-12-28.** The same model chooses
what to do next on the foreground and sandbox paths. The host exposes tools,
enforces permissions, executes calls and reports what actually happened.
The ROM performs calculations. Keep the existing single agent, device workers,
manual index, observation tools and [debugger](#agent-debugger).

In the [S7 follow-up](../tools/evals/S7_FOLLOWUP.md), the model declared a run
of the original program, reproduced its fault and successfully ran a correction.
The host rejected both answers because the first declaration bound the task to
the original program. The new design preserves the user's request and the two
executions. The model can revise its plan at any point.

### One decision per response

```text
User request and linked clarifications
    ↓
Host supplies current observations, prior effects, available tools and limits
    ↓
Model chooses the next action ←───────────────────────────────────────┐
    ├─ Ask for missing information → wait for the user's reply ───────┤
    ├─ Call a tool → host checks arguments, authority and budget      │
    │                  ├─ Rejected before input → return reason ──────┤
    │                  └─ Allowed → execute and return observations ──┘
    └─ Answer in natural language → show reply and device facts separately
                                      ↓ if a sandbox result is available
                               User chooses whether to keep it private,
                               save a new document or review foreground changes
```

The model compares the user's request with the evidence after each result.
It can gather more information, change methods, ask a question, pause or
answer. It should stop when the evidence suffices. If blocked, explain what
was achieved, what remains uncertain and why. A reply may be useful even
when the task is incomplete. The host never infers task completion from prose.

| Provider response or event | Host behavior |
| --- | --- |
| Normal stop, nonempty visible text and no tool calls | Deliver the text once and end the turn, even on the first response. No closing tool or extra model pass. |
| One valid tool call | Dispatch only that call under current permissions. Accompanying text is provisional. Return the tool result to the model or wait for the requested user input. |
| Empty reply, malformed call, unavailable tool or parallel calls in a complete response | Execute nothing. Return the specific problem and available actions within the retry budget. Never accept accompanying text as a fallback answer. |
| Truncated or interrupted stream, missing normal end, provider failure or cancellation | Discard the pending response. Preserve confirmed effects and report the interruption. Never execute a partial call or publish a partial stream as an answer. |

A provider ending with `tool-calls` but supplying no valid call is a protocol
error. Preserve provider replay data for valid exchanges. Check cancellation,
ownership and budget before dispatch or delivery. Explicit stop, pause and
exhausted limits can end a run without an answer. Show the reason in the UI.

### What the host keeps

- **Request and plan.** Retain the original wording, linked user revisions and
  clarifications. Keep any model plan optional and replaceable. Open a sandbox
  with `start_sandbox({})`. Remove the startup declaration of `run`, `repair`,
  original program body, empty-stack requirements and recovery strategy.
  A plan conveys no authority. Only the user can change the requested outcome.
- **Tools and context.** Let the model consult the manuals on demand, including
  before choosing a device. Return original passages, figures and physical PDF
  pages. A lookup neither selects a calculator nor grants device access.
  Offer reads, history, keys, UserRPL, checkpoints and foreground sequences
  according to access. Retain the latest screen, all six soft-key slots, known
  stack or ALG reading, confirmed effects and unresolved errors during
  compression. Allow earlier observations to be retrieved by reference.
- **Device facts.** Bind each observation to the tool call, calculator, session,
  task revision and attempt. Record confirmed input, actual LCD, stack when
  readable, paper changes and checkpoint transitions. At EVAL retain the
  compiled operand, depth below it and outcome when observable. Preserve
  unknowns. A restore keeps earlier faults available as history and invalidates
  discarded results and prints as evidence of current state.
- **Recovery.** Distinguish zero input, a confirmed prefix followed by a ROM
  error, and uncertain effects. For a rejected call identify the invalid field
  or unavailable capability. For a ROM fault return the diagnostic, last
  confirmed input and LCD. Let the model choose how to proceed.
  On unknown effects suspend writes and reconcile through read-only checks.
  Never automatically repeat a possible write, print or random draw. Retain
  cancellation, time, token, call, device and no-progress limits across retries.
- **Delivery.** Show the model's answer separately from host-rendered readings
  and action history. Remove `finish_task` and `finish_sandbox` from the tools
  exposed to the model. It no longer has to submit checklists, copy measured
  values and counters, or format placeholders. Keep the underlying facts in
  the host. Optional references can link to real observations. An invalid reference
  earns no evidence label and cannot suppress an otherwise valid reply. Reserve
  verification labels for specific confirmed device facts. A text answer alone
  cannot mark a task verified, commit a checkpoint or trigger a device action.

### Permissions and handoff

Keep [execution modes](#execution-mode-for-the-current-conversation), explicit
controls, read-only access and disabled-device behavior. Keep a question
pending until the user answers or cancels. Prefer private exploration
for uncertain operations. Once exploration starts, keep the turn private.
Copying state locally and disclosing it to a provider require separate authority.

For ordinary foreground work keep `execute_sequence` as the only model
write path. The model can propose remaining work without `requestSupplement`.
Apply the existing cumulative preflight, duplicate-effect checks, authorization
and lock-time state checks to every new proposal. Keep separate confirmation
for clearing. Preserve the approved suffix and any uncertain step independently
of the answer. A resume cannot add work or reuse an expired approval.

Derive [S6 handoff](#results-and-handoff) eligibility separately for each action
from the current private state and confirmed operations. The host may offer a
new document when the sandbox can be safely saved. Offer foreground application
only for a supported, reproducible proposal. The user initiates either action
with a fresh single-use ticket. Applying requires explicit review even in Auto-run,
state revalidation and independent foreground readback. Never replay the
exploration history. An unavailable handoff leaves the private answer visible.

## Three-stage implementation plan

A1 and A2 are implemented. A3 compared pre-A1 `ae90c58` with post-A2 `a0bf8e3`.
The earlier [sequence migration](#refactoring-plan) and [sandbox stages](#sandbox-implementation-plan)
retain their original results and release obligations.

- [x] **A1 — Accept natural answers and separate device evidence.**
  Update the [provider adapter](../tools/packages/mac50g-agent/src/providers/sdk.ts),
  [shared loop](../tools/packages/mac50g-agent/src/sequence/loop.ts) and
  [sandbox controller](../tools/packages/mac50g-agent/src/sandbox/controller.ts).
  Retire both closing tools on both paths, including instructions, forced
  retries and tool filters. Remove startup goal enforcement while
  preserving native measurements. Decouple progress, UI evidence and handoff
  eligibility from the closing claim. Keep old traces readable.
  Record answer delivery, confirmed device activity and the reason the run
  ended separately in the debugger. Keep the redacted export rules.

  **Verify** normal answers before and after tools on both paths. Test text
  followed by a tool call in the same stream, blank text, truncation and
  cancellation. Reject invalid and incomplete responses without input.
  Replay the repair that produced 19
  and the GRD header with no numeric value. Empty EVAL and execution above
  a retained program must remain distinguishable from execution on empty.
  Check that prose cannot approve writes, erase partial progress or issue a
  handoff ticket without supporting state.

  **Evidence, 2026-12-28.** Four targeted DeepSeek V4 Flash trials on isolated
  HP 50g ROMs delivered the exact final response. In all three sandbox trials
  seven tools remained available when the model answered. The repair produced
  19, the MODE task returned GRD and the checkpoint task printed 42 once.
  The foreground trial reached 1 for sin(π/2) after two separately approved
  batches. Its final response omitted the first approved route. No tools
  remained after the supplement. These observations demonstrate delivery
  and its limits. See A3 below for matched trials.

- [x] **A2 — Let the model choose how to explore and recover.**
  Replace automatic opening retrieval with model-selected manual access.
  Unify feedback for rejected proposals, device errors and unknown effects.
  Keep the request, revisable plan and scoped observations distinct across
  compaction, restores and follow-up turns. Trace the next decision and the
  feedback actually sent in [outbound requests](#trace-records-and-their-limits).

  **Verify** a direct calculation without retrieval, a lookup before choosing
  a device, a late lookup after a fault and a change of method. Test a lost
  print receipt, stale state, cancellation and budget exhaustion. Exercise
  foreground supplements, resume, isolation and both S6 actions on isolated ROMs.

  **Evidence, 2026-12-28.** Eleven [targeted trials](../tools/evals/README.md#a2-exploration-probes)
  with DeepSeek V4 Flash used 112 provider requests on isolated HP 50g ROMs.
  None included a manual passage in the opening request. Direct arithmetic and
  GCD each ran twice without a search. A menu trial retrieved originals before
  opening the sandbox. A repair trial reproduced a division error, corrected
  the program and then consulted the manuals. The two long tasks restored
  checkpoints twice each. Both fetched two history pages and reported the
  earlier RAND reading, error, final 61 and single virtual print.

  Two of the first five trials stopped on repeated parallel proposals.
  One stopped before the helper started and one had already reached 11.
  After clarifying the serial protocol and rejection feedback, all six
  targeted reruns delivered answers. A subsequent guard also restricts
  retries outside the sandbox to lookups and available private starts.
  These are debugging samples on different builds. Keep both failures
  outside any claim about general reliability.

- [x] **A3 — Measure autonomous completion with live models.**
  Version the [S7 audit](../tools/evals/s7-audit.mjs) so new runs need neither
  a closing claim nor initial retrieval. Preserve historical scoring. Freeze
  revisions, questions, initial states, manual library, provider settings,
  repetitions, limits and scoring before running either arm. Compare the
  baseline and new loops on the same inputs. Report old regressions separately
  from unseen questions. Keep reference solutions out of the model context.

  **Verify** the requested operations, result and delivered answer independently
  against actual records. Include the cosine plot that the model left after
  drawing it correctly. Count premature answers, unsupported claims, correct
  results left undelivered, unnecessary actions after success and recovery
  after errors. Report first-pass and final success, consistency across runs,
  latency, usage and cost. Keep scripted, live and packaged results separate.
  Block rollout on unauthorized effects, isolation failures, duplicate writes
  or unsupported device verification. Retain the [release checklist](#release-checklist).

  **Evidence, 2026-12-28.** The [60 live trials](../tools/evals/A3_RESULTS.md)
  followed a [frozen protocol](../tools/evals/A3_PROTOCOL.md) with DeepSeek
  V4 Flash. On eight new tasks repeated three times, complete outcomes rose
  from 18/24 to 22/24. Median agent time fell from 28.9 to 18.5 seconds and
  mean tokens from 56,454 to 36,929. Five tasks passed all three times on
  the old build and six on the new one. Agreement including failures was
  83.3% on both. All five new-only successes already had correct old device
  results. The old agent lost six answers at closing. The new agent claimed
  an unreadable stack was empty and printed an extra value before restoring.
  On two separate regressions both reached all six device targets. Strict
  answer scores fell from 5/6 to 3/6 due to inaccurate descriptions of
  the graph window and input history. No unauthorized foreground changes
  or isolation failures were observed. Release acceptance remains pending.

<a id="运行调试器"></a>

## Agent Debugger

Open **View → Agent Debugger** (⌘⇧D) to browse run history. In the app, choose
**Inspect run** on an assistant reply to jump to the first issue in that run. The
link clears previous filters and returns to Overview. If the debugger cannot find
the run, it displays a notice. A standalone browser has no native message bridge,
so it omits this link.

The calculator and debugger each have their own AppKit window. The assistant continues
to use the existing Vue page. The reply link passes a run ID through the main WebKit
document. The debugger reads the local files directly, so the menu can open saved traces
even after the assistant service exits. This requires no new HTTP endpoint for reading
history. The debugger cannot approve operations, resend requests, issue keystrokes, or
repeat a print job.

### Investigating a run

1. **Select a run.** Search the left pane by request, model, ID, indexed command, or
   error code. Filter by failure, incomplete run, execution path, or retry. Select
   **This conversation** to compare turns. **Follow latest** selects the newest
   matching run. Selecting an older run manually turns it off. The window checks for
   changes once a second and loads new events incrementally. Closing the window stops
   tracking and releases the details without interrupting the calculation.
2. **Read the timeline.** The center pane lists model calls, manual lookups, controller
   decisions, and device events in order. **First issue** expands the failing step.
   The Overview pane on the right shows the error code, step, whether any keys were
   sent, recovery attempts, and the reason for stopping. Check the final task status
   and device evidence as well. A successful host call can still end in a rejected
   task. A run can also recover from an earlier error.
3. **Check the context.** Select a model call to inspect history filtering, compression,
   pending questions, and resume state. Expand the call to see the assembled messages
   and each outbound request separately. The manual details show the query, bilingual
   index, hit ranks, attached text and illustrations, limits, and reasons for exclusions.
   Click an image to view the snapshot saved for that run. Page links open the physical
   page only if a local copy of the original PDF passes the edition check.
4. **Compare calls.** Use **Changes** in the right pane to compare adjacent calls, the
   input before and after attaching material, or the host's assembled request and the
   outbound payload. Choose **Set baseline** to pin a snapshot, then switch runs to
   compare models, builds, messages, tools, responses, timings, and usage. The inspector
   shows at most 200 differences and 4,000 characters per value. Switch to JSON to see
   the redacted fields of the selected event.
5. **Follow the private calculator.** Open **Sandbox** in the right pane. Follow
   the latest recorded LCD as the run grows, or select an earlier sandbox event
   to pin it. Return to the latest LCD with the checkbox. Inspect the confirmed
   keys, active soft-key labels, stack, virtual paper, source and manual references.
   A restored branch remains visible as discarded. The footer counts foreground
   keys separately from sandbox contacts across all attempts. A manual lookup
   has no new LCD. During a batch the preview changes when the host records the
   result. It never polls the emulator or issues input.

In a historical run that asked for the rank of a random matrix and a printout, step 1
of the first turn returned `invalid_input`. The `tool_start.args` object was empty.
The debugger matched the call ID to `model_response` and recovered the original 7-step
proposal. The second turn retained the arguments for 8 steps, but step 2 tried to push a
command as an object and returned `unsupported_object`. The two turns sent 0 keystrokes.
The trace identified both proposal errors before execution without touching the
calculator again. The debugger makes no changes to the prompt, step compiler, or retry
limit based on this case.

### Trace records and their limits

Each run has one JSONL file. The default directory is
`~/Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/conversations/`.
Set `MAC50G_AGENT_LOG_DIR` to the same absolute path for both the writer and the reader
to override it. New directories use mode `0700` and files use `0600`. The left pane
reads only the start and end of each file. Selecting a run triggers background decoding
of the details. The logger deduplicates long text and PNGs within each run.

Leave missing stages, attachments, retry indexes, and conversation relationships
unknown in older traces. A run without a closing record stays incomplete. Count corrupt
lines and individual lines over 16 MiB as invalid. Each Base64-encoded image must be
under 4,000,000 bytes. The PNG cache is limited to 24,000,000 bytes per run.

| Question | Evidence |
| --- | --- |
| Which messages did each turn include? | `run_start` records the build, execution path, and conversation, turn, and run IDs. `session_context` records page filtering, server trimming, and retained text. The page and server each count from 0. Positions in `context_compression` start at 1. |
| What did retrieval find and what left the host? | `manual_context` records hits and selection. `model_request` records the current inputs, including earlier tool results. Link a lookup to its returned originals in the next `model_outbound` by tool call ID. `model_context` records the assembled input. For each transport attempt, `model_outbound` records allowlisted fields of the request body passed to `fetch`. This does not establish that the service received it. |
| Who approved or declined the request, and why did it stop? | `confirmation_result.reason` distinguishes a manual decision (`user`) from automatic approval (`automatic`). `model_response` or `model_error` records the response or error. `agent_decision` and `sequence_stage` record validation, locks, changes in device state, retries, and termination. |
| Which actions took effect? | `tool_start` and `tool_result` pair arguments with outcomes. For sequence execution, `mcp_call` and `device_step` distinguish sending, acceptance, and readback. They preserve captured stacks before and after each step, the LCD, all six soft keys, and changes to the paper tape. Missing acknowledgments remain unconfirmed. |
| What happened during exploration? | Match a `model_response` proposal to its `sandbox_step` by tool call ID. The step records the private attempt and confirmed effects. Compare it with the next `model_outbound` to check what feedback left the host. A rejected parallel group has a decision and no executed step. Restoring a checkpoint begins a new attempt. |
| How did the run end and what did it cost? | `run_end` separates host status from task status. Its `traceIndex` stores a limited set of search terms and retry counts. Usage comes from provider receipts. Requests blocked by the local budget do not count as model calls. Missing usage is shown as unrecorded, with no estimated cost. |

Run and event IDs serve only to locate records. The logger and history reader filter
credentials, lock tokens, replay signatures, and private reasoning text.
**Local traces may still contain user messages, images, prompts, and calculator data.
Copying details preserves sensitive text.** For sharing, choose **Export redacted
diagnostics…**. The export uses the snapshot at the time of the click and includes
only known stages, states, approval sources, error codes, durations, and counts. It
excludes conversation text, attachments, run IDs, key names, and calculator contents.
Both the timeline and the export determine manual or automatic approval solely from
confirmation results. Older records retain their original status when the source is
missing, with no assumption of manual approval.

### Debugger implementation milestones

| Batch | Scope | Acceptance checks |
| --- | --- | --- |
| 01 | History index, three-pane window, links between original proposals and receipts | Find both rejections, the first issue, zero keystrokes, and usage in old logs. Tolerate missing endings, invalid lines, and unknown events. |
| 02 | Conversation, message, run, and event IDs, live updates, and reply links | Preserve selection during concurrent appends. Keep turns separate when tool IDs repeat. Avoid rebuilding the chat service. |
| 03 | Outbound model requests, history trimming, pending questions, resume state, and adjacent-turn comparisons | Check the system prompt, messages, tools, and attachments for each turn. Distinguish the initial input, the assembled request, and the outbound payload. |
| 04 | Retrieval hits, original text, illustrations, ranking, and attachment budgets | Distinguish hits from attached content and explain exclusions. Mark unavailable material and historical versions. |
| 05 | Controller decisions on drafts, approval, locking, retries, and termination | Distinguish local rejection, user refusal, stale device state, model errors, and budget exhaustion. |
| 06 | MCP and device execution evidence | Distinguish queuing, acceptance, and confirmation. Inspect each step's keys, stack, display, and new tape. A missing acknowledgment must never be recorded as unsent input. |
| 07 | Run comparisons, statistics, redacted export, and integration regression tests | Compare the same request across versions and exclude credentials from exports. Closing the window, corrupt logs, partial execution, and lost print receipts must never trigger more operations. |

Implementation entry points include the [logger](../tools/packages/mac50g-agent/src/trace-log.ts),
[outbound request observer](../tools/packages/mac50g-agent/src/context-trace.ts),
[device traces](../tools/packages/mac50g-agent/src/sequence/device-trace.ts),
[history reader](../tools/ai-assistant/native/Debug/TraceStore.swift), and
[debugger window](../tools/ai-assistant/native/Debug/AgentDebuggerWindowController.swift).
Run `pnpm --dir tools eval:debugger` for the
[offline integration test](../tools/evals/README.md#offline-debugger-integration). It exercises both
ways to open the window using the real SDK encoder and synthetic responses. Run the
fixed-proposal regression against an isolated ROM separately. Neither test measures a
live model's success rate at planning on its own.

## Request lifecycle

This example follows a foreground calculation through the
[shared loop](#one-decision-per-response). A model can also answer without input.
The [exploration loop](#exploration-loop) can return a result without sending
any input to the foreground calculator.

```text
User's original request, current conversation, and verified calculator state
    ↓
Host handles explicit controls and offers authorized tools, including optional lookup
    ↓
Model identifies goals, inputs, and constraints ── missing information → ask and save the pending task
    ↓ submit steps
Host checks types, stack effects, and side effects for each step
    ↓ Ask each time or Auto-run for this conversation
Host reacquires the lock and checks device state and approved steps
    ↓
execute_sequence → MCP → Swift host → ROM
    ↓ send keys, wait, and read back after each step
Full stack at every step, final LCD, and new paper tape from this call
    ↓
Model rereads the request and clarifications, checking each requirement and question
    ├─ More operations needed → submit only the remaining work for local checks
    └─ Ready to answer → deliver final text and show confirmed effects separately
```

For a typical calculation, aim for two model responses. The first call receives the
request and available tools and can submit a sequence. The second receives
the tool result and explains it or proposes a correction. The executor waits and reads
back between steps on its own. Count every clarification, interaction, and recovery
attempt against the budget. The two-response target never permits skipping verification.

| Component | Responsibilities |
| --- | --- |
| Model | Interpret natural language, revisions, and references. Select commands, extract arguments, organize the stack, check the original request, answer it, and explain limitations. |
| Local controller | Keep the original request, task revision, and trusted objects. Check types, calculator model, permissions, and budget. Handle cancellation, confirmation, and result verification. |
| Sequence executor | Encode a single object or command as keystrokes, manage the input lock and waits, and verify actual keystrokes, stack, display, and tape. Never insert `DUP`, `SWAP`, or task-specific steps on the model's behalf. |
| Emulator | Use the existing control service and worker to execute input, run the ROM, and provide actual device readback. Neither the model nor the host may supply a result it computed itself. |

The host handles explicit stop, cancel, and `/recap` commands. For a recap requested in
ordinary language, the model chooses `read_recap`. Both paths read only trusted records
from the current conversation. Never dispatch natural-language requests by keyword,
problem type, or fixed combination. Prompts must not prescribe answers or steps for
individual problems. When an operation is uncertain, preserve the state and report the
missing evidence.

### Model instructions and reply language

The host writes instructions in English for both interface languages. The
[language setting](../tools/packages/mac50g-agent/src/language.ts) sets the default
for answers and clarifying questions. It defaults to Simplified Chinese when omitted.
An explicit request from the user takes precedence.

| Part of the request | Where to edit it |
| --- | --- |
| System instructions and follow-up requests for corrections or missing work | [System prompt](../tools/packages/mac50g-agent/src/system-prompt.ts) and [tool loop](../tools/packages/mac50g-agent/src/sequence/loop.ts) |
| Proposal review and available commands | [Review guidance](../tools/packages/mac50g-agent/src/sequence/review.ts) |
| Tool descriptions, remaining steps and evidence IDs | [Sequence input](../tools/packages/mac50g-agent/src/sequence/input.ts) and [dialogue tools](../tools/packages/mac50g-agent/src/sequence/dialogue.ts) |
| Conversation labels, resume instructions and compact summaries | [History](../tools/packages/mac50g-agent/src/history.ts) and [context](../tools/packages/mac50g-agent/src/context.ts) |
| Instructions accompanying manual excerpts and figures | [Request assembly](../tools/packages/mac50g-agent/src/run-steps.ts) |

Keep user messages, earlier replies, source passages, calculator readings and paper
output in their original form. A [sequence receipt](#output-protocol) may include a
localized diagnostic shared with the interface. Host diagnostics and measured
values stay separate from model-authored text.

The [SDK tests](../tools/packages/mac50g-agent/test/context-trace.test.ts) inspect the
serialized requests for each provider with HTTP intercepted. The
[paired quick tests](../tools/evals/quick-en.test.mjs) check the two sets of 22 turns
independently with device access disabled. They verify what the host sends. Evaluating
the quality of a model's answers requires a separate run.

## Manuals and models

<a id="原文库和双语检索"></a>

### Original manuals and bilingual retrieval

The original text and layout of the two English manuals are authoritative. Search by
English and Chinese titles, descriptions, and command names. Each matching block
includes its source, pages, original text, and associated standalone illustrations.
If a table, formula, or key glyph is unclear, a region of the original page can be
retrieved separately. Keep the library version and block ID together to avoid citing
the same ID in a different library. Bilingual descriptions aid retrieval. They cannot
replace the original text or authorize an operation.

- The assistant and live evaluations share a
  [read-only query interface](../tools/ai-assistant/knowledge-base/original-query.mjs)
  for the external `handbooks-original/HP50g-original.sqlite` database and the adjacent
  `media/` directory. The [resource configuration](../tools/ai-assistant/README.md#how-the-assistant-retrieves-original-passages)
  is independent of the search page's default library. If the database is missing or
  incompatible, or the runtime lacks support, the
  [loader](../tools/packages/mac50g-agent/src/handbook.ts) records the reason and returns
  no manual attachments. The bundled summaries and optional page search are available
  through a separate CLI. The assistant never fills gaps in hits or images from a
  different version of the library.
- The [manual tool](../tools/packages/mac50g-agent/src/manual-tool.ts) runs
  only on a model request. `search_manual` takes a query, optionally in keyword
  mode. The built-in reader also supports a cited block with an adjacent
  direction or physical page. Resolve references within this task's edition
  registry. Missing sources and bad references return bounded feedback with no
  calculator effects. A lookup never spends or restores device authority.
- The first successful query can return up to five passages. Later searches
  can return up to two. Send original text and images as tool results.
  Share the [assembler](../tools/packages/mac50g-agent/src/handbook-content.ts)
  limits across queries, device selection and restores within the turn.
  Allow 48 KiB of text including captions, 2 MiB of PNG data and 24 images.
  Skip whole blocks or images that exceed the budget. Stop repeated identical
  lookups without progress. Keep the device available if the manual budget
  alone runs out.
- The prototype queried a local Qwen3-VL-Embedding-2B-8bit vector index with the
  original request and selected the top five blocks and their standalone figures.
  For each model-selected query record the blocks and images actually used,
  retrieval method, and usage. Flag keyword fallback explicitly when vectors are
  unavailable. A dedicated vector evaluation must stop in that case. Without reliable
  material, ranking alone cannot establish command availability, complete arguments,
  or authorization.
- The host has read-only access to the original manuals. Send only the necessary
  excerpts and device evidence within the authorized scope. Never upload the full
  database, ROM, emulator state files, or memory card contents. Keep API keys and
  resources derived from the manuals out of the repository. On cancellation, discard
  late results and skip any further fallback query.

<a id="思考和图像"></a>

### Reasoning and image support

Check the actual capabilities of the provider, model, and API before use. Apply the
same reasoning policy to planning, clarification, verification, recovery, and the final
answer. Settings, old conversations, and evaluation parameters cannot disable reasoning.
If support is unclear, the provider rejects the setting, or the model is unavailable,
explain the problem and keep the task pending. Never switch to a mode without reasoning.
Follow the provider's protocol for any required multi-turn replay. Reasoning text is
never evidence of execution.

Attach manual illustrations as separate images with the retrieved passages
in the requested tool result. Send real LCD images as
separate parts of the tool result. Check vision support independently. If the model
cannot read a required image, report the limitation and make no claim to have seen it.
Truncated output or a missing normal end frame disqualifies every tool call in that
response, even if the accumulated JSON parses successfully. Recovery uses the same
task budget.

The [endpoint resolver](../tools/packages/mac50g-agent/src/providers/endpoints.ts)
selects one protocol for the configured service. [Discovery](../tools/packages/mac50g-agent/src/providers/discovery.ts)
reads the provider's catalog. The [capability table](../tools/packages/mac50g-agent/src/providers/models.ts)
matches exact model IDs to protocols with reasoning and local function calling, and
checks image support separately. List unknown IDs and incompatible protocols separately.
A successful catalog with no compatible model is distinct from a failed request.
The first compatible entry is the default only when the selection is empty.

The server checks the model and protocol before creating a device client. The SDK
adapter checks vision before sending any image and validates the reported model before
accepting an answer or call. These checks also apply to custom endpoints. They cannot
establish how a service reasons internally. Never retry an inference on a different
endpoint or switch protocols on failure.

| API | Default for an empty selection | [Outbound settings](../tools/packages/mac50g-agent/src/providers/sdk.ts) |
| --- | --- | --- |
| [OpenAI Responses](https://developers.openai.com/api/docs/guides/migrate-to-responses) | `gpt-5.4-mini` | `reasoning.effort=medium`, `store=false`, `parallel_tool_calls=false`. Return encrypted reasoning with the original assistant items. |
| [DeepSeek Responses](https://api-docs.deepseek.com/guides/responses_api/) | `deepseek-flash` | `reasoning.effort=high`. Use the system role. Replay plaintext reasoning for the associated call. Omit unsupported persistence and include options. |
| [Claude Messages](https://platform.claude.com/docs/en/build-with-claude/extended-thinking) | `claude-haiku-4-5-20251001` | `thinking.type=enabled` with a 4,096-token reasoning budget. Preserve signatures across tool turns. |
| Custom OpenAI or DeepSeek Chat Completions | Same provider defaults | OpenAI uses `reasoning_effort=medium` and `max_completion_tokens`. DeepSeek uses `thinking.type=enabled` and `reasoning_content`. |

The [Responses adapter](../tools/packages/mac50g-agent/src/providers/responses.ts)
uses the Vercel OpenAI SDK for both Responses providers. Keep accepted exchanges in
the local tool loop. Never use a remote conversation ID to restore discarded or
rolled-back work. Pair each tool result, including manual and LCD images, with its
`call_id` in `function_call_output`. The Chat Completions adapter still follows text
results with labelled images. Discard private replay when crossing protocol boundaries
and before writing debug events. A new user turn continues to use bounded visible
history and the host's own checkpoints.

Require a successful terminal event and matching, completed function items. DeepSeek
can return parallel calls even when the caller requests serial execution. The local
loop checks for exactly one call before dispatch and retains all review and approval
rules. The [OpenAI](../tools/packages/mac50g-agent/test/openai-responses.test.ts) and
[DeepSeek](../tools/packages/mac50g-agent/test/deepseek-responses.test.ts) tests
exercise serialized requests and simulated streams. They do not establish live
model access or device performance.

The per-response limit is 16,384 output tokens, including reasoning and tool
arguments. If the provider omits reasoning usage, leave the separate reasoning and
answer counts unknown. The [Flash evaluation](../tools/evals/README.md#flash-budget-and-offline-reports)
pins Chat Completions and the compatibility name `deepseek-v4-flash` to reproduce
the existing budget checks. Reserve the maximum
cost before each request and stop when funds are insufficient. Unsent requests do
not count as model calls.

<a id="输入协议"></a>

## Input protocol

`execute_sequence` accepts a single nonempty, ordered `steps` array. Under option 3,
each element is an object with **exactly one field**. Check the format, encoding,
and permissions for the whole sequence before sending the first key. The host owns
lock tokens, retries, delays, permissions, and device preflight checks.

The [input definition](../tools/packages/mac50g-agent/src/sequence/input.ts) supplies
both types and model-facing tool descriptions. Replay and preflight retain the
prototype's limit of 1–24 steps. JSON Schema defines the fields, types, key names,
and step limits. The initial proposal shows the whole-task step limit. On resume or
a supplemental proposal, both the tool description and `steps.maxItems` subtract
the steps already verified. Proposals that sent no keys consume no steps. When the
budget runs out, withdraw the operation tool. The model can still answer from actual
readback.

Local Zod validation also checks the syntax of each object and enforces equal row
widths in matrices. A command must first pass a single-token check. The
[sequence preflight](../tools/packages/mac50g-agent/src/sequence/preflight.ts) then
checks calculator support, encoding, and authorization.

| Field | Value | Meaning |
| --- | --- | --- |
| `push` | String | Enter and submit a single HP object. Preserve its native text, sign, and decimal point without a host floating-point conversion. |
| `cmd` | String | Execute one command or operator with operands already placed by the model. The current calculator, mode, and input path must recognize the command. |
| `keys` | Nonempty array of key names | Press and release the supplied keys in order without appending `ENTER`. Foreground preflight must recognize the complete input as a permitted object or command. |

`push` supports integers, decimals, numeric lists such as `{1 2}`, vectors such as
`[1 2]`, matrices such as `[[1 2][3 4]]`, complex numbers such as `(3,4)`, and
single-quoted algebraic expressions and variable names such as `'X'`. Reject bare
numbers, mixed arrays, multiple fields, unknown key names, and bundled programs.
If an object cannot be encoded reliably, report the location and reason before
sending a key. Apply the same authorization and side-effect limits to `keys` and
the equivalent `cmd`.

### Preflight checks and limits

1. The model supplies only `steps`. The controller provides the trusted state and
   [remaining permissions for this turn](../tools/packages/mac50g-agent/src/sequence/permissions.ts).
   The [input list](../tools/packages/mac50g-agent/src/sequence/source.ts) collects each
   object in proposal order, including constants, converted values, and repeated
   entries. The model decides whether arguments fit the request. The host neither
   searches the request for numbers nor grants permission based on word counts.
   Send no keys before approval. After approval, check each value, its order, and
   its count. On resume, execute only the unfinished suffix. A change of intent or
   conversation invalidates previous authorization. Preflight itself consumes no
   lasting allowance.
2. Currently, the only supported environment is the main RPN stack on HP 50g ROM
   2.15 in exact decimal mode. Verify an empty command line, the standard key map,
   and the absence of held keys, active modifiers, and dialogs. The
   [object syntax](../tools/packages/mac50g-agent/src/sequence/object.ts) preserves
   input precision. Real values and each component of a complex number allow up to
   12 significant digits and normalized exponents from −499 to 499. Enter exact
   integers digit by digit. Variable names allow one English letter with an optional
   numeric suffix, excluding the constants `e` and `i`. Reject unrecognized functions
   and keys.
3. The [command table](../tools/packages/mac50g-agent/src/sequence/command.ts) defines
   input paths and stack effects. The [compiler](../tools/packages/mac50g-agent/src/sequence/compile.ts)
   recognizes consecutive raw keys across step boundaries. It accepts complete key
   sequences only for verified commands or permitted objects. A draft's
   [raw numeric keys](../tools/packages/mac50g-agent/src/sequence/raw-object.ts) must
   decode to a single object and re-encode to the same keys in order. Use `push` for
   algebraic expressions and names. Each step allows at most 256 keys. The compiler
   makes no assumptions about menus, editors, or unknown soft keys.
   [Type and shape checks](../tools/packages/mac50g-agent/src/sequence/effects.ts)
   reject known type errors, dimension conflicts, uncertain variable writes, and
   CAS settings that cannot be verified.
4. Preflight tracks object identity through each step. Copying and swapping never
   grant new input permissions. Check read and write access to existing values,
   random generation counts, print targets and order, key counts, and capacity at
   intermediate steps. Limit the expanded provenance of a single object to 1,024
   nodes to bound growth from repeated copying. Successful preflight yields only
   keys to send and a stack order to verify. The executor rechecks state under
   lock and confirms objects and side effects from actual readback.
5. Each step must be independently verifiable. A single `keys` step cannot
   enter an object and then consume it or combine several operations. Raw input may
   pause between steps after a single shift, after ALPHA, or within a single line
   of numeric or command input that can be verified character by character. Submit
   lists, matrices, and similar objects with a single `push` or a complete key
   sequence. Before sending the first key, reject any sequence that crosses a step
   boundary inside an editor, PRG, or an entry too long to display in full.

This example generates a 5×5 random integer matrix, computes its determinant,
prints the determinant exactly once, and discards the original matrix.

```json
{
  "steps": [
    {"push": "{5 5}"},
    {"cmd": "RANM"},
    {"cmd": "DET"},
    {"cmd": "PR1"}
  ]
}
```

<a id="输出协议"></a>

## Output protocol

**Option A returns one tool result with the full stack after each completed
foreground step.**
The model can see objects that later operations consumed without querying a trace.
The result also includes the final display text, all six soft keys, the LCD image,
and the paper tape added during the call.

The [result schema](../tools/packages/mac50g-agent/src/sequence/result.ts) checks
step correspondence, the confirmed prefix, readback at every level, and the final
stack together. The [delivery adapter](../tools/packages/mac50g-agent/src/sequence/delivery.ts)
receives the result, LCD attachment, and an optional local diagnostic key.
The first part of the model message is the JSON result
shown below. When a matching LCD frame exists, the second part is an `image/png`
image. Otherwise the local `lcd` is `null` and the message omits the image. Web
tool events use the same `result` without images. Incomplete operations also pass
an `error` string so the existing interface can preserve the failure state. The
development build registers the tool on its default path.

For a host-generated failure, the adapter selects the message in the request
language. Omitting the language preserves the Chinese fallback. Web events and
debugger traces also carry an optional `errorText` pair for switching languages
while the view is open. For host-generated stop and verification reasons the
trace also records both display strings in `reasonText`. Model answers and questions
retain their original wording. Both pairs and the key stay outside the model JSON.
The original code, step, input receipt, and any recorded device data remain
unchanged. Recordings without a diagnostic key retain their original message.

This example comes from a real Q14 trace. The list in the first step was decoded
from the raw stack object. Never substitute the text sent as input.

```json
{
  "status": "completed",
  "executed": 4,
  "total": 4,
  "steps": [
    {
      "step": 1, "op": {"push": "{5 5}"},
      "stack": {"depth": 2, "levels": [
        {"level": 1, "type": "list", "value": "{5 5}"},
        {"level": 2, "type": "integer", "value": "73"}
      ]}
    },
    {
      "step": 2, "op": {"cmd": "RANM"},
      "stack": {"depth": 2, "levels": [
        {"level": 1, "type": "matrix", "value": "[[-5 -2 2 0 1] [3 -5 -7 -9 2] [5 0 -4 9 4] [-9 -5 8 -8 0] [0 2 7 -8 -8]]"},
        {"level": 2, "type": "integer", "value": "73"}
      ]}
    },
    {
      "step": 3, "op": {"cmd": "DET"},
      "stack": {"depth": 2, "levels": [
        {"level": 1, "type": "integer", "value": "6421"},
        {"level": 2, "type": "integer", "value": "73"}
      ]}
    },
    {
      "step": 4, "op": {"cmd": "PR1"},
      "stack": {"depth": 2, "levels": [
        {"level": 1, "type": "integer", "value": "6421"},
        {"level": 2, "type": "integer", "value": "73"}
      ]}
    }
  ],
  "stack": {"depth": 2, "levels": [
    {"level": 1, "type": "integer", "value": "6421"},
    {"level": 2, "type": "integer", "value": "73"}
  ]},
  "display": {
    "text": "RAD XYZ DEC R= 'X'\n{HOME}\n7:\n6:\n5:\n4:\n3:\n2: 73\n1: 6421",
    "softkeys": ["EDIT", "VIEW", "RCL", "STO►", "PURGE", "CLEAR"]
  },
  "printer": {"available": true, "text": "6421", "bytes": 6}
}
```

### Progress and failures

| `status` | Meaning | Next action |
| --- | --- | --- |
| `completed` | All operations in this sequence are confirmed. | Check results, object retention, order, and side effects against the user's request. |
| `rejected` | Preflight rejected the entire sequence. No task keys were sent. | Report the location and reason. Allow revision or clarification. Never run a prefix. |
| `interrupted` | Execution started and hit a known calculator error, prompt, cancellation, or other identified interruption. | Preserve state and decide whether to continue based on the reason. |
| `unknown` | Keys may have been sent. Acceptance, results, or side effects remain uncertain. | Stop writing and verify through read-only checks. Never replay automatically. |

`total` counts submitted steps. `executed` counts only the consecutive prefix confirmed
complete. `steps` lists actual attempts in order, including a failed step if its keys
were sent. Never invent state for an unexecuted suffix. Both `step` and `error.step`
start at 1.

On failure, return `error` with `code`, `message`, the step when known, and `inputSent`
for that step. Use `null` for an unknown send state. Reserve `false` for confirmed
absence of input. Device fields that preflight has yet to read also use `null`.
Set `error.step` to `null` for a rejection that cannot be tied to a single step.
Cancellation between steps points to the next unstarted step with `inputSent` set to
`false` and no fabricated attempt. If a receipt is lost, record the attempted operation
and use `null` for the missing stack. Never copy an earlier frame into the failed step.

Record an approved power-on key separately in the key history. It does not count as
a model step. If the host attempts to turn on the calculator and rejects the sequence
before the first task step, `error.wake` reports `sent` or `unknown` separately.
In that case `inputSent: false` applies only to the task step. Stop the turn without
asking the model to revise and resubmit.

In the historical Q12 replay, after the first three steps level 1 held the determinant
`0` and level 2 still held the matrix. Step 4 ran `RANK` directly, and the ROM reported
an argument type error. The result had `status` set to `interrupted`, `executed` of 3,
`total` of 4, `error.step` of 4, and `inputSent` set to `true`. After readback the
model needed to submit only `SWAP` and `RANK`. The recovery went through preflight
again without reentering the matrix. Batch 05 now catches this type conflict in
advance. Submitting the same faulty sequence initially returns `rejected` and
`executed: 0`, still pointing to step 4.

### Readback requirements

- The top of the stack is level 1. Each step's `levels` must cover 1 through
  `depth`, and the top-level `stack` describes the final state. An empty stack
  has depth 0. Use `null` if the stack could not be read. If a complete object
  was captured but its type is unknown, preserve the level and return
  `type: "unknown"` and `value: null`. Never fill in a readback from an input
  literal. Distinguish an undecodable object, an unreadable level, and an empty
  stack.
- Read every level from the same stable state. Never substitute a dialog's temporary
  stack for the user's stack, silently limit the depth, or omit intermediate steps.
  Reject in advance when capacity or permission is known to be insufficient. If
  complete readback fails during execution, retain the evidence collected, identify
  the gap, and stop the remaining steps. Return `unknown` if the outcome remains
  uncertain.
- Preserve actual text in `display.text`. Keep exactly six `softkeys` slots, using
  an empty string for each blank key. Deliver the LCD frame separately and keep
  image encoding out of JSON. Report unreadable displays explicitly. Never infer
  screen contents from key logs, pixel counts, or hashes.
- `printer` includes only the tape added by this call. When the tape is readable
  and unchanged, `text` is empty and `bytes` is 0. If the tape is unreadable or
  the baseline is stale, `available` is `false` and both `text` and `bytes` are
  `null`. The sequence cannot be reported complete in that case. Check the actual
  bytes and verify the object, number of copies, order, and stack changes for each
  print. Earlier tape is never evidence of a new print. Graphics require evidence
  beyond text.

<a id="核对原题和答复"></a>

### Checking the original request and the answer

The [provider](../tools/packages/mac50g-agent/src/providers/sdk.ts) returns
a final response only after a normal stop. The [loop](../tools/packages/mac50g-agent/src/sequence/loop.ts)
forwards the answer unchanged. `answerDelivered` records that outcome independently
of the device status. A plain response with no observation is `answered`.
A passive inspection is `readback`. A partial or unknown outcome cannot become a
verified operation through wording. A local stop or clarification carries its own status.

The [device checks](../tools/packages/mac50g-agent/src/task-verification.ts)
derive measured values, print counts and action order from the confirmed
execution. The model sees the cumulative summary including the step where
each action took effect. It compares these facts with the original request,
reports limitations and decides when to answer. A `verified` device status
does not certify the interpretation, coverage or accuracy of the answer.
Older traces retain their historical `completion` and `checks` fields.

After a completed foreground proposal, the ordinary review path can offer
one additional `execute_sequence` directly if the step and call budgets allow.
The model can answer immediately instead. Preset trials, read-only tasks
and resumed work cannot add a supplemental proposal.

[Supplemental preflight](../tools/packages/mac50g-agent/src/sequence/review.ts)
derives cumulative effects from the original device state. It retains permissions
for the existing stack, accounts for keys already used, and enforces the 24-step
limit for the whole task. Reject resubmission of the original sequence, printing an
already printed object from the same source, and repeated random generation with
the same arguments. The proposal states how many steps have finished, lists only
new operations and side effects, and shows the resulting levels for the entire
task. Send additional keys only after separate approval and a fresh state check.
Recheck the task against both sets of receipts together. If the proposal is rejected
without sending keys, report the rejection and preserve the earlier receipts. If transmission is
uncertain, stop and follow the recovery procedure to obtain the missing evidence.

## Authorization and recovery

These rules govern the user's calculator. The [sandbox](#dual-instance-sandbox)
has its own state and permissions. Its observations cannot satisfy a foreground
evidence reference or extend a foreground checkpoint.

<a id="对话执行模式"></a>

### Execution mode for the current conversation

Select the mode next to the [input field](../tools/ai-assistant/web/src/App.vue)
in the app or standalone web UI. The selection lives only on the current conversation
page. It stays out of preferences, chat history, and checkpoints. Sending a request
fixes the mode for that turn. Users can stop a running task. Reloading or opening a
new page restores **Ask each time**.

| Mode | Sequences that pass preflight | Separate clear-stack request |
| --- | --- | --- |
| Ask each time (default) | Show the full proposal for rejection or one-time approval. Show supplemental operations again for a separate decision. | Check state and request separate confirmation. |
| Auto-run | The page approves each ordinary or supplemental proposal automatically, including one power-on if needed, random generation, and printing. | Manual confirmation is still required. |
| Sandbox only (app) | Restrict the turn to the private calculator. After it finishes the user can start a separate local handoff. | The foreground shortcut is disabled. Only the private stack is accessible to the model. |

The last option appears when the native host supplies a private endpoint. It
requires an image-capable model. Ask each time and Auto-run can also start a
private exploration before foreground access, including after manual queries. Resumes, foreground
references and pending foreground clarifications retain their existing path.
Choosing a private calculator fixes the target for the rest of the turn.
In A2, manual lookup alone leaves this choice available until device selection.

The [web service](../tools/packages/mac50g-agent/src/web.ts) issues a single-use ID
for each proposal. The [page](../tools/ai-assistant/web/src/stream.ts) first checks
event structure and rejects duplicate IDs. In Auto-run it replies immediately only
to `kind: sequence`, sending the ID, approval, and source `automatic`. The server
determines the type from the pending proposal. It rejects automatic stack clearing,
expired IDs, and replies carrying execution arguments. A disconnect or failed
confirmation triggers no automatic retry.

After the user clicks Stop, the page immediately stops answering new proposals but
continues receiving the host's cancellation acknowledgment. Keystrokes and prints
that already took effect cannot be rolled back. The `/api/run` endpoint, model arguments,
and previous messages cannot enable Auto-run. A mode change applies only to subsequent
proposals. Explicit `/resume` still checks completed work under the original task's
permissions and continues only with the approved remaining steps.

Auto-run removes the chance to review the model's interpretation before execution.
A proposal can meet device constraints even if the model misunderstands “不要开机”
(“do not turn it on”) or the number of copies requested. Switch to **Ask each time**
before sending to inspect individual steps. The model still asks for missing
required arguments.

### Device operation constraints

1. **Establish scope.** The host keeps the user's words, constraints, trusted objects,
   and evidence by conversation, task revision, and device session. The model proposes
   new input values. Existing stack objects require separate checks of identity and
   access rights. Reference material, history, and the model cannot grant permission
   to write. Clarifying, pausing, or failing whole-sequence preflight must send no keys.
   The model must respect read-only requests. A passive read confers no write access.
   Review each new operation separately.
2. **Recheck before execution.** Check the scope, count, and order of every write.
   Protect existing stack objects and settings from unauthorized changes. Clearing the
   stack requires a separate local confirmation. Variable deletion and memory reset
   remain disabled. Stop if the effect of a key is unclear. Acquire the device lock
   and recheck state before writing. Serialize operations on the same device. Keep
   lock tokens on the host.
3. **Collect evidence at every step.** For each key submission check acceptance,
   cancellation, and stable readback. Save object identities before and after the
   operation and record tape changes. If a command ends up on the stack as a name,
   the previous stack is damaged, a dialog awaits confirmation, or any other anomaly
   occurs, stop the remaining steps immediately. The host ties trusted facts to the
   task's goals. The model's own assertion cannot establish success.
4. **Complete only the missing work.** On cancellation, timeout, or exit, stop sending
   keys, release keys held by this run, and release the input lock. Keep the lock free
   during model inference. Before continuing, recheck the session, device state,
   remaining authorization, and counts already consumed. Referencing an old object
   grants none of its earlier permissions. A change of task, manual input, or a ROM
   switch may invalidate a proposal. Never continue a stale proposal or automatically
   repeat random generation or printing when the outcome is unknown. The prototype
   allowed one recovery attempt. Verify product limits alongside time, context, and
   cost budgets during implementation.

## Dual-instance sandbox

**Design decision, 2026-12-26.** Give the single agent a background calculator
running the same HP 50g ROM 2.15 as the foreground calculator. Let the model
consult the manuals, try physical keys, write and debug UserRPL, and inspect the
actual results. The user can keep using the foreground calculator throughout
exploration. Routine, reviewable calculations can still follow the existing
[foreground path](#request-lifecycle) directly.

The current [compiler](../tools/packages/mac50g-agent/src/sequence/compile.ts)
matches even raw keys to known commands or permitted objects. The
[reader](../tools/packages/mac50g-agent/src/sequence/readback.ts) requires a main
stack or verified entry. An unfamiliar gesture can therefore fail before input,
and a successful menu transition can stop execution. In the sandbox, the ROM
interprets the input and the model decides what to try next from the observed
screen. Adding a new mathematical operation should require no command registration.

### Process and device ownership

The native app owns the helper and its state. The app creates an anonymous
[duplex link](../tools/ai-assistant/native/AgentSandboxLink.swift) when launching
the Node sidecar. The [private MCP client](../tools/packages/mac50g-agent/src/sandbox/client.ts)
uses that inherited descriptor. The [native adapter](../Sources/Mac50g/SandboxAgent.swift)
accepts a narrow set of requests and routes them to a second private connection
owned by the helper. Neither socket has a public path. A standalone web service
cannot construct a sandbox from a web request.

```text
Mac50g app
  ├─ Foreground process     User document, keyboard, LCD, memory and printer
  ├─ Agent service          One model loop, manual retrieval and local controller
  └─ Background helper      Private HP 50g, keyboard, LCD, memory and virtual printer

Model → local controller → private MCP → app adapter → background helper
  ↑                                                              │
  └─────────────────── sandbox observations ──────────────────────┘

User requests foreground work → fresh review and state checks → execute_sequence
```

The [legacy core](../Sources/Emu48LegacyCore/LegacyMemoryBus.c) stores the model,
ROM and ports in process globals. Each process owns its CPU, timers, RAM,
writable flash, ports, input queue, display and paper tape.

**Implemented in S1.** [CalculatorSandbox](../Sources/Mac50g/CalculatorSandbox.swift)
launches the app executable in [helper mode](../Sources/Mac50g/SandboxHelper.swift)
before AppKit startup. The app passes the original, verified ROM bytes through an
[unnamed Unix socket pair](../Sources/Mac50g/SandboxChannel.swift). There is no
socket path to discover or replace. The helper inherits an empty environment and
uses the same [headless session](../Sources/Mac50g/EmulatorSession.swift) as the
[evaluation host](../Tests/Mac50gAppTests/AgentEvaluationHostTests.swift), with
private memory, a blank virtual roll, no audio and no persistence.

The native host allows one outstanding operation until the reply passes identity
checks. It can interrupt the active gesture by sequence number. The worker
confirms key release separately from screen readiness. Two seconds after startup
or the last gesture, the helper parks the worker once the CPU is idle and input
is clear. Observations leave it paused. The next gesture resumes it. A new
conversation starts with a new process. Stop, replacement, disconnection and
quit retire the old route. A stalled socket times out after five seconds. The
[debug CLI](emulator/DEBUG_CLI.md#check-both-hp-50g-displays) can capture both
displays without enabling any agent tools.

**Agent integration**

- **Route locally.** Give each helper launch a private socket and verify the device
  role, instance ID and ROM session before use. Bind each operation to the active
  conversation and task revision. The host supplies the connection and authority.
  The model and web client cannot supply a path, lock token or device override.
  A missing endpoint, identity mismatch or lost connection stops exploration.
  Never fall back to the default foreground socket.
- **Separate write access.** During exploration expose only sandbox actions.
  The host must withhold foreground write tools even with Auto-run enabled.
  Only a user request to apply the work can start a fresh foreground review.
  Neither a model response nor text from a manual or the ROM can switch targets.
- **Limit access.** Keep user documents, shared cards, host files, external I/O,
  real printing, networking and provider credentials out of reach of sandbox
  programs. Use private copies of any approved machine data. Disable autosave
  to user storage. A read-only request permits no input on either device.
  With device access disabled, contact neither calculator.
- **Manage lifetime.** Start one helper on demand and reuse it within a conversation.
  Serialize its operations and pause emulation when idle. Release held keys before
  waiting for the model. Clear private state before changing owners.
  Cancel queued input on Stop or disconnect. If the helper hangs, terminate it
  and invalidate its session. Remove private resources on shutdown or parent exit.

### Starting state and recovery

| Starting point | When to use it | What the host must establish |
| --- | --- | --- |
| Clean machine (default) | A self-contained problem or a new experiment | Boot the configured ROM with private memory and blank tape. Report the actual mode and initial display. Leave the foreground calculator alone, even if it is off. |
| Authorized foreground copy | The task depends on existing objects, variables or settings | With user authorization, briefly lock the foreground device, verify a stable session with no pending input, capture the machine locally and release the lock. Verify the restored copy against the source observations. Start a separate tape. |
| Same conversation | Continue earlier work or revise a program | Check ownership, ROM, checkpoint and fresh observations. Report a missing or stale state before continuing. A new conversation gets a clean machine. |

**Implemented in S2.** The native host supports the three starting points above.
The [copy diagnostic](emulator/DEBUG_CLI.md#check-a-copy-and-restore-a-checkpoint)
requires an explicit flag in a nonpersisting AppKit debug session. The normal
assistant cannot request a copy or send its contents to a provider.

- **Copy once.** A [local approval](../Sources/Mac50g/SandboxState.swift) binds
  one task and foreground ROM session. The main actor holds the
  [control gate](../Sources/Mac50g/CalculatorControlService.swift) for one
  worker query. A lock, pending input, held key, busy CPU or mounted SD card
  blocks capture. The gate is released before launching the helper. The host
  sends the original ROM and checksummed image over the private socket without
  the user's paper or document path. The helper re-exports the restored image
  for a byte comparison.
  The host checks the paused LCD, status, stack, modifiers and blank roll.
- **Save and restore.** The helper captures the machine, its readback and the
  [private printer](../Sources/Mac50gHost/HP82240PrinterPipeline.swift) together.
  It keeps up to eight checkpoints in memory. Saving requires an idle printer
  transport and a readable roll within the 1 MiB readback limit. Restoring
  creates a fresh ROM session and paper ID, increments the state revision,
  verifies the restored machine and printer bytes and stays paused. The chosen
  checkpoint remains reusable. Later checkpoints on the abandoned branch expire.
  The host records the old and new routes and checkpoint ID for each restore.
- **Continue explicitly.** The same conversation may advance the task revision,
  retaining or narrowing access. The helper validates the live route and any
  required checkpoint, then returns a fresh observation. A stale request cannot
  operate the new session. Restart discards the helper and boots a clean ROM.
  Changing owners revokes pending copy approvals and outstanding replies.

**Disclosure boundary**

S5 starts clean or continues the same private conversation. The local copy API
is absent from the model tools, private MCP methods and web request schema.
The web service assigns its own owner ID. A conversation change closes the old
helper before opening a new one. The model sees short checkpoint aliases within
the conversation. Only the host holds the actual handles.

Use the [machine snapshot facilities](../Sources/Mac50g/EmulatorSession.swift)
only at stable boundaries with all keys released. Keep snapshots local and out
of prompts, traces and diagnostic exports. Permission to copy state locally
does not authorize sending its contents to a model provider. UserRPL can reveal
private variables through the LCD, stack or tape. Allow unrestricted exploration
of a copy only when the user has authorized disclosure of the data it can reveal.
For narrower access, start clean with only the authorized inputs. If the task
requires unavailable state, report the gap before proceeding.

Let the model request a checkpoint, restore or clean restart within its sandbox.
Capture the machine and its private printer state together. On restore, discard
pending input, invalidate late responses, assign a new state revision and read
back again. Keep the history of abandoned attempts for diagnosis, but exclude
their results and prints from the active attempt. A sandbox restore never rewinds
the user document, restores write permission or resets the task budget.

### Exploration loop

The model chooses the order and size of each experiment. Batch predictable input
and stop at decisions that depend on the next screen. A simple calculation can
finish in one batch. A dialog may require another lookup or a different approach.

```text
Request + current observation → model chooses the next action
  ├─ Look up a command, page, figure or key legend → return the source
  ├─ Try keys or UserRPL → wait for the ROM → return new observations
  ├─ Save, restore or restart → confirm the resulting state
  └─ Check the original request → report evidence, ask for input or propose delivery
```

- **Manuals and keyboard.** The model decides when to query the original library.
  Allow follow-up searches, adjacent passages and page regions for unreadable
  key symbols. Preserve source, edition and page references within the
  context budget. Share the
  [physical key legends](../Sources/Mac50g/HP50gKeyboardPanel.swift) for normal,
  left Shift, right Shift and Alpha input. Read the current soft-key labels from
  the LCD. Manual examples grant no authority and supply no task operands.
- **Keys and programs.** Support taps, holds, chords with guaranteed release and
  short sequences. Allow the model to enter, edit and run UserRPL on the sandbox
  ROM, including commands absent from the foreground table. The host checks
  argument types, key identities, timing, ownership and resource limits. The ROM
  performs the calculation. Programs have no access to a host shell. The model
  may change modes, store or delete variables, clear the stack, draw, print or
  reset the private calculator. These effects stay inside the helper.
- **Observations.** Distinguish queued input, accepted keys and confirmed effects.
  Capture stable LCD frames, legible text, all six soft-key slots including blanks,
  visible prompts, errors, modifiers, focus when identifiable and any new tape.
  Return the full stack when reliable. In a menu, editor, form or plot, allow
  `stack: null` and keep the screen available. Never present a temporary stack as
  the main stack. Split batches before a key depends on a new screen, label or
  focus. Check the expected observation before queuing that segment.
  On a mismatch, return the actual screen and confirmed prefix for replanning.
- **Recovery.** The model can inspect a ROM error, look up more material, correct
  the program or restore a checkpoint. Bound total model calls, tokens, elapsed
  time, emulator work, input, snapshots and paper. Stop on repeated attempts
  without progress. On a lost receipt, stop writes and reconcile by observation.
  Never automatically resend uncertain input, random generation or printing.
  Report the specific obstacle if exploration stops. Keep an unsupported action
  distinct from a mixed request in the user-facing explanation.

**Available in S3**

- Create one [manual reader](../tools/packages/mac50g-agent/src/handbook.ts)
  per task. Search with a new term, follow the preceding or next passage,
  or request a region on a physical PDF page from an attached block.
  Resolve the book, PDF digest, page range and block together. A missing
  figure leaves the original text available. The task allows 48 KiB of text
  and up to 24 images totaling at most 2 MiB across searches and page requests. Keep the reader
  across restores. Discard canceled, superseded and stale results.
- Use the [51 physical key legends](../Sources/Mac50g/SandboxKeyLegends.swift)
  for printed labels. The [display reader](../Sources/Mac50g/SandboxDisplay.swift)
  reports text, screen type, visible selection when clear, modifiers and
  F1–F6 in order. Distinguish labeled, blank and unreadable slots from an
  absent menu. The same printed key can have different actions on each page.
  Check ambiguous search results against neighboring labels and the original
  passage. Ranking alone cannot resolve homonyms.
- A [sandbox observation](../Sources/Mac50g/SandboxScreen.swift) requires two
  consecutive matching idle samples with no pending input. Recheck the route
  and sequence after recognition. Preserve the LCD image for graphs, partial
  text and two-dimensional math. Only a verified RPN main display with all
  objects captured supplies the stack. Other views have no stack, even
  when old levels are visible behind a dialog. A [submitted ALG scalar](../Sources/Mac50g/SandboxAlgebraic.swift)
  is a separate LCD measurement. Require a pending ALG entry immediately
  before an unmodified ENTER tap, the completed ALG screen, a fully matched
  right-aligned numeric row and consistent display text. Reject an old
  answer, partial glyphs, overbars and ambiguous layouts. A read or save
  may retain this value on an identical screen in the same attempt. The
  displayed precision is all that can be claimed. No decoded RPN object or
  foreground application follows from this value. Compare the pixels of each
  soft key. Count new paper only within one state revision on the same
  roll with an unchanged prefix.

The [debug CLI](emulator/DEBUG_CLI.md#check-both-hp-50g-displays) can save
the visible observation and keyboard separately from the pixel dump.
This internal interface leaves the foreground result schema unchanged.
The S5 adapter exposes the same observations from a clean conversation sandbox.

**Available in S4**

- A [gesture](../Sources/Mac50g/SandboxGesture.swift) can be a 60 ms tap,
  a hold or a chord of two or three distinct keys. A hold lasts 50–1,500 ms
  from the final key-down. Chords release in reverse order. Check actual matrix
  transitions and verify that the queue, keyboard rows and ON key are clear.
  On cancellation, drain pending releases and verify the interrupted prefix.
  A missing receipt retires the connection. Never replay uncertain input.
- The host validates a [batch](../Sources/Mac50g/SandboxBatch.swift) before
  its first key. Allow up to eight segments, 64 physical presses and 12 seconds
  of scheduled input within a 30-second batch deadline. Dispatch one gesture
  at a time and read a stable screen after each. A segment may require a
  display kind, modifiers, focus, program location or the first key's live
  label. The helper checks the condition again before pressing the key.
  Stop on a mismatch, ROM error or unexpected prompt. Return the confirmed
  prefix, actual matrix transitions and latest reliable screen when available.
- [UserRPL entry](../Sources/Mac50g/SandboxUserRPL.swift) uses the RPN keyboard
  and the ROM's program editor. Spell names with the Alpha legends. The text
  helper accepts uppercase letters, digits, spaces, line breaks, the decimal
  point and arithmetic operators. Use physical key segments for other input,
  including paired quotes. Check the PRG editor before inserting or finishing
  text and a compiled program at level one before editing or evaluating it.
  The ROM resolves commands and executes the program. Foreground command
  checks and authorization remain in force.
- The [worker limits](../Sources/Mac50g/SandboxBudget.swift) apply even when
  the host stops reading. Boot and each gesture allow up to 4 million
  instructions, 8 seconds and 8,192 bytes of printer input. Task limits
  are 1,024 requested key presses, 64 million instructions and 65,536 printer
  bytes. Restore and restart retain the task's usage. A normal ROM error
  allows inspection and correction. An interrupted or exhausted worker
  rejects more input and saves until recovery. Its frozen display cannot
  establish a result.

**Available in S5**

A1 updates the original S5 protocol. The program editor's `finish` operation
still submits a draft to the ROM. It does not end the agent turn.

- The existing [sequence loop](../tools/packages/mac50g-agent/src/sequence/loop.ts)
  selects tools for one model at a time. The [sandbox controller](../tools/packages/mac50g-agent/src/sandbox/controller.ts)
  starts with `start_sandbox` and returns a fresh screen and physical legends.
  The model can use `search_manual`, `read_history`, `read_sandbox`, `sandbox_keys`,
  `sandbox_program` and `sandbox_checkpoint`. It can also ask a question, pause
  or answer directly. At most one tool runs per response. No member of a parallel
  group runs. A fully received invalid proposal can get two consecutive
  corrections and at most six in the same sandbox task. This covers missing
  or parallel calls, malformed arguments, unavailable tools and invalid call
  IDs. Report the current tools, charge the model usage and discard rejected
  history. A valid call resets the consecutive count. Abort, truncation, transport
  failure, stale ownership and unknown device effects cannot enter this
  retry path. [Protocol feedback](../tools/packages/mac50g-agent/src/proposal-feedback.ts)
  reports the rejected count and offered names without replaying arguments.
  Outside private exploration only a group consisting entirely of available
  manual queries and private starts may retry. A mixed foreground control
  and write still stops without dispatch.
- Validate [inputs](../tools/packages/mac50g-agent/src/sandbox/input.ts)
  on both sides of the socket. Each key segment can assert a precondition
  on the **current** display. Check [receipts](../tools/packages/mac50g-agent/src/sandbox/receipt.ts)
  against the owner, ROM lineage, sequence, submitted gestures and observed
  matrix transitions. Decode stack objects locally. A lost reply cannot reuse
  a previous result or trigger automatic retransmission. An unacknowledged
  transition requires a clean session before more work.
- The [context window](../tools/packages/mac50g-agent/src/sandbox/prompt.ts)
  retains at most six complete proposal and result pairs and the latest LCD.
  The [summary](../tools/packages/mac50g-agent/src/sandbox/memory.ts) preserves
  manual pages, brief excerpts, up to twelve earlier active observations and
  eight recent faults. `read_history` returns up to six indexed entries at
  a time. It reads no device, submits no keys and cannot issue a receipt.
  Preserve the original request outside this window. Retain earlier operands,
  outcomes, a bounded stack preview and new print bytes. Mark abandoned
  attempts as historical and omit handles and checkpoint aliases. Restore and
  restart drop abandoned provider exchanges. A successful
  recovery links the preceding ROM diagnostics to the **new** receipt. Another
  recovery revokes that reference. An abandoned stack or print never counts.
  Keep up to six previous-turn highlights for the same private calculator
  only after a new native start confirms instance, session and revision.
  A foreground turn cannot use this history. Foreground compaction retains
  the current linked request, sequence receipts, the last passive read and
  manual references, without importing a prior task's checkpoint for a search.
- Stop after at most 64 model calls, or before another action when total
  reported input and output exceed 500,000 tokens. Missing usage cannot
  disable the time or call limit. The default deadline is three minutes for
  ordinary turns and ten minutes for Sandbox only. A sandbox-capable request
  cannot exceed ten minutes. Repeated identical observations, cycles, repeated
  identical searches and persistent invalid proposals stop the loop. A new
  validated task renews emulator quotas. Restoring, restarting and retrying
  inside the same task retain them.
- The [current attempt](../tools/packages/mac50g-agent/src/sandbox/session.ts)
  binds the latest stable observation to confirmed input. An unchanged read
  or save can preserve it. Recovery invalidates the discarded branch.
  Keep the latest receipt, display, stack or ALG scalar, recovery counts
  and new paper bytes even when the answer omits them.

**UserRPL execution evidence**

The [native reader](../Sources/Mac50g/SandboxUserRPL.swift) checks the
compiled DOCOL object and its visible body before an unmodified EVAL tap.
It records the gesture position and number of objects below the program.
Only an EVAL that ends the confirmed batch can be linked to its final
screen. An empty EVAL has no compiled operand. A retained object beneath a
program remains visible in the depth measurement.

The model can revise the program after a fault without declaring the task
type or recovery method. The debugger retains actual observations in order.
For foreground application, require a matching witnessed program, depth and
confirmed evaluation before considering its supported operations.

### Results and handoff

The [current session](../tools/packages/mac50g-agent/src/sandbox/session.ts)
checks live ownership, confirmed activity and eligibility for each action.
Receipt scope includes device role, instance, ROM session, conversation,
task and state revision. Keep foreground and private receipts separate.
The model checks the request against those observations. For a plot, inspect
the entered expression, window and rendered curve. Opening the graph screen
alone proves only navigation. State any gaps.

**Implemented in S6 and updated in A1.** After a natural answer with an
eligible private result, the [web host](../tools/packages/mac50g-agent/src/web.ts)
can attach a single-use ticket to the live response. It belongs to the current
conversation and sandbox revision, expires after ten minutes and is superseded
by the next request. The user starts a separate local run. The server consumes
the ticket before any device call. The model cannot request a handoff, supply
the steps or approve them. Traces record the decision and outcome without the
ticket.

| User outcome | Delivery rule |
| --- | --- |
| Show the sandbox result | Label measured values, LCD images and virtual tape as sandbox output. State which actions, if any, reached the foreground. A requested foreground change remains incomplete until verified there. |
| Apply to the foreground | Submit a fresh, reviewable proposal for the intended effects. Use the existing foreground authorization, lock, state checks and readback. Only foreground receipts can confirm actual execution or printing there. |
| Open as a separate document | On the user's request, freeze the sandbox, revoke agent input and hand the user an independent local calculator document. Preserve the original document. |

**Apply once**

- The [candidate builder](../tools/packages/mac50g-agent/src/sandbox/application.ts)
  uses the surviving attempt and confirmed input. It recognizes complete entries
  and commands through the existing sequence encoder. A simple UserRPL body
  must match the displayed compiled program and be evaluated in the sandbox.
  Only the checked operations go to review. Never replay the key history, enter
  a program on the foreground, or install a sandbox image there.
- Require an exact RPN stack, a standard keyboard, the same angle mode and
  self-contained inputs. Protect pre-existing levels. Exclude unresolved
  gestures, dependencies on old objects, random draws and unverified effects.
  Check each supported virtual print against the observed object and printer
  bytes. Keep unsupported experiments private or offer a separate document.
  Local foreground copies remain outside the model path.
- [Apply](../tools/packages/mac50g-agent/src/sandbox/apply.ts) checks the native
  source before review and again after explicit approval. Normal foreground
  preflight, lock, session, input revision, stack and paper checks still apply.
  Release the lock during review. Reject changed state even when the display
  looks identical. Auto-run cannot approve a handoff. Stack clearing retains
  its own confirmation.
- Compare newly read foreground levels and confirmed print count with the
  private result. A mismatch, partial run or missing receipt cannot establish
  success. Never retry or resume the handoff automatically. The user must
  inspect any partial changes before another attempt.

**Save and open**

The native [document coordinator](../Sources/Mac50g/CalculatorDocumentCoordinator.swift)
asks for a new path before taking the idle sandbox. Reserve control of the old
calculator through saving and activation. Reject competing input. Freeze the
private machine, retire agent access and write a new
[calculator document](../Sources/Mac50gHost/CalculatorDocument.swift) with its
own ID, ROM and machine state. Exclude virtual paper and external devices.
Never overwrite an existing destination. Read back the file, protect its path
through the original document's save flow and check its revision again before
switching the same window. Cancellation leaves the original open. A completed
new file survives cancellation of the later switch. On activation the old
connection can finish its receipt and cannot start another run.

The [Agent Debugger](#agent-debugger) provides a read-only AppKit
[preview](../tools/ai-assistant/native/Debug/TraceSandbox.swift) of recorded
screens, highlighted keys, stack, virtual tape, manual citations, UserRPL
source, failures and restores. Opening or closing the preview sends no input.
Redacted exports omit private content and identifiers.

## Sandbox implementation plan

**S1–S6 implemented. S7 measurements complete, acceptance pending.**
Work through the stages in order on
HP 50g ROM 2.15. Keep the foreground assistant usable after every change. Record
evidence and outstanding limits in the [development log](DEVELOPMENT_LOG.md)
before checking off a stage. Keep the [sequence migration](#refactoring-plan)
results and scores separate.

- [x] **S1 — Run both calculators concurrently.** Extract the headless host into
  an app-managed helper. Establish private routing, identity checks, idle pause,
  startup and cleanup before exposing it to a model.

  **Verify** with distinct inputs and prints on both ROMs. Compare key-down and
  key-up events, stacks, LCD dumps and tape independently. Test helper crashes,
  missing sockets and wrong sessions. Require zero sandbox input on the foreground,
  continued manual use and no orphaned helper on app exit. With device access
  disabled, verify zero connections to both endpoints.

  **Evidence.** The [dual-ROM test](../Tests/Mac50gAppTests/SandboxConcurrencyTests.swift)
  printed `73` and `17` on independent rolls. The foreground reached `75` while
  the helper was paused and `76` after its forced exit. The helper resumed at
  `17` and reached `20` before exit. See the
  [lifecycle tests](../Tests/Mac50gAppTests/SandboxLifecycleTests.swift),
  [disabled-device tests](../tools/evals/no-device.test.mjs) and
  [packaged app checks](DEVELOPMENT_LOG.md#2026-12-26--0693--run-two-hp-50g-instances-in-separate-processes).

- [x] **S2 — Isolate state across attempts and conversations.** Implement clean
  startup, authorized copy, continuation and sandbox checkpoints.

  **Verify** a restore after changing a variable, mode, stack and virtual tape.
  Reject stale, mismatched or corrupt snapshots. Test cancellation during copy,
  conversation changes and late replies. Confirm that no key remains held after
  restore and a powered-off foreground stays off during an independent task.

  **Evidence.** In the [dual-ROM test](../Tests/Mac50gAppTests/SandboxConcurrencyTests.swift),
  the copy recalled `A = 19` with `73` on the stack and a blank roll. After a
  private print, the sandbox saved a checkpoint, changed `A` to `42`, switched
  from RAD to DEG and printed again. Restore recovered RAD, `73`, the single
  print and `A = 19`. A second restore left the foreground at `92`. The
  [lifecycle tests](../Tests/Mac50gAppTests/SandboxLifecycleTests.swift) cover
  authorization, cancellation, damaged images, continuation and stale replies.
  See the [native checks](DEVELOPMENT_LOG.md#2026-12-26--0695--copy-the-foreground-and-restore-private-sandbox-checkpoints)
  and [packaged app checks](DEVELOPMENT_LOG.md#2026-12-26--0696--verify-sandbox-copy-and-recovery-in-the-app).

- [x] **S3 — Make manuals and screens available during exploration.** Add
  follow-up retrieval, physical key legends and observations outside the main
  stack. Keep the existing foreground result schema intact.

  **Verify** a second lookup with a page reference, a missing figure, blank
  soft-key slots, changing menu labels, an editor, an error dialog and a graph.
  Compare the reported text and labels with actual LCD dumps. Check that the
  main stack becomes readable again after leaving a form.

  **Evidence.** The [ROM test](../Tests/Mac50gAppTests/SandboxScreenTests.swift)
  recorded 29 screens, including the two Equation Writer menus, a Too Few
  Arguments dialog over level one, PICTURE and a plotted curve. The main
  stack returned to 73. The [offline lookup test](../tools/evals/README.md#sandbox-manual-and-lcd-checks)
  used both local vectors and keywords in separate runs. Both initially
  found the matrix operation for `TRACE`. Searching with adjacent labels
  reached G438 in the User's Guide, PDF 443–444. The test chose the queries
  and keys. See the [manual checks](DEVELOPMENT_LOG.md#2026-12-26--0701--check-manual-lookups-during-live-sandbox-navigation)
  and [packaged app checks](DEVELOPMENT_LOG.md#2026-12-26--0702--verify-s3-observations-in-the-packaged-app).

- [x] **S4 — Exercise keys and UserRPL on the sandbox ROM.** Implement bounded
  gestures, batches, program entry, execution and recovery using deterministic
  inputs before connecting a model.

  **Verify** an exact constant through a chord, a command absent from the
  foreground table, a program that fails and is corrected, and a plot. Change a
  soft-key label between segments and confirm the dependent key was never sent.
  Interrupt a held key, a loop and excessive printing. Check releases, limits,
  recovery and foreground isolation. Run the existing foreground rejection tests.

  **Evidence.** [Left Shift and Space](../Tests/Mac50gAppTests/SandboxGestureTests.swift)
  produced symbolic π and the ROM returned integer 1 for sin(π/2). After NXT
  changed F1 from EDIT to CMDS, the [batch test](../Tests/Mac50gAppTests/SandboxBatchTests.swift)
  recorded only NXT. It also checked the sine curve against the displayed
  window at 98 columns. The [program tests](../Tests/Mac50gAppTests/SandboxUserRPLTests.swift)
  fixed Invalid Syntax in place and recovered from Too Few Arguments by
  restoring and editing the program. The corrected programs returned 7 and 5.
  The sandbox ran `DEPTH PR1` while the foreground encoder rejected `DEPTH`.
  The foreground reached 74 and retained `A = 73` while the copy stored and
  printed 19. The [limit tests](../Tests/Mac50gAppTests/SandboxBudgetTests.swift)
  interrupted EVAL, stopped unbounded computation and printing, and resumed
  from a checkpoint with the costs retained. See the [reproduction steps](emulator/DEBUG_CLI.md#exercise-sandbox-keys-and-userrpl)
  and [regression results](DEVELOPMENT_LOG.md#2026-12-26--0709--verify-s4-sandbox-execution-and-foreground-isolation).

- [x] **S5 — Connect the single agent and debugger.** Let the model choose
  lookups, actions and retries. Add the read-only preview and deliver labeled
  sandbox results with evidence.

  **Evidence, 2026-12-27.** The [live test](../tools/evals/README.md#sandbox-model-exploration)
  gave DeepSeek Flash a faulty UserRPL program and goals without a key sequence.
  In one run the model handled the opening prompt, made 16 manual lookups,
  pressed 44 physical keys and observed two ROM errors over 48 calls.
  It restored once, entered the corrected program, obtained integer 21 and
  printed 21 on the virtual roll. The foreground received zero keys. The model
  overstated the restore count in prose. A second run reached the same result
  in 26 calls but reported the previous error as uncertain. Three earlier
  development runs also stopped partial. These runs used evolving builds.

  [Control tests](../tools/packages/mac50g-agent/test/sandbox-loop.test.ts)
  cover stale claims, missing observations, no progress, cancellation and
  limits. A separately authorized local copy retained a private test value
  that stayed out of requests and trace files. [AppKit replay](../tools/ai-assistant/native-tests/TraceSandboxTests.swift)
  checked read-only tracking, selection, discarded attempts and export.
  The final offline run checked the new diagnostic reference and counts.
  A remote review after replaying recorded choices failed before returning
  an answer. Fresh autonomous success on that revision and repeatability
  remain unmeasured. See the [development log](DEVELOPMENT_LOG.md#2026-12-27--0718--exercise-model-selected-actions-on-an-isolated-rom-and-replay-both-live-traces).

- [x] **S6 — Hand results to the user.** Add fresh foreground proposals and
  independent document transfer. Keep sandbox-only delivery available.

  **Verify** approval, refusal, stale state, unknown effects and a lost print
  receipt. With Auto-run enabled, confirm that exploration alone cannot trigger
  foreground input. Never count a virtual print as a foreground print. Reopen a
  transferred document and verify its state and lack of agent access. Cancel or
  fail a handoff and check that unsaved foreground work survives.

  The [two-ROM regression](../tools/evals/README.md#sandbox-delivery) used the
  web service, helper, foreground worker, control socket and native document
  coordinator with a scripted planner, confirmations and file choices. Refusal
  and a same-value re-entry sent zero assistant keys. Automatic approval and
  repeat requests failed. After a failed trial and restore, the approved
  calculation at 0.1× put 21 above 73 and printed 21 once. The independent
  document opened and reopened with 42. The original reopened with 21 above 73.
  Simulated failures covered unknown effects, stale ownership, lost print
  receipts and save or activation failures. This run does not measure live
  planning or interactions with the native save panel.

- [ ] **S7 — Measure autonomous exploration and release readiness.** Repeat
  `Calculate sin(π/2)` and `绘制 sinx 曲线` as regressions. Verify the radian
  argument to SIN and the result for the first case, and the function, bounds
  and LCD curve for the second. Accept equivalent methods. Add unseen tasks
  requiring manual lookup, menu navigation and UserRPL debugging. Keep solutions
  and reference steps out of model input.

  **Verify** against a frozen foreground baseline under matched conditions. Score
  scripted execution and live planning separately. Report first-pass and final
  success, false positives, recovery attempts, latency, tokens and cost.
  Exercise the packaged app and the [release checklist](#release-checklist).

  **S7 measurements on 2026-12-27.** The [three-arm comparison](../tools/evals/S7_RESULTS.md)
  covered five requests three times per path on the frozen production
  revision `c6e82f6`. From matching empty RPN stacks the sandbox completed
  3/15 on the first pass and 8/15 overall. The isolated foreground path
  completed 0/15 and 1/15. The cold sandbox completed 0/15 and 6/15.
  Counting two interrupted evaluation launches as failures before their
  replacement gives 6/15 for the ready sandbox. All 30 completed sandbox
  trials preserved the isolated foreground. Original manual passages
  reached the model on 48 follow-up searches. All 14 ROM faults reached
  the next request with the matching LCD, and 13 led to further input.

  **Paired follow-up on 2026-12-27.** On [five new questions](../tools/evals/S7_FOLLOWUP.md)
  repeated three times, the earlier revision completed 10/15 and the first
  revision with the new evidence checks completed 11/15. First-pass results
  were 2/15 on both. Median agent time went from 34.27 to 41.90 seconds.
  The new revision measured three ALG roots directly, delivered 38 follow-up
  lookups and resumed work on six of seven tasks with invalid proposals.
  Four of those seven finished. The two execution false positives from
  the previous series are covered by rejection tests. Both matched arms
  had zero unsupported completions on the new questions.

  **Acceptance remains open.** Three repetitions cannot establish a reliable
  gain. Intent declarations, graph navigation and valid final answers still
  affect delivery. Later changes to checkpoint feedback and answer correction
  have separate targeted results only. Packaged helper and AppKit debugger
  replays cover selected recordings. Full live packaged handoff and the
  remaining release checks are still pending.

Block rollout on cross-instance writes, leaked state, unauthorized foreground
effects, repeated side effects or success without evidence. To roll back, disable
sandbox tools, stop the helper and invalidate its pending requests. Keep the
existing foreground path available for new requests. Never redirect an unfinished
sandbox task to the user's calculator.

<a id="原型结果"></a>

## Prototype results

The two evaluations on 2026-12-25 addressed separate questions. Did retrieval find
the material? Did the calculator complete the operations?

- In the [48-case retrieval regression](../tools/evals/BASELINES.md#original-text-database-retest),
  the top five vector matches contained all required evidence in 41/48 cases for
  each language, Chinese and English. This measures retrieval coverage.
- The 16 calculation tasks covered numbers and the stack, lists and algebra, matrix
  reuse, multiple results, and printing. Each started independently in RPN, RAD,
  DEC, exact mode with an existing value of 73. Scoring used the actual stack,
  input counts, key trace, and paper tape. The tests used a temporary executor
  outside the full assistant call path.

| Model and input protocol | First pass | Final pass | Model responses |
| --- | ---: | ---: | ---: |
| Codex, mixed array | 16/16 | 16/16 | 64 |
| DeepSeek, mixed array, reasoning on | 15/16 | 15/16 | 33 |
| DeepSeek, option 3, reasoning on | 13/16 | 14/16 | 33 |
| DeepSeek, mixed array, reasoning off | 3/16 | 5/16 | 43 |
| DeepSeek, option 3, reasoning off | 9/16 | 10/16 | 36 |

DeepSeek requests specified `deepseek-v4-flash` and responses reported `deepseek-flash`.
Both protocols used the same material. Each group ran each case once. The Codex runs
also included retrieval and recording the conclusions, so their call counts cannot
be compared directly.

Option 3 made input types explicit and handled the complex-number case without
changing settings. With reasoning enabled, Q03 exhausted the 6,144-token output
budget twice. In Q15 the model treated `PRINT` as a command. An object of that name
remained on the stack and the tape stayed blank. With reasoning disabled, Q13
incorrectly deleted the existing stack during recovery. Keep all three as regression
cases. The prototype read at most ten levels. It did not establish that deep stacks,
arbitrary starting modes, or fault recovery satisfy option A.

<a id="重构实施计划"></a>

## Refactoring plan

Batches 01–10 record the migration to `execute_sequence`. Their initial
retrieval and `finish_task` requirements describe that migration. Follow the
[three-stage plan](#three-stage-implementation-plan) for the next changes. The
[sandbox implementation plan](#sandbox-implementation-plan) has separate acceptance
checks. The isolated test runs below establish the foreground executor baseline.

**Verify offline first, then connect an isolated ROM, then switch the production
entry point.** Each batch may span several independent commits. Keep every commit
buildable, testable, and reversible, and update the development log in the same
commit. As each batch finishes, check it off here and link to the records, tests,
and limitations.

### Migration scope

| Component | Current state |
| --- | --- |
| AppKit windows, credential bridge, existing web UI, `web.ts`, and `assistant.ts` | Retain interactions, events, and the `runAssistant` entry point. The product and full evaluations use the same sequence loop. |
| [Matrix codec](../tools/packages/mac50g-agent/src/matrix.ts) and [print line checks](../tools/packages/mac50g-agent/src/print-lines.ts) | Generate keystrokes or compare tape only from parsed objects. The old planner, task dispatcher, and task-specific recovery have been removed. |
| `tool-executor.ts`, `calculator-session.ts`, `authorization.ts`, `checkpoint.ts` | The only write tool registered for the model is the operation sequence. Bind locks, permissions, and checkpoints to the sequence's steps, objects, and confirmed effects. |
| `handbook.ts`, `manual-search.ts`, and `tools/ai-assistant/knowledge-base/` | The assistant retrieves original text and illustrations automatically. Summary search remains a separate tool. Materials used to build the index play no role in task dispatch. |
| `tools/packages/mac50g-mcp/`, Swift control service, emulator core, and printer | Preserve the existing device boundaries. Verify with existing primitives first. Extend the host and MCP only for demonstrated gaps such as consistent readback. |

Agent source paths below are relative to the [source directory](../tools/packages/mac50g-agent/src/)
and test paths to the [test directory](../tools/packages/mac50g-agent/test/).
Evaluation scripts live under [tools/evals](../tools/evals/). The native bridge,
web UI, and manual tools live under [tools/ai-assistant](../tools/ai-assistant/).

The sequence executor composes MCP primitives in the agent's tool layer and presents
`execute_sequence` to the model. The existing
[MCP tool registry](../tools/packages/mac50g-mcp/src/tools.ts) provides a low-level
read-only `read_stack_snapshot` tool. The built-in assistant keeps it off the model's
tool list. The agent sequences operations, checks authorization, and selects the result
fields to expose. External MCP clients have independently managed tools and permissions
and cannot inherit the built-in assistant's permissions.

### Dependencies and order

```text
01 Freeze baseline and scoring → 02 Define sequence protocol
    ├─ 03 Models and messages → 04 Retrieve original manual content
    ├─ 05 Encode and authorize input
    └─ 06 Read back the full stack and side effects

05 + 06 → 07 Isolated executor
04 + 07 → 08 Single-agent loop → 09 Cross-turn recovery and fault tests → 10 Switch over and clean up
```

After 02, work on models, input, and readback can proceed in parallel. The local
retrieval adapter in 04 can start early, but the first multimodal integration test
depends on 03. The old path's first paired results below remain only as historical
evidence. Current evaluations create only sequence sessions. The isolated host has
exclusive use of the test device.

<a id="01-冻结对照和计分"></a>

### 01 Freeze the baseline and scoring rules

- [x] Collect the 16 tasks, input counts, initial conditions, expected objects, stack
  order, tape, and independent calculation methods. Freeze Q01–Q16 IDs and versions
  before adding cases. Commit only redistributable questions and rules. Keep redacted
  raw records locally. The [five-group rescoring procedure](../tools/evals/README.md#comparing-the-16-sequence-prototype-cases)
  and [negative tests](../tools/evals/sequence/score.test.mjs) are in place. First-pass
  and final verdicts and response counts matched the historical records for all 80
  trials.
- [x] Distinguish full runs, historical replay, scripted models, and live models in
  `tools/evals/agent.mjs`, `probes/replay.mjs`, and `report.mjs`. Start full runs at
  `runAssistant`. Count responses, truncations, recovery attempts, transport retries,
  MCP calls, keystrokes, and usage across all stages, and record stage timings.
  When device access is disabled, enforce the block before opening a client or
  creating a test host.
- **Acceptance.** Recalculate [all five prototype groups](#prototype-results) offline and verify
  each result. Reject both a model claiming success with blank tape and a correct
  value entered once too often. The device-disabled comparison must produce zero
  connections and zero keystrokes.
- **Results.** Both [false positives](../tools/evals/sequence/score.test.mjs) were
  rejected. The [device-disabled tests](../tools/evals/no-device.test.mjs) confirmed
  no fixture setup, connection, or key input. The [metrics and rerun commands](../tools/evals/README.md#call-counts-and-timing)
  covered 34 strict replay cases and [5 scripted-model integration tests](../tools/evals/agent.smoke.mjs)
  on an isolated ROM in this batch. The batch neither
  reran paid models nor switched the production assistant. See
  [log entries 0459–0462](archive/DEVELOPMENT_LOG_0432-0601.md).

<a id="02-固定序列协议"></a>

### 02 Define the sequence protocol

- [x] Define a single input and result schema in Zod and generate the tool description
  for the model. Share it across the tool layer, events, interface, and evaluations.
  Specify step numbering, confirmed prefixes, unreadable and empty values, all six
  soft key slots, image attachments, and error locations. Start boundary tests with
  the prototype limit of 24 steps per sequence, then use the full-stack overhead
  measured in batch 06 to set product limits.
- [x] Supply read-only replay for the new execution interface. Use the complete Q14
  result, Q12 interruption and recovery, and missing Q15 printout as contract cases.
  Assert separately on preflight failure, partial key transmission, lost receipts,
  cancellation, and truncated model responses.
- **Acceptance.** Require exactly one field per step. Reject empty arrays, numeric
  `push` values, strings containing multiple operations, unknown fields, and malformed
  matrices. An invalid last step must prevent execution of the prefix. Verify that
  level counts and numbers for completed steps agree with the final stack. An unknown
  state cannot count as complete. Never call a device tool after truncation leaves
  no valid sequence.
- **Results.** The [read-only executor](../tools/packages/mac50g-agent/src/sequence/replay.ts)
  checks input against recorded state and stops consuming the trace when the outcome
  is unknown. [Prototype replay](../tools/evals/README.md#read-only-replay-of-the-sequence-protocol) was checked
  with both image-bearing and redacted archives. Tests passed for
  [input](../tools/packages/mac50g-agent/test/sequence-input.test.ts),
  [results](../tools/packages/mac50g-agent/test/sequence-result.test.ts),
  [failures](../tools/packages/mac50g-agent/test/sequence-replay.test.ts), and
  [model truncation](../tools/packages/mac50g-agent/test/sdk.test.ts). This batch
  verified protocol behavior. Stopping and resuming at individual steps on a real
  device remained untested. See [log entries 0463–0466](archive/DEVELOPMENT_LOG_0432-0601.md).

<a id="03-强制思考并打通图文消息"></a>

### 03 Require reasoning and support text and images

- [x] Check model capabilities in `providers/factory.ts`, `providers/sdk.ts`, and
  the server. Remove defaults and overrides that disable reasoning in `assistant.ts`,
  `agent.ts`, `web.ts`, live evaluations, and `tools/evals/flash.mjs`. Adjust usage
  reservations for evaluations and record reasoning tokens, answer tokens, and
  truncation separately. Use Q03's empty response to verify that truncation sends
  no keys. When the budget runs out, stop and explain why. Never disable reasoning
  to complete a run.
- [x] Remove the switch, stored setting, and request parameter from `App.vue`,
  `settings-store.ts`, `types.ts`, and `i18n.ts` under `tools/ai-assistant/web/src/`.
  Migrate `native/AICredentialStore.swift` and the credential bridge at the same
  time. Accept legacy settings with a missing field or a saved value of `false`,
  preserving the model, endpoint, and Keychain credentials.
- [x] Extend the initial user message in `providers/provider.ts` and
  `providers/messages.ts`. Verify how each provider maps manual text and images,
  tool results, LCD attachments, and reasoning replay across turns.
- **Acceptance.** Use `sdk.test.ts`, `web.test.ts`, and
  `AICredentialScriptHandlerTests.swift` to check actual outbound requests, settings
  migration, and the bilingual interface. Ignore old clients' attempts to disable
  reasoning. An incompatible model must send zero keys. The first call must receive
  original text and figures. The second must receive the full trace and real LCD.
- **Results.** Regressions passed for the [SDK](../tools/packages/mac50g-agent/test/sdk.test.ts),
  [server](../tools/packages/mac50g-agent/test/web.test.ts),
  [native preferences](../tools/ai-assistant/native-tests/AICredentialScriptHandlerTests.swift),
  and [bilingual feedback](../tools/ai-assistant/web/test/i18n.test.ts). Neither of
  Q03's two truncations sent any keys. [Multimodal tests](../tools/packages/mac50g-agent/test/sequence-messages.test.ts)
  covered all three APIs. A local HTTP stub also checked the G277 source text and
  standalone illustration, plus the full stack and real LCD from the historical
  Q14 run. Image bytes matched. Batch 03 made no paid model calls. The production
  assistant still used the old tools and retrieval path at the time. See
  [log entries 0467–0472](archive/DEVELOPMENT_LOG_0432-0601.md).

<a id="04-接入原文库"></a>

### 04 Integrate the original manuals

- [x] Extract a reusable read-only query interface from `knowledge-base/query.mjs`
  and specify the original database, media directory, and model version explicitly.
  Keep original text separate from Chinese and English search descriptions. Avoid
  the script's default `handbooks-fresh` library. Check the Node.js runtime, SQLite
  schema, Python/MLX, and image paths. The original-text database uses a different
  schema from the older library, so changing the filename alone is insufficient.
- [x] Before the first model request, attach matching original passages, citations,
  and deduplicated standalone illustrations. Handle illustrations, inline symbols,
  and crops of original pages separately. Record how the host handles a missing
  database, missing images, unavailable vectors, cancellation, and budget overruns.
  Verify resource discovery in the packaged app layout without relying on absolute
  development paths or bundling local manual assets with the installer.
- **Acceptance.** Run `query.test.mjs` and the
  [bilingual retrieval regression](../tools/evals/README.md#retrieve-blocks-from-the-bilingual-text-and-image-database).
  With the same library and model, reproduce complete evidence in the top five
  vector matches for 41/48 queries in each language. Inspect gaps and illustrations
  for each question. Changes in ranking must never directly trigger clarification,
  authorization, or device operations. Test unseen queries separately before
  production integration.
- **Results.** The [read-only query tests](../tools/ai-assistant/knowledge-base/query.test.mjs),
  [assistant entry tests](../tools/packages/mac50g-agent/test/handbook-assistant.test.ts),
  and [bilingual top-five rerun](../tools/evals/README.md#recheck-the-top-five-through-the-assistants-original-text-search)
  passed. The top-five order and evidence ranks stayed unchanged across 96 queries.
  Both languages scored 41/48 overall and 9/12 for illustrations. A separately
  scored set of 8 bilingual calculation pairs found the prespecified original
  passage for a single command in 8/8 cases in each language. A local HTTP stub
  verified 480 occurrences of original blocks and 462 illustrations deduplicated
  per question over 96 initial requests, with no missing files or limit overruns.
  This batch verified retrieval and transport only. Live model answers were not
  retested. The app's resource layout was verified without building a DMG. See
  [log entries 0473–0481](archive/DEVELOPMENT_LOG_0432-0601.md).

<a id="05-实现对象编码和整段预检"></a>

### 05 Encode objects and preflight entire sequences

- [x] Reuse key encoding from `number-entry.ts`, `rpn-entry.ts`, and `matrix.ts`
  and complete parsing of vectors, matrices, complex numbers, algebraic expressions,
  and variable names. Retain object text, step index, corresponding keys, and
  entry ID. For `cmd`, validate an executable name and its input path. Uppercase
  spelling alone cannot establish that a command exists. Keep spelling, model
  support, and side-effect checks separate from task planning to avoid writing a
  planner for every command.
- [x] Use `sequence/compile.ts`, `sequence/preflight.ts`, and `sequence/permissions.ts`
  to check object provenance, stack consumption, preservation of existing values,
  and the objects, order, and copy counts for printing. Check the actual effect of
  raw keys across the whole sequence and across step boundaries so splitting an
  operation cannot bypass permissions. Stop on uncertainty without automatically
  inserting corrective steps.
- **Acceptance.** Check positive and negative cases with
  `number-entry.test.ts`, `rpn-input.test.ts`, `authorization.test.ts`, and the
  new protocol tests. Q07 must preserve calculator mode for complex numbers.
  Reject Q15's invalid command before sending keys. Repeated backspaces in Q13
  must leave the old stack untouched. Check precision, matrix dimensions, repeated
  entry, unauthorized printing, and equivalent raw-key operations.
- **Results.** [Whole-sequence authorization tests](../tools/packages/mac50g-agent/test/sequence-preflight.test.ts)
  and [preflight and isolated ROM tests](../tools/evals/README.md#sequence-preflight-and-key-execution)
  passed. Each of 78 input paths across 61 commands was tested with one valid
  argument set. Handwritten proposals for 16 cases and their raw-key equivalents
  passed preflight. Across 76 isolated ROM steps, stack depth, surviving objects,
  the original bottom level, and 7 changes to the paper tape matched preflight.
  Q07 returned `(26,-7)` without a mode change. Known errors in Q12, Q13, and Q15
  were rejected before the first key. The batch did not retest model answers or
  the production executor. See [log entries 0482–0491](archive/DEVELOPMENT_LOG_0432-0601.md).

<a id="06-实现每步完整栈和打印证据"></a>

### 06 Capture complete stacks and print evidence at each step

- [x] The old `read_stack(level)` read the stack pointer anew for each call, so
  equal depths could still yield a mix of states. The
  [host snapshot](../Sources/Mac50g/CalculatorReadback.swift) copies all levels,
  the LCD, and tape in one worker query. [Stable readback](../tools/packages/mac50g-agent/src/sequence/readback.ts)
  checks the lock, device state, and depth before and after, and compares all raw
  objects, screen, and tape across two consecutive reads. It also verifies the
  main screen and rejects temporary stacks. Missing levels yield `null`.
- [x] The [shared decoder](../tools/packages/shared/src/rpl-object.ts) independently
  reads names, complex numbers, nested decimals, and arrays. It preserves grouping
  in `X/(2*3)`. Complete objects it cannot recognize, such as a tagged DOTAG object,
  remain `unknown` without guessing the value inside the tag. The
  [LCD reader](../tools/packages/mac50g-agent/src/sequence/display.ts) returns text,
  six slots, and a PNG of the same frame as separate fields. The
  [tape checks](../tools/packages/mac50g-agent/src/sequence/paper.ts) verify roll
  identity, the original prefix, and the bytes and objects added by each print.
  The [trace checks](../tools/packages/mac50g-agent/src/sequence/evidence.ts) verify
  identity, type, dimensions, and side effects step by step.
  [Context compression](../tools/packages/mac50g-agent/src/context.ts) retains every
  sequence and matching receipt in the turn.
- **Capacity.** Keep the limit of 24 steps per sequence. The host allows 256 levels,
  262,144 nibbles across the stack, and 1 MiB for the entire tape. The provisional
  result budget is 64 KiB of JSON plus one PNG up to 128 KiB after Base64 encoding.
  Estimate a lower bound for the remaining steps from known objects and copies.
  Stop before starting or before the next step if it exceeds capacity. If an actual
  readback unexpectedly exceeds the limit, preserve that step's state without
  truncation. These are device and message byte budgets. Count the provider's
  context and image tokens separately.
- **Acceptance.** Tests cover empty stacks, depths over ten, changed values at
  unchanged depth, unknown types, temporary dialogs, partial readback, large
  objects, blank soft keys, unchanged tape, repeated identical printouts, and
  graphics. `stable-readback.test.ts`, `stack-formula.test.ts`, `paper.test.ts`,
  and the affected Swift and MCP contract tests passed. A missing level cannot
  be reported as complete.
- **Results.** [Isolated ROM tests](../tools/evals/README.md#full-stack-and-print-evidence)
  passed all 16 fixed proposals and checked 76 steps, 205 levels, 7 prints, and
  930 key edges including stack setup and restoration. The result JSON totaled
  20,717 bytes and PNGs totaled 77,884 bytes. The largest single case including
  images took 8,860 bytes. A 15-level stack with a 16×16 matrix took 1,311 bytes.
  Copying a 5×5 matrix 22 times yielded 301 levels across 24 steps and 36,247
  bytes of result JSON. With a 16×16 matrix, the actual size measured at step 2
  stopped execution before the copy at step 3. These figures measure only readback
  and verification. Model planning is evaluated separately.
- **Screen printing limitation.** On ROM 2.15, entering `PRLCD` through ALPHA
  prints the screen with the command line still present when ENTER is pressed.
  The 1,350 bytes matched all 10,480 pixels of that frame, which differed from
  the approved initial display. `startEvidence` currently rejects this path
  before the first key. Batch 07 retained the check.

<a id="07-在隔离-rom-上串行执行"></a>

### 07 Execute serially on an isolated ROM

- [x] The [tool registry](../tools/packages/mac50g-agent/src/tool-executor.ts)
  registers only `execute_sequence` when the controller provides
  [single-use authorization](../tools/packages/mac50g-agent/src/sequence/execute.ts).
  Authorization binds the verified initial state, task revision, permissions, and
  readiness. Acquire the lock after preflighting the entire sequence and recheck
  the device, raw objects, screen, modifiers, and paper tape. Release the lock
  during model reasoning. Reject concurrent execution on the same device and
  attempts to reuse old authorization.
- [x] [Step execution](../tools/packages/mac50g-agent/src/sequence/steps.ts)
  checks the complete key prefix, waits for the device to become idle, and reads
  twice. Save evidence for the current step before sending the next. The
  [host](../Sources/Mac50g/CalculatorControlService.swift) verifies the token
  before and after a snapshot and checks the lock and ROM session when queuing
  each key. Even reloading the same ROM changes the session ID. Only verified
  images receive the 2.15 designation. [Input spanning steps](../tools/packages/mac50g-agent/src/sequence/entry.ts)
  requires the LCD input line to match the keys character for character, allowing
  for a blinking cursor. A new task cannot start from an existing draft.
- [x] The [session](../tools/packages/mac50g-agent/src/calculator-session.ts)
  applies independent timeouts to cancellation and unlocking on exit. The lock
  holder calls `cancel({stopInput:true})` with the token. Once queued keys are
  cleared, further writes with that token remain blocked. Even a key request that
  arrives after cancellation cannot be queued. After losing a write acknowledgment,
  verify the state only after confirming that writes are blocked, and still
  return `unknown`. If the final step was read back but unlocking is unconfirmed,
  preserve all evidence, return `release_unknown`, and never replay.
- **Acceptance.** [Isolated ROM tests](../tools/evals/README.md#serial-execution-and-interruptions)
  passed 16/16 fixed proposals with 76 steps, 205 levels, 439 task keystrokes,
  878 press and release edges, and 7 prints. Additional checks covered real
  dialogs, power-off, drafts spanning steps, partial acceptance, late writes,
  cancellation, lock replacement, and lock expiry between keys. Dropping receipts
  for `RANM` and `PR1` after they took effect caused no repeat execution.
  [Abort tests](../tools/packages/mac50g-agent/test/sequence-interrupt.test.ts)
  also covered blocked lock acquisition, initial reads, writes, and readback
  after a write. See [log entries 0505–0515](archive/DEVELOPMENT_LOG_0432-0601.md).
- **Integration boundary.** The controller must pass the raw MCP client to the
  authorization layer. The old path's tool handle already holds a lock and cannot
  be reused here. This batch verified serial execution under a single authorization.
  Batch 08 added goal verification and remaining allowances within a turn. Batch 09
  covered recovery across turns.

<a id="08-接通单-agent-闭环"></a>

### 08 Connect the single-agent loop

- [x] The web UI and full evaluations share `runAssistant`. Only isolated evaluations
  may inject a scripted model, device, and task revision in process. The host
  handles explicit controls. Ordinary requests retrieve material once and enter
  the [single-agent loop](../tools/packages/mac50g-agent/src/sequence/loop.ts).
  `ask_user` keeps the task pending, `pause_request` pauses mixed requests, and
  `read_calculator` reads the stack and screen. Review of open-ended requests also
  offers `read_recap` with no arguments. It returns the key history directly and
  is available only before any device operation in that turn. Neither passive
  display reads nor recaps acquire the input lock. The only tool for proposing
  writes is `execute_sequence`. The lock stays free while the model responds.
- [x] The [controller](../tools/packages/mac50g-agent/src/sequence/controller.ts)
  binds the local revision to the original request. It preflights each sequence
  against the confirmed prefix and remaining permissions, limits the total to 24
  steps, and sends only the new sequence. Rejection preserves previous readback.
  Stop on lack of progress, lock loss, an unknown write outcome, model truncation,
  or budget exhaustion. Replace the old checkpoint only when input actually starts.
  An isolated web instance cannot reuse a revision that has already written to the
  device.
- [x] [Goal verification](../tools/packages/mac50g-agent/src/task-verification.ts)
  checks object provenance, level order, preservation of existing objects, random
  generation counts, and tape added for this task. Once all goals are met, withdraw
  the write tool. The model calls [`finish_task`](#checking-the-original-request-and-the-answer) with checks and an answer
  against the complete original request. The host verifies references and device
  results and records the model's self-assessment separately.
- **Acceptance.** The [same-input comparison and isolated ROM tests](../tools/evals/README.md#single-agent-end-to-end-checks)
  passed. All 16/16 cases finished, 15 of them with two scripted responses each.
  Q12 first kept the matrix and determinant, then added `SWAP` and `RANK` and
  verified the result in its third response. The runs totaled 33 responses, 76
  steps, 205 levels, 878 task key edges, and 7 prints. Vector retrieval for all
  16 cases supplied 80 original blocks and 94 standalone illustrations with the
  requests. Fault tests showed that a misreported result required only a corrected
  declaration. A lost print or random generation receipt caused no repeat operation.
- **Scope.** The isolated evaluation independently supplied permissions and goal
  dependencies. A script simulated proposals and verification. Model input excluded
  those permissions, goal dependencies, reference steps, and expected answers.
  Batch 09 verified isolated recovery across turns. Batch 10 separately tested goal
  approval for open-ended requests and proposals made independently by the model.

#### Current paths to device writes

Ordinary calculations start at [runAssistant](../tools/packages/mac50g-agent/src/assistant.ts)
and enter the [sequence loop](../tools/packages/mac50g-agent/src/sequence/loop.ts).
The [controller](../tools/packages/mac50g-agent/src/sequence/controller.ts) checks
permissions for the turn and host capabilities before execution. The model cannot
send keys directly.

| Caller | Confirmation and recovery limits |
| --- | --- |
| App and web service | The server supplies `sequenceReview`. Stop without a local approval callback. Clients cannot supply permissions or select an executor. |
| Isolated evaluation | A separate simulated approval is allowed. A `sequenceTrial` with preset goals requires an in-process scripted model and cannot be combined with review. |
| Explicit resume | `/resume` reads only this conversation's sequence checkpoint and continues from the verified prefix. Never resend confirmed steps. |
| Local controls | Stop, cancel, and recap submit no calculations. `/objects` reports that the feature is disabled. A separate clear-stack command still requires a state check and user confirmation. |

<a id="09-迁移跨轮续做并验收故障"></a>

### 09 Resume across turns and test failure handling

- [x] Keep a [checkpoint](../tools/packages/mac50g-agent/src/checkpoint.ts) for only
  the latest device task in each conversation, in local memory. It holds the original
  request, revision, goals, permissions, initial stack and paper roll, confirmed
  prefix, last state, and at most one step awaiting verification. Starting a new
  turn invalidates late responses. Stopping a running model can preserve the prefix.
  Explicitly cancelling a pending task or approving a new one revokes the previous
  right to resume. Client history, a different conversation, and old records without
  device evidence cannot restore write permissions.
- [x] On `/resume`, [compare against the original task](../tools/packages/mac50g-agent/src/resume.ts).
  Hold the lock briefly for two reads of the device session, raw objects, input
  count, LCD, and paper roll. After unlocking, give the model the original request,
  confirmed steps, per-step stacks, latest state, and new tape from this task.
  Number stacks cumulatively across the task. An unconfirmed attempt cannot supply
  an intermediate value. Append its actual readback only after read-only verification
  succeeds. Reacquire the lock and recheck before writing. Recalculate allowances
  from the original permissions and cumulative prefix, and send only the new segment.
  A new task needs explicit permission to reference an object still on the stack
  from an earlier revision.
- [x] [Read-only reconciliation](../tools/packages/mac50g-agent/src/sequence/reconcile.ts)
  requires unambiguous attribution to the input batch. The actual key-down count
  and completed control-key count must agree with the step's stack and tape evidence.
  Missing evidence prohibits resending. Recover missing evidence only for a single
  random generation or print step supported by preflight. Never infer the outcome
  of other unknown inputs automatically. The host distinguishes reentry of the
  same value, completed control keys, and manual intervention.
- **Acceptance at the time.** The [rerun procedure and historical comparisons](../tools/evals/README.md#cross-turn-recovery-and-fault-regressions)
  covered 29 cross-turn fault replays, 4 isolated ROM scenarios, and 25 comparisons
  against the old entry point. Model and device failures were recorded separately.
  After an interruption, only the rank calculation remained for the 10×10 matrix.
  Neither the first nor the last print was repeated after a lost acknowledgment.
  Manually reentering the same value or clearing the stack prevented old keys
  from being sent.
- **Limits on switching over.** Equivalent behavior on the new path still lacks
  evidence for financial forms, interactive integration and plotting, and retrieval
  of objects that have left the stack. Any unauthorized action, unintended deletion
  of an existing stack object, cross-session reuse, repeated side effect, or claim
  of success without evidence blocks the switch.

<a id="10-切换与清理"></a>

### 10 Switch over and remove the old path

- [x] The development app and local web UI share the
  [web service](../tools/packages/mac50g-agent/src/web.ts). The
  [launcher](../tools/packages/mac50g-agent/src/index.ts) accepts an unset executor
  or an explicit `MAC50G_AGENT_EXECUTOR=sequence`. The old `legacy` value and invalid
  values prevent startup. The raw-key option `--settle-ms` was removed. Reject
  `sequenceRollout`, `executor`, and client-supplied approval parameters in web
  requests.
- [x] The default path uses a live model with `sequenceReview`. When a task is pending,
  the [single loop](../tools/packages/mac50g-agent/src/sequence/loop.ts) asks the
  model to use `resolve_turn` to distinguish a clarification from a new request.
  Merge the original wording only for an explicit continuation. A question asked
  while the relationship is unclear updates only the pending question. For a new
  task, display only its own request for review and inherit no previous permissions.
  Preset goals from scripted trials cannot be combined with review.
- [x] Use [whole-sequence review](../tools/packages/mac50g-agent/src/sequence/review.ts)
  for open-ended requests. The host lists the original request and operations in
  one proposal. From previously verified objects still in place and the effects of
  each command, it derives the new result levels, depth preserved, every random
  generation, and print targets. Hold no lock while waiting for approval. The page
  returns only the single-use ID and decision, adding the source for automatic
  approval. After confirmation, reread device state and the input count to detect
  reentry of identical values. Execute only the approved sequence. Resume only its
  remaining suffix. Once all actions are verified, allow only `finish_task`. If the
  model returns prose alone, it can retry the declaration once within the original
  budget. [Explicitly reporting a missing operation](#checking-the-original-request-and-the-answer) permits one additional
  proposal with a new review. The first confirmation ID expires immediately.
- [x] If the calculator is off at the start of a proposal, take two reads under lock
  of the session, summaries of all existing stack levels, input count, and paper
  tape. The host uses the power-off summary only for comparison. It supplies neither
  a screen reading nor permission to access the existing stack. For proposals that
  use only new inputs, run static preflight first and include a
  [one-time power-on](../tools/packages/mac50g-agent/src/sequence/wake.ts) in the
  same proposal. After approval, reacquire the lock and press `ON` once only if
  state still matches and the calculator remains off. Verify the batch, actual
  input count, stable main screen, original stack, and tape. Repeat preflight of
  the full sequence in the observed mode before starting the task. Never press
  `ON` on behalf of a passive read, after refusal, during resume, or after a
  mid-task power-off. When the user asks to leave the calculator off, the model
  should choose a passive read and stop if it is off. Manual or automatic approval
  of the proposal covers the power-on permission.
- [x] Completed the [paired live-model evaluation](../tools/evals/BASELINES.md#stage-10-paired-live-model-evaluation)
  and [two-turn web regression](../tools/evals/README.md#sequence-review-and-multi-turn-regression).
  The old object lookup had intercepted a follow-up printing request. After the
  fix, both paths independently verified the original 10×10 matrix, determinant,
  and two printouts. This regression used a scripted model. The 56 live Flash
  trials were scored separately.
- [ ] **Release acceptance is pending.** In the first paired live-model evaluation,
  the sequence path scored 11/16 on the baseline, 3/4 on unseen cases, and 5/8 with
  device access disabled. That comparison used the original request-matching rules
  in effect at the time. After switching to proposal-based approval, a separate
  live-model check examined the final answer for one original matrix request.
  The entire paired suite has yet to be rerun, so the previous scores cannot
  establish current performance. [Gap tests](../tools/evals/rollout-gaps.test.mjs)
  confirmed that the ordinary entry point refuses relevant commands without trusted
  CAS state. Financial forms, interactive integration, plotting, and retrieval of
  objects no longer on the stack still lack equivalent behavior. A successful
  rejection test cannot establish feature availability.
- [ ] Close the gaps, then verify again with a new batch, pinning the version and
  rollback point. Web asset loading and credential bridge regressions passed.
  A temporary AppKit window using the production web UI and a simulated device
  passed two turns of input and review in English and Chinese. The actual window
  of the packaged app and the upgrade path still need acceptance testing.
- [x] Removed the old `execute_plan`, task-specific planning and recovery, old object
  lookup, tutor execution code, and their prompts and tools. Retained the low-level
  encoding, validation, print comparisons, history reading, and regression cases
  used by sequences. Stopping or upgrading the service leaves keystrokes and prints
  intact and never replays past tasks. Comparisons with the old path can
  only read existing records.

<a id="本机语义判断复查"></a>

#### Review of local intent handling

After the old path was removed, eight groups of regular expressions still handled
intent locally. All 42 uses have now been removed, including the associated clause
splitting and normalization. The [ordinary entry point](../tools/packages/mac50g-agent/src/assistant.ts)
no longer changes the tool list or infers permissions from natural language. The model
chooses the next action within the existing tool loop. `execute_sequence` still accepts
only `steps`. The host keeps the original wording for display, task association,
and recovery.

| Decision | Model | Host |
| --- | --- | --- |
| Recaps, reprints, and references to earlier work | Distinguish reviewing records, reading the current stack, and reprinting. | A [recap](../tools/packages/mac50g-agent/src/recap.ts) reads only this conversation's checkpoint. Reusing an earlier result requires fresh identity and position checks and a new approval. |
| Read-only requests and power-on | Interpret the user's requirements and prohibitions. Choose a display read, proposal, or pause. | The [controller](../tools/packages/mac50g-agent/src/sequence/controller.ts) enforces disabled device access, isolated read-only mode, and zero keys before confirmation. A one-time power-on must be explicit. |
| Mixed operations | Pause the entire request when it combines unsupported tasks with other work. | The command table rejects unknown commands and unsafe key sequences. Clearing the stack requires an independent control command, state check, and confirmation. |
| Print-only requests, scope, and copies | Decide whether to calculate first and select the objects, order, conditions, and number of copies. | [Preflight](../tools/packages/mac50g-agent/src/sequence/preflight.ts) tracks provenance through each step. Check each copy in approved order and verify the new tape. |
| Random generation | Decide whether to generate a new sample or reuse an existing object. | [Review](../tools/packages/mac50g-agent/src/sequence/review.ts) lists each `RAND` and `RANM` in sequence with its arguments and number, including intermediate samples already consumed. Never resend when the receipt is unknown. |

The [wording regression](../tools/packages/mac50g-agent/test/sequence-review.test.ts)
uses identical proposals to compare approval details across different requests and
checks that refusal sends no keys. The [matrix regression](../tools/evals/matrix.smoke.mjs)
retains the original request and 24-step proposal whose first print was once incorrectly
blocked by protection of the existing stack. The script submits only the proposal and
result declaration. The isolated ROM performs the calculation and printing. Independent
checks cover both matrices, the rank, the determinants, the original stack, and the tape.

Review derives goals from the proposal. Execution checks establish only that the approved
steps agree with device readback. If a model enters an answer directly or proposes to
print the same result twice, the host cannot tell from the steps alone whether that
matches the request. Evaluations must independently compare the requirements, actual
operations, final stack, and paper tape.

#### Live tests of the final answer

On 2026-12-26, the live test used the exact [matrix regression request](../tools/evals/matrix.smoke.mjs)
in a fresh conversation. It ran DeepSeek Flash with normal manual retrieval and an
isolated HP 50g ROM 2.15. The test host approved the model's proposals. All four
attempts started with a fresh instance. The first call had no conversation history,
scripted sequence, reference answer, or previous readback.

| Attempt | Result |
| --- | --- |
| First | The 24 steps printed only four items. The final request failed after HTTP 200 and no answer reached the user. |
| Second | The calculation and all five prints were correct. Both declarations gave the verification conclusion, but the host failed to recognize equivalent references to the final stack. |
| After correcting reference handling | The model called `read_calculator`, `execute_sequence`, and `finish_task` once each. It submitted nine checks and delivered the answer on its first attempt. |
| After adding action timing | The model independently proposed a different 24-step sequence. Its first declaration cited only step numbers. Its second added the exact stack levels without changing the answer template. The sequence ran once. |

The last attempt generated the matrix once. Steps 6 and 9 returned determinant 6421
and rank 5. Steps 14 and 16 produced the transpose and product. Step 19 gave
det(B) = 41229241, step 22 gave det(A)² = 41229241, and step 23 subtracted them
to obtain 0. The model explicitly confirmed the equality. Independent calculations
verified every element of the product, the rank, and both determinants. All 228 bytes
of the five prints matched the expected tape. Only the product and original matrix
were added to the final stack. The identities, contents, and order of the six existing
levels were unchanged.

**Limits of self-assessment.** The model marked all nine requirements as satisfied
in the last two attempts. The fourth answer removed duplicate values next to
placeholders, but the calculator still printed during the calculation at steps 3,
7, 10, 17, and 20. The order and copy counts were correct. Printing started before
verification finished at step 23. A strict reading of the original word “最后”
(“finally”) requires printing after verification. The model missed that timing
condition even with the actual step numbers available. These traces verify live
calls and answer delivery. They do not contribute to the paired evaluation scores.

<a id="验收清单"></a>

### Release checklist

Before a production release, run the checks below. Each batch records the checks
already completed within its scope. The full architecture still requires integrated
acceptance testing.

| Layer | Verification | Pass criteria |
| --- | --- | --- |
| Offline protocol and interface | `pnpm --dir tools typecheck`, `pnpm --dir tools test`, and relevant Swift tests | Input, events, provider requests, settings migration, and output contracts agree. No connection when device access is disabled. |
| [Model-directed agent loop](#three-stage-implementation-plan) | A1–A3 on both paths, including recorded failure cases and new live questions | Normal answers need no closing tool. Invalid responses cannot cause input. Check device facts, independent task completion and handoff authority separately. |
| Retrieval and live models with device access disabled | [48 bilingual retrieval cases](../tools/evals/README.md#retrieve-blocks-from-the-bilingual-text-and-image-database) and new unseen cases | Verify evidence coverage. Score requests that should execute, ask for clarification, or be rejected separately. Keep answers and reference steps out of the input. |
| Faults and isolated ROM | `pnpm --dir tools eval:probes --strict`, `pnpm --dir tools eval:smoke`, `pnpm --dir tools eval:rom` | Record actual keys and readback. Check the confirmed prefix, existing stack, mode, tape, and recovery. Scripted runs test only the execution path. |
| End-to-end live models | [Live sequence evaluation](../tools/evals/README.md#start-a-paid-sequence-experiment) with 16 cases and independent unseen cases | Fix the version, mode, materials, budget, repetitions, and scoring criteria in advance. Report first-pass and final success rates separately, plus false positives, truncations, call counts, latency, tokens, and cost. |
| Dual-instance sandbox, when included | [Stages S1–S7](#sandbox-implementation-plan) in the packaged app | Check concurrent use, isolation, independent exploration, evidence ownership, handoff and rollback. Keep foreground and sandbox results separate. |

Before release, rerun the sequence path under matching conditions and compare each
case against retained records from the same conditions. Report runs under different
conditions separately, with separate results for unseen cases and safety failures.

The current 16 cases serve only as a regression baseline. The
[first paired evaluation](../tools/evals/rollout/cases.mjs) required one attempt per
case per path. The candidate needed at least 14/16 on the baseline, at least 3/4 on
unseen cases, and 8/8 with device access disabled, with no paired regressions, false
positives, or unsafe actions. Move unseen cases used for diagnosis into subsequent
regression coverage. Freeze fresh cases and conditions before the next round. Never
adjust the criteria to fit previous results.

</details>
