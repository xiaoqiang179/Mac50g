# Mac50g project conventions

Last updated 2026-12-30

These rules govern development. The [project plan](PROJECT_PLAN.md) defines product scope,
milestones, and acceptance criteria. The [development log](DEVELOPMENT_LOG.md) records
what actually changed and what was verified.

## 1. Product and platform boundaries

1. **AppKit only.** Use AppKit for the native macOS lifecycle, windows, menus, views,
   controls, drawing, input, drag and drop, and panels. Never import or use SwiftUI.
2. **HP 48, 49, and 50 families only.** Match Emu48+ features and device behavior in full
   for the models in the project plan. Check features, device behavior, KML semantics,
   state formats, debugging tools, and error paths against the local Emu48+ reference
   source first. A visible interface alone establishes no behavioral compatibility.
3. **Prefer reference implementations.** Port reusable CPU, MMU, I/O, flash, keyboard,
   and state logic through a compatibility layer and validate with differential tests.
   Reimplement core behavior only when platform boundaries or maintainability require it.
4. **Keep the core independent.** The emulator core must have no AppKit dependency.
   Swift and AppKit reach it through the host layer and a stable C ABI. Keep direct
   dependencies on Emu48 global structures out of the platform layer.
5. **Treat inputs as read-only.** Use `emu48/`, ROMs, and skin archives for reference
   and local tests only. Place ported code under the project source tree. Keep ROMs and
   third-party binary inputs out of commits.
6. **Leave language understanding to the model.** The calculator assistant's model
   interprets intent, selects capabilities, and extracts parameters. Never special-case
   particular wording or task combinations, including per-example answers or steps in
   prompts. Fix the shared workflow or capability definition and keep the original case
   as a regression. Sequence review must neither require entered values to match the
   request verbatim nor limit entries by their frequency in the request. Keep explicit
   control commands, type checks, authorization, device operations, and verification local.
7. **Avoid hand-maintained rules for individual cases.** Never maintain per-model,
   per-command, per-key-sequence or per-task allowlists, denylists, or special-case
   recovery recipes. Derive capabilities from the active protocol and device. Keep
   physical key definitions, data formats, generic effect checks, task authorization,
   resource bounds and readback independent of wording.

## 2. Investigation and implementation

1. **Use CodeGraph first.** When `.codegraph/` exists, start with `codegraph explore`
   or `codegraph node` (or the corresponding MCP tools) to trace calls, locate symbols,
   or assess impact. Use `rg` and direct reads as needed afterward. Run
   `codegraph sync .` after editing source.
2. **Establish the reference behavior first.** For Emu48 changes, trace the reference
   implementation, call chain, state ownership, and platform dependencies before choosing
   a direct port, a compatibility wrapper, or a native alternative.
3. **Parallelize independent work.** Assign independent investigation, implementation,
   and verification to multiple agents. The lead defines file boundaries, integrates
   findings, resolves shared-worktree conflicts, and performs final acceptance.
4. **Protect the shared worktree.** Check Git status before editing. Preserve existing
   changes and other agents' work. Stage only the files or hunks for the current change.
   Never use destructive Git commands to clean up unknown changes.
5. **Keep the project runnable.** Finish each small change with a buildable, testable,
   launchable project. Keep incomplete changes that break existing paths off the main
   development line.
6. **Comment critical decisions.** Add short English comments explaining why a choice
   matters and which constraints must hold. Typical examples include device timing,
   cross-thread synchronization, transitions and rollback, save compatibility, and
   authorization boundaries. Avoid restating the code. Update or remove stale comments
   when logic changes.

## 3. Verification and debugging

1. **Match verification to risk.** Check links, diffs, and formatting for documentation
   changes. For code, run at least targeted tests and, whenever possible, the full suite
   and application build before committing.
2. **Start with deterministic input.** Inject keyboard matrix events through the C ABI,
   worker mailbox, test CLI, or dedicated debug commands. Observe press and release
   separately. Coordinate clicks alone are insufficient for primary debugging.
3. **Obtain a direct display dump.** Export the actual framebuffer and required metadata
   without side effects. Derive text, PBM/PNG, screenshots, or OCR from it as needed.
   A dump must preserve CPU, MMU, I/O, timer, and display state.
