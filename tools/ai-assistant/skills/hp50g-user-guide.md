---
name: hp50g-user-guide
description: "Maintenance index for the 29 HP 50g summary sources, RPN notation and calculator controls."
whenToUse: "When maintaining the chapter Markdown under tools/ai-assistant/skills/ or looking up a topic."
---
# Maintaining the HP 50g chapter summaries

The [summary builder](../knowledge-base/build.mjs) reads `hp50g-chNN-*.md` and writes
`knowledge-base/hp50g.sqlite`. This index is for contributors. The builder excludes it,
so editing the index alone does not require rebuilding the database.

Use the [chapter list](#chapter-sources) to locate an operation. For example, chapter 10
covers matrix entry, chapter 11 covers matrix operations and chapter 28 covers printing.
Each English chapter in `en/` shares a name and line ranges with its indexed Chinese
source. Preserve key names, formulas and literal readbacks. Flag discrepancies next
to a verified correction. These chapters describe calculator operations for people
using the bridge. They do not grant the assistant permission to operate a device.

## Update a chapter

For an English-only edit, change the file in `en/` and run the [chapter checks](../README.md#read-the-english-chapters-offline).
The SQLite builder reads only the top-level Chinese files. No rebuild is needed for
the index or an English companion.

For a change to the indexed source, update both editions.

1. Edit the numbered Markdown files. Check the procedure on the stated ROM revision
   and record the initial mode and observed result. If you add or remove a file,
   update this list and the [assistant guide](../README.md#bundled-summaries-and-optional-page-database).
2. Follow the [local build instructions](../README.md#bundled-summaries-and-optional-page-database).
   With Ollama and `qwen3-embedding:0.6b` available locally, run
   `node tools/ai-assistant/knowledge-base/build.mjs` from the repository root.
3. Check the changed topic with the [summary search CLI](../README.md#search-the-summary-and-page-databases-from-the-command-line).
   Confirm the source path and line range. Commit the updated chapter and database together.

The [assistant's original-text search](../README.md#how-the-assistant-retrieves-original-passages)
uses a separate local database. A match in a chapter summary does not establish what
the original PDF says. For the current model, authorization and device flow, see the
[request lifecycle](../../../docs/AI_AGENT_ARCHITECTURE.md#request-lifecycle).

## Interpreting key examples

In RPN mode, enter the operands before the operator. For example, `12 × 34` uses
`one two enter three four multiply`. Common tokens include `negate`, `decimal`,
`squareRoot`, `sine`, `leftShift` and `rightShift`. Check the case-sensitive list
from `get_capabilities` on the target calculator.

The six soft keys F1–F6 correspond to `soft1`–`soft6`. In a text dump, `[空]` marks
an empty position. Keep that position so later labels stay aligned. `[未识别]`
marks an unread label. Inspect the actual screen before assigning a function.

A chord such as `leftShift+down` (printed as `„˜`) means to hold the modifier while
pressing the other key. The chapter notation `„X` and `…X` uses the left and right
Shift keys respectively. In a direct bridge test, hold `leftShift` with
`hold_key`, send `down` through `press_keys`, then release `leftShift`. Release a
held key even if the operation fails. A single `alpha` tap normally toggles its
state. Verify the annunciator before continuing.

## Checking a procedure on an isolated calculator

Use the [MCP bridge](../../packages/mac50g-mcp/README.md) for low-level checks.
These are host capabilities. The built-in assistant submits approved sequences via
`execute_sequence` and keeps lock tokens outside the model.

| Goal | Check |
| --- | --- |
| Confirm the starting state | `get_capabilities` lists the tools, key names and LCD size. `get_status` reports power, ROM and execution state. |
| Send input | `press_keys` takes `keys`, `intervalMs` and `holdMs`. `hold_key` takes `key` and `down` for a press or release. |
| Check the screen | `read_display_text` reports the header, display area and six soft keys. Use `read_display` for the actual LCD frame when text is ambiguous. |
| Check the result | `read_stack` reads one RPL object, with level 1 at the top. `read_stack_snapshot` samples the stack, LCD and paper together. Check each component's availability. |
| Verify printing | Compare `read_printer` before and after the operation. Separate new bytes and graphics from earlier paper. |
| Stop a failed sequence | `cancel` releases held keys. Release any input lock with `unlock_input` and the original token. |

Read the screen after each group of keys and base the next step on that evidence.
Distinguish calculated expectations from values returned by the ROM. Check power,
pending input and the current menu before using `on` during recovery. Waking can
change state and requires the approval described in the
[execution rules](../../../docs/AI_AGENT_ARCHITECTURE.md#authorization-and-recovery).

## Chapter sources

The first 27 entries cover the guide chapters. The last two are project-specific notes.

| No. | English chapter | Indexed Chinese source |
| --- | --- | --- |
| 1 | [Getting started](en/hp50g-ch01-getting-started.md) | [`hp50g-ch01-getting-started.md`](hp50g-ch01-getting-started.md) |
| 2 | [Introducing the calculator](en/hp50g-ch02-introducing-calculator.md) | [`hp50g-ch02-introducing-calculator.md`](hp50g-ch02-introducing-calculator.md) |
| 3 | [Real number calculations](en/hp50g-ch03-real-numbers.md) | [`hp50g-ch03-real-numbers.md`](hp50g-ch03-real-numbers.md) |
| 4 | [Complex number calculations](en/hp50g-ch04-complex-numbers.md) | [`hp50g-ch04-complex-numbers.md`](hp50g-ch04-complex-numbers.md) |
| 5 | [Algebra and arithmetic](en/hp50g-ch05-algebraic-arithmetic.md) | [`hp50g-ch05-algebraic-arithmetic.md`](hp50g-ch05-algebraic-arithmetic.md) |
| 6 | [Solving a single equation](en/hp50g-ch06-single-equations.md) | [`hp50g-ch06-single-equations.md`](hp50g-ch06-single-equations.md) |
| 7 | [Solving systems of equations](en/hp50g-ch07-multiple-equations.md) | [`hp50g-ch07-multiple-equations.md`](hp50g-ch07-multiple-equations.md) |
| 8 | [Lists](en/hp50g-ch08-lists.md) | [`hp50g-ch08-lists.md`](hp50g-ch08-lists.md) |
| 9 | [Vectors](en/hp50g-ch09-vectors.md) | [`hp50g-ch09-vectors.md`](hp50g-ch09-vectors.md) |
| 10 | [Creating and manipulating matrices](en/hp50g-ch10-matrices.md) | [`hp50g-ch10-matrices.md`](hp50g-ch10-matrices.md) |
| 11 | [Matrix operations and linear algebra](en/hp50g-ch11-matrix-linear-algebra.md) | [`hp50g-ch11-matrix-linear-algebra.md`](hp50g-ch11-matrix-linear-algebra.md) |
| 12 | [Graphics](en/hp50g-ch12-graphics.md) | [`hp50g-ch12-graphics.md`](hp50g-ch12-graphics.md) |
| 13 | [Calculus](en/hp50g-ch13-calculus.md) | [`hp50g-ch13-calculus.md`](hp50g-ch13-calculus.md) |
| 14 | [Multivariate calculus](en/hp50g-ch14-multivariate-calculus.md) | [`hp50g-ch14-multivariate-calculus.md`](hp50g-ch14-multivariate-calculus.md) |
| 15 | [Vector analysis](en/hp50g-ch15-vector-analysis.md) | [`hp50g-ch15-vector-analysis.md`](hp50g-ch15-vector-analysis.md) |
| 16 | [Differential equations](en/hp50g-ch16-differential-equations.md) | [`hp50g-ch16-differential-equations.md`](hp50g-ch16-differential-equations.md) |
| 17 | [Probability](en/hp50g-ch17-probability.md) | [`hp50g-ch17-probability.md`](hp50g-ch17-probability.md) |
| 18 | [Statistics](en/hp50g-ch18-statistics.md) | [`hp50g-ch18-statistics.md`](hp50g-ch18-statistics.md) |
| 19 | [Numbers in different bases](en/hp50g-ch19-number-bases.md) | [`hp50g-ch19-number-bases.md`](hp50g-ch19-number-bases.md) |
| 20 | [Custom menus and keyboard settings](en/hp50g-ch20-customize-menus-keyboard.md) | [`hp50g-ch20-customize-menus-keyboard.md`](hp50g-ch20-customize-menus-keyboard.md) |
| 21 | [User RPL programming](en/hp50g-ch21-user-rpl-programming.md) | [`hp50g-ch21-user-rpl-programming.md`](hp50g-ch21-user-rpl-programming.md) |
| 22 | [Graphics programs](en/hp50g-ch22-graphics-programs.md) | [`hp50g-ch22-graphics-programs.md`](hp50g-ch22-graphics-programs.md) |
| 23 | [Character strings](en/hp50g-ch23-character-strings.md) | [`hp50g-ch23-character-strings.md`](hp50g-ch23-character-strings.md) |
| 24 | [Calculator objects and flags](en/hp50g-ch24-objects-flags.md) | [`hp50g-ch24-objects-flags.md`](hp50g-ch24-objects-flags.md) |
| 25 | [Date and time](en/hp50g-ch25-date-time.md) | [`hp50g-ch25-date-time.md`](hp50g-ch25-date-time.md) |
| 26 | [Memory management](en/hp50g-ch26-memory-management.md) | [`hp50g-ch26-memory-management.md`](hp50g-ch26-memory-management.md) |
| 27 | [Equation Library](en/hp50g-ch27-equation-library.md) | [`hp50g-ch27-equation-library.md`](hp50g-ch27-equation-library.md) |
| 28 | [Printing with the HP 82240B](en/hp50g-ch28-printing.md) | [`hp50g-ch28-printing.md`](hp50g-ch28-printing.md) |
| 29 | [The BEEP command and the calculator beeper](en/hp50g-ch29-beep-melody.md) | [`hp50g-ch29-beep-melody.md`](hp50g-ch29-beep-melody.md) |
