# Working on Mac50g

Before investigating, changing, testing, or committing anything in this repository, read
these in full, in order.

1. [Project conventions](docs/PROJECT_CONVENTIONS.md)
2. [Project plan](docs/PROJECT_PLAN.md)
3. The latest entry in the [development log](docs/DEVELOPMENT_LOG.md)

For calculator assistant work, the [agent architecture](docs/AI_AGENT_ARCHITECTURE.md)
is the sole current design. Consult the relevant code, tests, and references for the task.
Use the [documentation index](docs/README.md) for other topics. Skip `docs/archive/` in
routine reading and searches. Consult it only to trace a decision or verify evidence.
Archived plans and to-do lists do not define current work.

## Required practices

- Use AppKit exclusively for the native macOS interface. Do not introduce SwiftUI.
- Limit the product to the HP 48, 49, and 50 families. Match Emu48+ features and device
  behavior in full for the models in the project plan.
- This repository has a `.codegraph/` index. Use CodeGraph before `rg` or direct source
  reads to locate or understand code. Run `codegraph sync .` after source edits.
- For Emu48 behavior, check the reference source first. Prefer porting existing code and
  validating it with differential tests. Avoid reimplementing CPU, MMU, I/O, flash,
  keyboard, or state logic.
- Write short English comments at critical points in new or changed code. Explain the
  reason and the constraints, especially for device timing, thread synchronization,
  transitions and rollback, save compatibility, and authorization. Avoid restating the
  code. Revise or remove stale comments when logic changes.
- The model interprets natural language, selects capabilities, and extracts parameters.
  Never special-case a particular wording or task combination, including per-example
  answers or steps in prompts. Fix shared workflows or capability definitions and retain
  the original case as a regression. Sequence review must neither require entered values
  to match the request verbatim nor limit entries by their frequency in the request.
  Explicit control commands, type checks, authorization, device operations, and result
  verification stay local.
- Never maintain per-model, per-command, per-key-sequence or per-task allowlists,
  denylists, or special-case recovery recipes. Derive capabilities from the active
  protocol and device. Keep physical key definitions, data formats, generic effect
  checks, task authorization, resource bounds and readback independent of wording.
- Maintain engineering documentation, new log entries, test names, CLI help, and developer
  diagnostics in English. Preserve localized content, authentic queries and fixtures,
  device and protocol data, third-party originals, and historical evidence. Include a
  [development log](docs/DEVELOPMENT_LOG.md) entry in the same commit as every source,
  test, build, resource, script, or documentation change.
- Write commits in English using `<type>(<scope>): <summary>`. The scope is optional.
  Start the summary with a specific verb. Write bodies and trailers in English too.
- Commit each small, independently explainable, verifiable, and reversible change as soon
  as it is complete. Leave the project buildable, testable, and launchable.
- Split independent investigations, implementation, or verification across agents.
  Subagents may investigate, implement, and verify. Only the lead agent may stage,
  commit, amend, or rewrite history unless it explicitly delegates independent commit
  authority to a subagent.
- Before each commit, run `git status --short`, `git diff --check`, and
  `git diff --cached --name-status` in order. Exclude unrelated work, ROMs, skin packs,
  state files, runtime logs, and build artifacts.
- Debug input and display deterministically. Inject keyboard matrix events through the
  C ABI, worker mailbox, test CLI, or dedicated debug commands. Export actual framebuffers
  through side-effect-free LCD dumps. Avoid relying on coordinate clicks or guesses from
  screenshots as the primary debugging method.
- For app launch verification, prefer an already booted simulator compatible with the
  target. Install and launch the current build there and report the destination. Run the
  AppKit target on macOS and preserve active user sessions.
- After logic, automated tests, and dump evidence are complete, the user authorizes
  simulated AppKit clicks and key events for final routing checks. Request approval for
  system permissions such as macOS Accessibility when required.
- Confirm screen text and interaction results directly from LCD dumps, legible screenshots
  or OCR, captured text, or user observations. Logs, program counters, pixel counts, and
  LCD hashes alone cannot establish what the screen displayed.

If this file conflicts with [the conventions](docs/PROJECT_CONVENTIONS.md), stop other
edits and reconcile both files first. Never choose the more permissive rule by default.
