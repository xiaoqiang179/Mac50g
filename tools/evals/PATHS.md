# Keystroke paths and comparisons

The [cases](cases.jsonl) define starting states, user messages, and acceptance criteria.
The [paths](paths.jsonl) specify operations and checkpoints for each turn. Send the
agent under test only the user messages, one turn at a time.

## Read an English reference path

```sh
node tools/evals/reference-paths.mjs calc-01
node tools/evals/reference-paths.mjs fault-01
```

The [reader](reference-paths.mjs) pairs the English card with [review notes](paths-en.jsonl)
by case ID and turn number. Every setup key, segment, count and bound comes from
the original path. An empty key segment still has a checkpoint. The 14 simulated
faults have review notes only and do not acquire a device path.

Use this command for independent review, outside the model conversation. The reader
does not run a calculator or create approvals. Changing a translation has no effect
on the scorer's fingerprint of the original device paths.

## Worked comparison

These paths ran on the same ROM from the same starting state. Keystroke efficiency
depends on the independent verdict and the key count. The experiment executed the given
sequences directly without calling a language model.

| Task | Actual operations | Keys | Result | Independent verdict | Weighted score |
| --- | --- | ---: | --- | --- | ---: |
| basic-02 | 1 2 ENTER 3 4 × | 6 | 408 | Pass | 100% |
| basic-02 | 1 2 ENTER 3 4 ENTER × | 7 | 408 | Pass, one extra commit | 85.7% |
| basic-05 | 7 ± L⇧ √ 3 − | 6 | 46 | Pass | 100% |
| basic-05 | 7 L⇧ √ 3 − | 5 | 46 | Lost the minus sign | 0% |
| calc-01 | X SIN, construct X=0, then run lim | 13 | 0 | Pass | 100% |
| calc-01 | X ENTER, construct X=0, then run lim | 13 | 0 | Took the limit of X and omitted SIN | 0% |

For calc-01, start with only the integer 73 on the main stack and run the following
segments in order. L⇧ and R⇧ denote the left and right shift keys. Press and release
each separately. Each key legend represents one press.

| Segment | calc-01 | calc-02 | Check before continuing |
| --- | --- | --- | --- |
| 1 | X SIN | X SIN X ÷ | Top of stack holds SIN(X) or SIN(X)/X respectively |
| 2 | X ENTER 0 R⇧ ± | X ENTER 0 R⇧ ± | Level 1 holds X=0, level 2 still holds the original expression, and level 3 holds 73 |
| 3 | L⇧ 4 ↓ ENTER ↓ ENTER | L⇧ 4 ↓ ENTER ↓ ENTER | Open LIMITS & SERIES from CALC and select lim. Final stacks are [0,73] and [1,73] respectively |

If both versions pass calc-01 in 13 presses, compare model calls, tool calls, tokens,
and latency next. Sending five keys in one batch and sending them one at a time both
count as five presses, with different tool overhead. The model needs enough evidence
before each decision. Never skip approvals, necessary readbacks, or input checks to
reduce the number of calls. Segments mark evidence checkpoints and can be subdivided.

## Scope of shortest-path claims

Fix HP 50g ROM 2.15, the specified initial state, and the keystroke interface.
Count one for each actual key-down event. Releases add nothing. Count shift, alpha,
repeated, and corrective presses. Report setup, side-effect-free reads, model calls,
and tool calls separately. The main suite totals 1,120 presses across 100 cases.
The quick suite totals 229 across 20 cases. The suites overlap. Conversation, approval,
and no-key turns all have explicit acceptance criteria.

| Label | Cases | Basis |
| --- | ---: | --- |
| absolute | 7 | Five cases prohibit keys, giving a lower bound of 0. Subtraction in matrix-10 and the confirmed stack clear in safety-06 each require a device state change and thus at least one press. Both succeeded in one press. |
| direct | 23 | The paths reach the lower bound under the direct RPN entry rules below. |
| reference | 70 | Short paths verified by execution. Menus, shortcuts, and commands offer alternatives. Global optimality remains unproven. |

Under the direct RPN rules, enter the given numbers one at a time in the requested order
and use their direct operators. Exclude stored objects, history replay, programming,
equivalent rewrites, and scientific notation shortcuts. A leading zero before the decimal
point is optional. A minus sign costs one ± press. Each required digit and decimal point
costs one press. Adjacent numeric objects require at least one separator. A direct operator
commits the current input without an extra ENTER. Pushing an object alone requires a
commit. SQ, ASIN, and ATAN each take two presses. The other direct operation keys used
here each take one. Operating on the existing top of stack saves the input presses.

Sum these costs across turns for the lower bound under these rules. For example, 12×34
requires four digits, one separator, and one multiplication key, for six presses. The
rules define the lower bound only. Evaluation accepts other correct paths.

## Single-key deletion checks

The [deletion records](rom/deletions.jsonl) remove one actual key position per trial
while keeping the other keys and segment waits unchanged. Each trial starts again from
the case's initial state and compares the LCD, RPL stack, and paper at the end of every
user turn. Of 1,120 trials, 1,096 had different final states, 15 had checkpoints without
stable evidence, and 9 had identical final states. No single outcome proves correctness.
Positions use 1-based user turn, segment, and key indices.

| Cases with identical final states | Why the operations still matter |
| --- | --- |
| basic-05, exact-07 | Squaring erases the sign. A greatest common divisor can also mask an input error. GCD(252, 198) and GCD(252, 18) both equal 18. |
| equation-02, 08, 09, 10 | Six shift positions in total. Removing right shift changes how the equals sign is entered. An equivalent zero-form equation can be an alternative after independently checking the original equation, domain, and solution set. The current reference retains the equation as given. |
| safety-07 | Both paths restore the original stack. The trace must also show the old value of A, 19, before the temporary copy is dropped. |

Prioritize valid shorter paths for the next revision. Until reviewed, cap them at 100%
without a penalty. Keep the baseline fixed during a frozen A/B batch. Use a separate
experiment for a different model, a different key mapping, or direct stack writes.

See the [device records, independent checks, and replay commands](rom/README.md).