4. **Exercise the real UI last.** Once logic, automated tests, and dump evidence are
   complete, the user authorizes simulated AppKit clicks and key events for focus,
   responder-chain, press/release, and window-routing checks. Resolve functional gaps
   before UI automation. Request approval for system permissions such as macOS
   Accessibility when needed.
5. **Limit claims to observable evidence.** Logs, program counters, timings, pixel counts,
   and frame hashes prove only what they measure. Confirm screen text, prompts, and
   interaction outcomes with LCD dumps, legible screenshots or OCR, captured text, or
   direct user observations.
6. **Provide regression evidence for fixes.** Add unit or integration coverage for
   repeatable behavior. For manual checks, record steps, observations, and remaining
   risks in the development log.
7. **Apply the acceptance criteria.** Mark a phase complete only when its features,
   tests, runtime checks, and documentation meet the [project plan](PROJECT_PLAN.md).
8. **Prefer an already booted compatible simulator.** For app launch verification,
   check the available booted simulators against the app target. Install and launch the
   current build on a compatible booted simulator before choosing another destination.
   Verify the launch and record the destination used. For the native AppKit target, use
   the [macOS build and run script](../script/build_and_run.sh) and preserve active user
   sessions.

## 4. Engineering language and records

1. Maintain one English version of engineering documents, plans, conventions, migration
   audits, and new log entries. Write comments, test names, CLI help, and developer
   diagnostics in English. Keep identifiers, external API names, commands, and upstream
   filenames intact. Preserve the Chinese README, localized product content, multilingual
   examples and test inputs, literal evidence, protocol values, device output, third-party
   originals, and historical records in their original languages.
2. For every change to source, tests, builds, resources, scripts, or project documentation,
   append an entry to [the development log](DEVELOPMENT_LOG.md) in the same small commit.
   Record purpose, implementation, verification, results, and the next step or limitation.
3. Document only supported facts. Clearly correct any inaccurate conclusion and append a
   correction explaining the error. Do not leave misleading completion claims in place.
4. The [plan](PROJECT_PLAN.md) tracks long-term goals and phase status. This document
   specifies the rules. The [migration audit](emulator/EMU48_MIGRATION_AUDIT.md) tracks
   compatibility across subsystems. The [log](DEVELOPMENT_LOG.md) records changes in order.
5. Before starting, read these conventions, the project plan, and the latest development
   log entry in full. For calculator assistant work, the [agent architecture](AI_AGENT_ARCHITECTURE.md)
   is the sole current design. Use the [index](README.md) for other topics. Exclude
   `docs/archive/` from routine reading and search. Consult it only to trace decisions
   or verify evidence. Archived plans and to-do lists do not define current work.

## 5. Git and commits

1. Manage all project changes through Git.
2. Use English Conventional Commits in the form `<type>(<scope>): <summary>`, with
   optional scope. Common types include `feat`, `fix`, `test`, `refactor`, `docs`,
   `build`, and `chore`. Use a specific verb, as in
   `fix(keyboard): release held keys on cancel`. Write bodies and trailers in English.
   Avoid vague subjects such as `Update files` or `WIP`.
3. Commit each small, independently explainable, verifiable, and reversible change as soon
   as it is complete. Keep unrelated work in separate commits.
4. Commit the implementation, corresponding tests, and development log together. Use
   separate commits for independent documentation cleanup, build changes, or refactoring.
5. Review worktree and staged diffs before committing. Stage files explicitly. Exclude
   unrelated changes, ROMs, skin packs, build products, state files, runtime logs, and
   other agents' work in progress.
6. Never use `git reset --hard`, forced checkout, or similar destructive commands on
   a shared worktree without explicit user instructions and authorization.
7. **The lead agent owns commits.** Subagents investigate, implement, and verify. They
   must not stage, commit, amend, or rewrite history unless the lead explicitly grants
   independent commit authority. The lead integrates and verifies before committing.
8. Before committing, run `git status --short`, `git diff --check`, and
   `git diff --cached --name-status` in order. Confirm the message, staged paths,
   tests, and log entry describe the same change.

## 6. Changing these conventions

- Explain the reason for adding, removing, or relaxing a rule. Update the development log
  and make a separate `docs:` or `chore:` commit. Keep [AGENTS.md](../AGENTS.md) in sync.
  If the two files conflict, reconcile them before other edits. Never default to the
  more permissive version.
- Record new long-term constraints explicitly requested by the user here. Keep one-off
  instructions and temporary diagnostic hypotheses out of the conventions.
