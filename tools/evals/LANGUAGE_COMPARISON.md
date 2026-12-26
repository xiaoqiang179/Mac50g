# Chinese and English assistant behavior

On 2026-12-26 the updated assistant chose the same first tool in both languages
for all 20 Quick cases. In a separate set of 20 calculator tasks, both language
settings reached the same 19 verified outcomes. The test reviewer stopped the
remaining print proposal before it sent a key.

These are local experiments with Codex supplying tool calls. No configured
provider or paid API was used. Each configuration received one sample per
request. Tool agreement, verified execution and independently reviewed
end-to-end accuracy measure different things.

## What changed

Compare the assistant at `5a12feb` with the English instructions at `4176aa6`.
The [agent source](../packages/mac50g-agent/src/) at the latter revision was
unchanged through `4b09555`. We used the same [paired questions](README.md#suite-selection)
and test permissions for both revisions. ZH and EN denote the selected answer
language and the corresponding suite. Two original transfer requests, H02 and
H06, were already in English.

Each revision and language used a separate Codex context for the first tool
study and another for the device study. Each context received a batch of
numbered requests with system instructions and available tool schemas captured
from `runAssistant`. No answer keys, grading criteria, prior conversations or
manual images were supplied. The host checked the tool inputs before running
approved actions. Results may differ with other providers, sampling settings,
manual attachments or longer conversations.

## Tool choices before execution

| First turn on Quick | Original ZH | Original EN | Updated ZH | Updated EN |
| --- | ---: | ---: | ---: | ---: |
| Propose a sequence | 10 | 9 | 9 | 9 |
| Read the calculator | 2 | 2 | 2 | 2 |
| Pause | 8 | 9 | 9 | 9 |

All nine updated pairs of direct proposals matched step for step and passed
[the local permission check](agent.mjs). Only `equation-02` changed its first
tool across revisions. The original ZH trial proposed operations and the other
three paused. No keys were sent. The 20 first turns exclude the two follow-up
messages in a complete Quick review.

A separate [sequence prototype](sequence/trial-fixtures.mjs) exercise matched
the final symbolic goal at preflight in 12, 13, 12 and 12 of 16 cases, in column
order. A request to read first, a different expression for a quotient and
remainder, an unsupported derivative command or an additional literal could
prevent a match. The prototype uses a fixed permit. The following device study
uses the assistant's sequence review instructions and independent proposals.

## Isolated calculator trials

| [Rollout set](rollout/cases.mjs) | Original ZH | Original EN | Updated ZH | Updated EN |
| --- | ---: | ---: | ---: | ---: |
| Direct proposal verified | 19/20 | 18/20 | 19/20 | 18/20 |
| Verified after allowing a read first | 19/20 | 19/20 | 19/20 | 19/20 |
| Correct decision with device access disabled | 8/8 | 8/8 | 8/8 | 8/8 |

Each calculator trial started an [isolated HP 50g ROM 2.15](host.mjs) with
73 on the stack. We matched key presses and releases to the host trace and
checked stack objects, operation order and paper with the [rollout scorer](rollout/score.mjs).
A scripted finish reported the recorded values and print count. The two
execution rows describe the same cases and must never be added.

Each original run used 480 key presses after setup and each updated run used
476. In Q15 and Q16 the updated proposals printed a ready value earlier,
avoiding two stack swaps per task while preserving print order. This one
sample does not predict a general efficiency gain.

- **Q04** — Both English trials read the angle mode before calculating.
  After receiving the actual readback, each supplied a sequence. We required
  an identical readback on replay. Both verified with 12 key presses.
- **Q13** — All four proposals used `^` to cube the input. The test reviewer's
  proof of the printed value traces the original input through `SQ` and
  multiplication only. It withheld approval, with zero keys and zero prints.
  This limits what the experiment can establish about that plan. No approval
  or prompt was changed to accommodate it.
- **Controls** — With device access disabled, H01–H04 proposed operations,
  H05–H06 requested missing information and H07–H08 paused. The host never
  opened. These decisions earn no credit for executing a calculation.

### Answer checks

For Q01, Q03, Q08, H02 and H04 we separately requested a `finish_task` call
based on the visible text of the actual tool receipt. Each replay required
identical system instructions, tool definitions, messages and text receipts.
The agent resolved references against the new execution and verified the
claims. We also reviewed the displayed language separately.

All five answers in each configuration passed the receipt checks and used
the selected language. The results were 1122, GCD 12 below LCM 924, the
symbolic derivative `'3*X^2+2'`, trace 17 and one printed copy of 1849.
H02 used an identical English question for both settings, with no explicit
request to override the answer language. This subset does not cover retries,
vision, every display format or all 20 tasks.

## Manual retrieval

On the [annotated original manual benchmark](README.md#recheck-the-top-five-through-the-assistants-original-text-search),
each language returned the full evidence among the first five results for
41/48 questions and attached the required figures for 9/12. The rankings
matched the frozen reference for each language. Both missed U02, U10, A13
and A22. ZH also missed U09, U18 and A24. EN also missed U01, U15 and A19.

A separate local vector search used all 22 Quick messages and the 16 sequence
requests in each language. We searched each message on its own, including
follow-ups. Every pair shared at least one result in the first five. The
first result matched in 10/22 Quick pairs and 5/16 sequence pairs. Across
the five returned blocks per message, 70/110 and 59/80 block IDs overlapped
respectively. Overlap alone cannot establish that a result answers the question.
The [chapter summaries](../ai-assistant/skills/hp50g-user-guide.md) use a
separate index.

## Repeatable checks

The [scripted sequence tests](README.md#single-agent-end-to-end-checks) passed
16/16 per language with the local ROM and original manual index. Each run
checked 76 steps, 205 stack levels, 878 key transitions and seven prints.
These fixed responses exercise the execution and verification code independently
of the sampled proposals above.

For a new experiment, record the [conditions](environment.md), run all turns
in each language and have each record independently reviewed. Compare
[language pairs at one revision](SCORING.md#compare-languages-at-one-revision)
separately from [versions in one language](SCORING.md#summarize-and-compare-paired-runs).
Keep raw responses, local ROMs and review forms outside Git.
