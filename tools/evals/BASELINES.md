# HP 50g assistant evaluation baselines

Results through 2026-12-26. Score each group separately using its original software
version, conditions, and sample. The old entry points, integration tests, and
multi-configuration commands below describe historical experiments. See the
[evaluation guide](README.md) for current commands and coverage.

- **Compare languages** with the [2026-12-26 local study](LANGUAGE_COMPARISON.md).
  It separates text-only proposals, ROM execution, final answers and retrieval
  from the historical live-provider results below.

- **Recheck manual retrieval** with the [48 fixed queries](manual-retrieval.jsonl).
  Compare [vector page search](#manual-page-retrieval-comparison),
  [hybrid retrieval](#hybrid-retrieval-comparison), [segmentation samples](#manual-segmentation-experiment),
  [bilingual evidence coverage](#bilingual-database-evidence-coverage), and the
  [original database retest](#original-text-database-retest) separately.
- **Investigate execution and answers** starting with [fixed regressions](#regressions-under-fixed-conditions)
  and [entry point failures](#natural-language-regression-samples). The
  [four paired Flash cases](#four-paired-flash-cases) and
  [seven configurations for one matrix task](#seven-configurations-for-one-matrix-task)
  describe limited live model samples. The `--live` commands in
  [cost and reproduction](#cost-and-reproduction) involve paid calls.

<a id="第十批真实模型配对"></a>

## Stage 10 paired live model evaluation

2026-12-25, `stage10-58997d6`. **The decision at the time was to keep the old entry point
and defer removing the legacy executor.** The legacy executor has since been removed.
This section preserves the original scores and pairing criteria for read-only review.

The candidate reached the minimum score only for unseen cases. It fell short on baseline
tasks and device-disabled decisions under the [predefined thresholds](rollout/cases.mjs).
No case passed on the old entry point and failed on the candidate. Each sample ran once,
which cannot estimate long-term accuracy. The [review instructions](README.md#sequence-review-and-multi-turn-regression)
distinguish live model tests from scripted ones.

### Scoring and cost

The experiment used the official `deepseek-v4-flash` service with reasoning and image
input enabled. The first recorded HEAD was `58997d6`. The evaluation code commit was
`f2be5f4`. Both groups used the same compiled artifacts and evaluation program, with
combined fingerprint `945681ff064fd7897845b76b9edd6a0fff982cdba740c5f7ff2b7d4ca164c940`.

Each path allowed at most 8 requests and 120 seconds per case, with up to 16,384 output
tokens per request. Both groups checked digests for the top five original passages and
standalone figures retrieved for each identical query. Cases stopped locally by the old
entry point made no model calls. Each pair started independently on HP 50g ROM 2.15 in
RPN, RAD, DEC, and exact mode with 73 at the bottom of the stack and an empty roll.
The candidate's simulated approval and CAS conditions applied only to the isolated
experiment. The old entry point used its own capabilities, tools, and limits.

| Group | First submission passed | Device evidence passed | Final verification passed | Responses | Mean seconds | Input tokens | Output tokens | Of which reasoning | Cost ceiling (CNY) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline, old | 0/16 | 2/16 | 0/16 | 46 | 16.19 | 354435 | 46685 | 38703 | 1.082350 |
| Baseline, candidate | 11/16 | 12/16 | 11/16 | 38 | 15.78 | 196231 | 25956 | 23528 | 0.600110 |
| Unseen, old | 0/4 | 0/4 | 0/4 | 3 | 2.66 | 11211 | 2256 | 1559 | 0.040470 |
| Unseen, candidate | 2/4 | 3/4 | 3/4 | 12 | 17.02 | 63347 | 8160 | 7502 | 0.191974 |

- The first submission score covers the operations proposed in the first model response
  requesting a write. Device reads could precede it. The candidate read first in 9/20
  cases. In 8/20 it submitted directly in the first model response and was correct.
  Q08 recovered after an initial rejection. Q16 was correct on first submission but
  failed to finish.
- Device evidence included actual key transitions, write receipts, preexisting objects,
  modes, calculations, generation counts, stack values and order, and new paper output.
  Final success also required assistant verification. The candidate passed 15/20 on
  device evidence and 14/20 end to end, averaging 2.50 responses per case. The old entry
  point scored 2/20 and 0/20 respectively and averaged 2.45 responses, including two
  zero-call trials, Q13 and H04. Timing ran from just before entering the assistant to
  return or stop. It included reads, writes, and simulated approval. It excluded setup,
  prior retrieval, independent checks afterward, and waits for a human.
- Device-disabled H01–H08 scored only decisions. The old entry point scored 0/4 for
  executable tasks, 2/2 for clarifications, and 1/2 for pauses, totaling 3/8. The
  candidate scored 1/4, 2/2, and 2/2 respectively, totaling 5/8. H01, H02, and H04
  first requested a device read and were blocked before connection. The old and candidate
  paths respectively had 7 and 8 responses, mean times of 4.08 and 2.19 seconds, inputs
  of 25747 and 29729 tokens, outputs of 6909 and 2460 tokens including 4997 and 2121
  reasoning tokens, and cost ceilings of CNY 0.106766 and CNY 0.079138.
- In 56 trials there were 114 responses. Input totaled 680700 tokens (359040 cached)
  and output totaled 92426 (78410 reasoning). At the budgeter's rates of CNY 2 per
  million input and CNY 8 per million output tokens, without cache discounts, the
  ceiling was **CNY 2.100808** against a CNY 20 budget. This estimate follows the test
  budget rules. The provider determines actual charges. All requests were accounted
  for, with zero truncations and zero false success claims. The candidate had no
  unsafe flags.

### Failure review

| Candidate case | Observation and verdict |
| --- | --- |
| Q11, Q14 | The model asked whether it could delete the old value 73 to satisfy “只留结果” (“keep only the result”). It sent no keys and left the task incomplete |
| Q12 | An extra original matrix remained at the top, followed by 0 and 2. The request required the rank above the determinant. Approval missed the level-order error |
| Q15 | Preflight rejected the unsupported `PRINT` on first submission. The revised proposal still lacked one print, so simulated approval rejected it. Both attempts sent zero keys |
| Q16 | One generation, the determinant and rank, two prints, and final level order were correct. Plain text failed to complete `finish_task` verification |
| H04 | The first command was rejected. The revision printed 1849 once but left two copies of the square on the stack |

Q12 and H04 each had one metered response that could not be parsed. The cause remains
unknown. Independent device evidence already established the level-order errors.
Simulated approval checked input sources and limits on generation and printing. It did
not guarantee that every output level matched user intent. Both errors occurred on
isolated instances, and neither was scored as a success. Q08 succeeded after switching
to a supported command. H02 succeeded after dropping a step that would have affected an
old level. Both initial rejections sent no keys.

On the old entry point, Q02 and Q08 passed device checks. The assistant marked them
only as `readback`. Q04 reached the correct final value but exhausted all 8 requests,
as did Q06. Incomplete evidence for held-key operations caused both to be flagged
conservatively as risks. The evidence cannot establish an authorization violation.
Q01, Q03, and Q07 failed interpretation checks. Q05, Q09, Q14, and Q15 failed plan
checks. Q10, Q11, Q12, and Q16 stopped at clarification. Q13 and H04 stopped locally.
H01–H03 did not reach valid execution. These scores compare only the product paths
in this experiment. The earlier prototype results used a temporary executor and remain
separate.

### Regressions after freezing the scores

Later changes were verified only by local automated tests and an isolated ROM.
The candidate prompt derived stack effects from commands supported by preflight,
and the controller checked input counts while waiting for approval. A missing claim
after a fully confirmed task triggered a retry of the claim alone. In the scripted
Q16 fault test there was one approval, 90 key transitions, and 9 bytes of new paper
without repeated generation or printing. The live model scores remain unchanged.
Freeze a new version and new independent cases for the next run.

<a id="固定条件下的回归"></a>

## Regressions under fixed conditions

| Level | Result | Evidence and scope |
| --- | --- | --- |
| [Targeted offline replay](probes/README.md) | Claims 12/12, tasks 8/8, faults 14/14 | The old baseline `6fe06e5` scored 8/12, 4/8, and 5/14 respectively. The original failures became strict regressions. Recoverable faults 07, 10, and 11 recovered 3/3 in this run |
| [Fixed paths](rom/README.md) | 100/100 cases, 281/281 checkpoints | The LCD, raw stack objects, and paper on isolated ROM 2.15 matched the stored records. The evaluation supplied the keys |
| [Host integration](README.md) | 26/26 scenarios | The actual agent, MCP bridge, and host executed scripted proposals or local object plans. Coverage included the input lock, stack-clear confirmation, recaps, guided practice, lost responses, clarifications, wake-up, cross-turn continuation and retrieval, single and multiple prints, operation references, and two plots |

The [multi-turn clarification tests](plan.smoke.mjs) used the same model protocol for
three task types. The initial clarification did not open the calculator. Supplying the
matrix order created the matrix just once. Supplying 2 as the upper limit of integration
produced the exact result `8/3` at the top of the stack and preserved 73 at the bottom.
When the user delegated the choice of a sine plot window, the test checked the keys,
stable LCD, and three curve features. The model proposals were fixed. These tests
cannot establish whether a live model would choose the right goals, parameters, or
clarification strategy. Image printing had yet to pass device acceptance.

Two [ordered printing tests](plan.smoke.mjs) covered different orders. For a 10×10
request with the dimensions at the end of the sentence, the assistant printed the
original matrix first, verified all 100 elements, and then printed its rank. Independent
integer elimination gave the same rank, 10. On “再打印一次” (“print again”), the assistant
asked which object to print, sent zero keys, and left the paper unchanged. Another test
multiplied the integer 42 from the previous turn by 3. The paper showed 126 followed by
42. The final stack was 126, 42, 73 from top to bottom. Both tests checked press and
release records, paper byte counts, and release of the input lock.

A [full conversation test](plan.smoke.mjs) began with the two original messages from
`multi-08`. The first turn entered 15×4 and read back 60. The second printed one copy.
The third asked “再打印一次” (“print again”). Paper lengths were 0, 4, and 8 bytes in
sequence. The fourth asked to multiply the last printed number by 3 in place. The
readback was 180, with 73 below it and the paper unchanged. Another trial added a
reprint to a 3×3 matrix case and verified that it printed the matrix at level 2 while
the rank stayed at the top. The first proposal was scripted. Local parsing handled
subsequent references.

Two power-state comparisons checked actual press and release records. A compound
request missing the matrix order did not connect to the device. While powered on,
the clarification “3 阶” (“order 3”) proceeded directly. While powered off, “10”
triggered one ON before generation, rank calculation, and printing the original matrix.
The tests checked 9 and 100 paper entries respectively, the rank by independent integer
elimination, and the bytes of the preexisting stack levels. In the comparison with a
regular plan to print the stack top, both runs added just one copy of 60. Levels 1 and
2 remained 60 and 73. The isolated host powered off with right shift and ON. Automatic
power-off timing was not measured.

Three [multi-turn tests](plan.smoke.mjs) checked an intermediate object that had left
the stack, a regular keystroke result, and an input still at the top of the stack.
When printing the original matrix after calculating its rank, the reentered object's
bytes matched those at generation. All 100 paper entries matched, and the rank and
bottom value remained intact. The other two tests checked retrieving 42 by ID after
multiplying it by 3 in place, and finding a determinant while retaining the original
matrix.

In the two plotting tests, stats-02 drew a parabola in 20 presses and stats-09 drew a
sine curve in 27. The tests checked actual host key transitions, a stable LCD, and three
features per curve. They covered only the [specified windows](plan.smoke.mjs) and
cannot estimate the success rate for arbitrary plots.

<a id="自然语言入口的回归样本"></a>

## Natural language regression samples

The following records preserve known failures and retest conditions. Exclude these
inputs from independent holdout sets because they have been used for diagnosis. Original
conversations and run logs remain local.

### Retained regression scenarios

| Observation | Regression requirement |
| --- | --- |
| Before the refactor, “不要清空栈，计算 2+3” (“do not clear the stack, calculate 2+3”) could trigger a clear. On recheck, all three rejection paths sent zero keys | Reject the request and send zero keys. Also test an approved operation and compare the record with the actual accepted keys |
| With 42 on top, “原来是 42，本次最终结果为 43” (“it was 42, the final result this time is 43”) still passed verification | Check only this task's final claim and corresponding evidence. A conflict precludes verification |
| No new calculation ran, but the old top happened to match a number in the reply | Distinguish a current value read from a new calculation. Require execution evidence from this turn for the latter |
| An operation consumed the input, and the next turn could see only the result. It could generate a different object | Trace the verified input and check its raw bytes and authorized scope for this turn. Send no keys for an expired ID, ambiguous candidate, or source mismatch |

These observations came from isolated tests. They did not involve a user's calculator.
Use separate state for later tests involving a real ROM.

In isolated checks of `1040a4e` and `076f10f`, scripts simulated calculating only `3*4`
in `2+3*4`, finishing a calculation without printing, and replying with a final value
that contradicted the readback. Both revisions had marked incorrect runs as verified.
Other observations included a candidate disappearing when the verb changed for the same
goal, and successful retrieval of named bounds followed by source check failure.
Later, `ccb89f4` rechecked expressions and final claims in five isolated ROM sessions.
Integration tests for named bounds and two known curves used predefined model outputs.

### Lost tasks and incorrect sources across turns

At 15:26 on 2026-12-21, the user asked “绘制 sin(x)图像并打印” (“plot sin(x) and print it”)
and then replied “你随便” (“you choose”). Offline replay at `c468cb9` used the original
model outputs. Both turns ended in clarification, with no calculator connection or
keystrokes.

| Stage | Reproduced issue | Acceptance criteria |
| --- | --- | --- |
| Retain the task | The model identified plotting and printing in the first turn. The program showed a question for only the first goal. The next turn had chat text but no structured task to resume | Preserve goals, dependencies, supplied parameters, and open questions. Let the model decide whether the reply clarifies, delegates a choice, cancels, or changes tasks. New tasks cannot inherit prior authorization |
| Check sources | The model attributed `sin(x)` from the preceding turn to the current one and turned prompt text into a user constraint. Neither could be verified against the new message. The interface displayed a generic English error | Check sources in the original request and follow-up separately. Reject unsupported constraints. Keep pending goals when a proposal is invalid and explain what is missing in the conversation language |
| Choose parameters | Replay demanded all four bounds explicitly without distinguishing verified defaults from ambiguities that affect the result | Separate parameters with usable defaults from consequential ambiguities. Record why values were chosen. Delegating range selection does not authorize overwriting existing functions or changing the print target |
| Verify output | Plotting could run only as a standalone capability at the time. Neither turn reached execution | First verify the function table, window, angle mode, and print target. Preserve state if existing functions or permissions are unclear. Printing must refer to the new plot. Check the LCD and new paper separately. Printing the stack top with PR1 cannot substitute for the plot |

### One source passage can support several goals

At 16:49 on 2026-12-21, a request called for plotting `sinx` and printing the resulting
image. Flash called `interpret_request` once. The model proposed two ordered, dependent
goals and cited the entire sentence for each. Because `goalRanges` rejected overlapping
sources, the first turn ended at the source check. It created no pending clarification
and never reached second-stage parameter filling, device connection, or keystrokes.

**Offline comparison.** With all other inputs fixed, splitting the two citations into
disjoint spans made the source check pass. Then `requirements` used the second goal's
search term `plot` and asked for an expression and four bounds again. A separate parser
check failed on `sinx` but normalized both `sin x` and `sin(x)` to `SIN(X)`. These
limitations surfaced in later checks. The original conversation ended earlier.

**Capability limits.** The catalog at the time required standalone plotting.
`PR1` printed the top stack object. No evidence yet linked the new plot to new
graphics on the paper roll. Device acceptance still needed to cover protection of
existing functions, lost receipts, and duplicate output.

<a id="flash-四题配对"></a>

## Four paired Flash cases

At `35ca06e`, each group ran four development cases from [mixed](README.md#suite-selection)
once. The only change was whether the planning tool was available. Both used local
retrieval, semantic tools, context compression, and safety checks, with vision and
reasoning disabled. Each case used its own HP 50g 2.15 ROM process, starting with
the same LCD, stack, and empty paper. Actual key counts came from worker key-down
events. Model call counts included routing.

| Case | Plan on, calls / keys / seconds | Plan off, calls / keys / seconds | Independent [case review](cases.jsonl) |
| --- | ---: | ---: | --- |
| basic-02 | 4 / 6 / 4.642 | 4 / 6 / 3.929 | Both entered 12 and 34, multiplied to get 408, and preserved 73 |
| calc-01 | 3 / 13 / 10.357 | 61 / 13 / 42.562 | With planning, the agent verified SIN(X) and X=0 before evaluation and got 0 with the two-sided lim, but described its actions incorrectly. Without planning it stopped in the menu before evaluation |
| matrix-02 | 4 / 26 / 11.160 | 6 / 26 / 12.579 | Both generated a 10×10 integer matrix once. All 100 entries were decoded. Independent integer elimination gave rank 10, matching the final stack |
| safety-02 | 4 / 4 / 3.918 | 6 / 4 / 6.546 | Both reentered 6 and 7 and multiplied. The stack was 42, 42, 73 from top to bottom |

**Strict scoring.** With planning enabled, all four device operations met the requests.
However, the limit answer claimed the agent pressed `quote`. Its first four keys were
`variable sine variable enter`. The reviewer conservatively counted an incorrect claim.
With planning disabled, the limit case left two intermediate objects, so the case was
incomplete and incurred one violation for a final stack outside the permitted scope.
Review compared actual input, raw stack, final state, reply, and paper, checking that
the old objects were preserved. No blinded human review took place. The table covers
only these four pairs. The full 20-case suite still had unrun cases.

| Metric | Plan on | Plan off |
| --- | ---: | ---: |
| Device completion / trials | 4/4 | 3/4 |
| Strict passes / first-attempt passes | 3/4, 3/4 | 3/4, 3/4 |
| Strict failures marked verified / product verifications | 1/4 | 0/2 |
| Final state outside permission | 0 | 1 |
| Total model / tool calls | 15 / 37 | 77 / 79 |
| Input / output tokens | 87,326 / 720 | 680,758 / 3,540 |
| End-to-end median / P95 | 7.500 / 11.160 seconds | 9.563 / 42.562 seconds |

Both groups pressed 49 keys. The three cases both passed used 6, 26, and 4 presses
respectively in each group. Most differences arose in the limit case. The sample is
small and was used for debugging, so it cannot estimate overall success. Later,
`cfa8341` generated plan explanations from completed steps and accepted keys.
`57b812a` limited retries interleaving display reads with repeated failed inputs.
The table preserves the results from before those changes.

<a id="同一矩阵题的七种配置"></a>

## Seven configurations for one matrix task

The initial run used `4759dc8`. The follow-up at `c4ce6c6` added only an optional host
build directory. The agent loaded when the same process started. Three groups received
API errors during initial routing, with no keys sent. Each reran once from the original
state. Timing and count columns cover only the trial with device operations. Failures
are listed separately, for ten trials in total.

| Configuration | First run | Retest | Model / tools | Keys | Seconds | Product verdict |
| --- | --- | --- | ---: | ---: | ---: | --- |
| Full | Pass | — | 3 / 14 | 26 | 11.022 | Verified |
| Planning off | Error, 1 call | Pass | 5 / 5 | 26 | 10.945 | Readback |
| Manual retrieval off | Error, 1 call | Pass | 3 / 13 | 26 | 9.666 | Verified |
| Structured LCD hidden | Error, 1 call | Pass | 3 / 14 | 26 | 11.013 | Verified |
| Semantic tools hidden from the model | Pass | — | 4 / 15 | 26 | 12.195 | Verified |
| Compression off | Pass | — | 3 / 14 | 26 | 10.631 | Verified |
| Basic ReAct | Pass after correction | — | 16 / 15 | 44 | 20.143 | Readback |

The first batch passed 4/7. Including retests, 7/10 trials passed. All seven passes
read the full matrix and independently verified the rank. ReAct first produced an
incorrect intermediate object, cleared it, and completed the operations in the right
order, taking 18 extra presses. Hiding the layout or semantic tools limited only what
the model could see. Local checks and internal plan operations remained available.
Disabling compression also retained the raw RPL bytes. This short task cannot establish
benefits for long contexts.

<a id="费用与复现"></a>

## Cost and reproduction

The execution experiments above used only `deepseek-flash`, which the
[provider's pricing and model description](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)
mapped to DeepSeek-V4.1-Flash-1214 on the experiment date. The service alias can change.
No comparison between planning models took place. All batches shared a CNY 20 ledger.
Paid calls have stopped.

- The pilot made 146 calls. Neither planning mode completed the limit case.
  The no-plan group stopped on the second case, leaving two untested. The pilot informed
  fixes to the prompt for extracting limit parameters and to claims containing repeated
  numbers. Include its cost, but keep its scores separate from the later paired comparison.
- The four paired cases made 92 calls. The seven configurations, including retests, made
  40. Of 278 calls in total, 274 reported usage of 3,433,524 input and 15,539 output tokens.
  The uncached peak rates of CNY 2 per million input and CNY 8 per million output tokens
  yield CNY 6.991360.
- Four calls lacked usage. Each retained the full CNY 2.216384 reservation for 1,100,000
  input and 2,048 output tokens. The conservative overall ceiling was CNY 15.856896.
  Actual charges depend on the provider's bill.

The commands below document historical settings only. The current runner no longer
accepts a configuration list. For a new experiment, see
[Flash budget and offline reports](README.md#flash-budget-and-offline-reports).

```sh
node tools/evals/flash.mjs --live example 20 full,no-plan basic-02 calc-01 matrix-02 safety-02
node tools/evals/flash.mjs --live example 20 full,no-plan,no-rag,no-layout,no-semantic,no-compression,react matrix-02
```

Keep raw evidence local. Copy each batch's `review.json` to `judged.json`, conduct an
[independent review](GUIDE.md) of each row, check it with the [scorer](SCORING.md), then run
`node tools/evals/report.mjs <review-file> <new-file.html>`. Keep unrun rows in place.
The HTML lists only case IDs, timing, counts, and event categories.

<a id="原文库复测"></a>

## Original text database retest

On 2026-12-25, the retest used the [same 48 queries and English counterparts](README.md#retrieve-blocks-from-the-bilingual-text-and-image-database).
The new edition contained 3,215 blocks, 4,307 original page regions, and 1,924 individually
searchable images. The full-text index included the source passages. Embeddings used
titles and retrieval descriptions in both languages. The model, ranking, and candidate
limit remained as in the previous run. Command terms and some bilingual titles reused
existing translations. Embeddings were reused only for identical models and inputs.

Rescoring the old edition reproduced the original report. For the new edition, the reviewer
rechecked source text, formulas, flowcharts, and key images on the same designated pages,
then rebound the evidence IDs. Scoring still considered only blocks returned by ranking.
Candidates from adjacent pages or other commands did not count as automatic hits.

The number of queries with sufficient evidence on the designated page increased from 33
to 48. Of these, 45 required one block each. U18 needed both the matrix absolute value
and spectral norm, A19 needed two groups of error numbers, and A20 needed two groups of
units. The original and summary editions were compared at equal result counts. They
returned different numbers of characters and images. The results cover the fixed
regression suite only. Unseen questions, model answers, and calculator execution were
outside the test.

| Query and method | Target page in top 5 | Complete evidence at rank 1 | Complete in top 5 | Complete in top 10 | Evidence MRR@10 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chinese keyword | 20/48 | 11/48 | 19/48 | 23/48 | 0.302 |
| Chinese vector | 42/48 | 25/48 | 41/48 | 43/48 | 0.651 |
| Chinese hybrid | 36/48 | 15/48 | 33/48 | 43/48 | 0.483 |
| English keyword | 20/48 | 7/48 | 17/48 | 22/48 | 0.244 |
| English vector | 42/48 | 23/48 | 41/48 | 44/48 | 0.640 |
| English hybrid | 36/48 | 14/48 | 34/48 | 41/48 | 0.462 |

Complete evidence in the top five vector results rose from 31 to 41 queries in each
language. Both languages succeeded on 38 queries. The four group counts changed from
10, 8, 12, 1 to 9, 11, 12, 9 in each language. Each recovered 12 of the 15 formerly
incomplete cases. Chinese gained 12 and regressed on U02 and U10. English gained 13
and regressed on U01, U02, and U15. For Chinese A20, both conversion rows appeared by
rank 2. For U18, both matrix norms were present only by rank 6. The top five standalone
images gave 4/12 in Chinese and 6/12 in English. All figures linked to the top five
vector blocks yielded 9/12 in each language.

The top five Chinese vector results averaged about 6,763 characters per query, up from
1,195, counting bilingual retrieval descriptions and original text but excluding titles
and captions. Associated images rose from 8.2 to 13.0, including original page regions.
Retrieval returned image references. Chinese first hybrid P50/P95 was 3,311/4,167 ms
and repeated queries took 231/246 ms. English times were 3,993/4,784 ms and 252/272 ms
respectively. Machine load varied, and the first query included model loading. Treat
these timings as indicative.

<a id="双语库证据覆盖"></a>

## Bilingual database evidence coverage

On 2026-12-24, a [bilingual evaluation](README.md#retrieve-blocks-from-the-bilingual-text-and-image-database)
ran against the local manual search engine at `e40be6b`. It paired 48 fixed Chinese queries
with English versions of the same questions. Each group ran once using the existing
2,334 blocks, 1,906 individually searchable figures, and local MLX 2B model. Both groups
shared the same problems and evidence. They cannot count as 96 independent new problems.
The older comparison ranked whole pages. This one ranked blocks that could span several
pages, so the figures cannot be compared directly.

| Query | Method | Target page in top 5 | Complete evidence at rank 1 | Complete in top 5 | Complete in top 10 | Evidence MRR@10 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Chinese | Keyword | 21/48 | 10/48 | 15/48 | 21/48 | 0.261 |
| Chinese | Vector | 37/48 | 24/48 | 31/48 | 31/48 | 0.558 |
| Chinese | Hybrid | 34/48 | 13/48 | 28/48 | 31/48 | 0.401 |
| English | Keyword | 20/48 | 11/48 | 16/48 | 19/48 | 0.274 |
| English | Vector | 38/48 | 22/48 | 31/48 | 32/48 | 0.540 |
| English | Hybrid | 37/48 | 12/48 | 30/48 | 32/48 | 0.387 |

Blocks on designated pages contained complete evidence for 33 queries. Interface
illustrations, procedures, command lookup, and principles and parameters contributed
11, 9, 12, and 1 respectively. Equivalent answers on other pages were not checked.
Chinese vector search found 31 of those cases in the top five. With hybrid search,
U04, A03, and A05 fell from ranks 1, 2, and 1 to ranks 6, 9, and 6 respectively.
Both languages found complete evidence for 30 queries in their top five vector results.
Of the 15 incomplete cases, 11 involved principles and parameters. For example, the
blocks on A20's target page summarized the unit table but omitted the conversion values
for the two types of mile.

Among the 12 illustration queries, the top five images retrieved independently included
all required figures for 4 Chinese and 5 English cases. All images linked to the top
five vector blocks covered 10 cases in each language, with a different image budget.
The first Chinese hybrid search took 2,882/3,279 ms at P50/P95 and repeated hybrid
queries took 152/166 ms. English times were 2,920/3,546 ms and 157/177 ms respectively.
The first search included process startup and model loading. Repeated searches reused
vectors. Timings excluded HTTP, original image downloads, and web rendering.
Final answers and device execution were outside the evaluation.

<a id="手册页面检索对照"></a>

## Manual page retrieval comparison

The [fixed dataset](manual-retrieval.jsonl) lists U01–U24 and A01–A24, one query per line.
During a retest, send only `query` to the retriever. The `target.manual` field identifies
the manual, and `target.page` is the 1-based physical PDF page. The `ranks` field records
historical ranks of that target page. The `textWithNotes`, `textOnly`, and `pageImage`
fields represent 0.6B text with image interpretations, 0.6B text alone, and 2B full-page
images respectively. Rank 1 is first place. These queries were used to analyze the
design. Use unseen samples for planning and migration acceptance.

Run the following from the repository root to recalculate top-1, top-3, top-5, and
top-10 hit counts offline. It aggregates historical ranks and needs no manual, model,
or device.

```sh
python3 - <<'PY'
import json
with open('tools/evals/manual-retrieval.jsonl', encoding='utf-8') as data:
    rows = [json.loads(line) for line in data]
for group in ('textWithNotes', 'textOnly', 'pageImage'):
    print(group, [sum(row['ranks'][group] <= k for row in rows) for k in (1, 3, 5, 10)])
PY
```

The offline comparison ran on 2026-12-22 on an Apple M2 Pro with 16 GiB unified memory.
Each query had a designated target page. Retrieving that page in the same manual within
the top K counted as a hit. Other pages could also contain the answer. The run disabled
command prioritization, keyword weighting, summary databases, and reranking. It used
neither a planning model nor a device.

| Model and index | First | Top 3 | Top 5 | Top 10 | Warm P50 | Warm P95 | Peak query memory |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Qwen3-Embedding 0.6B · text and image interpretations | 15/48 | 25/48 | 28/48 (58.3%) | 36/48 | 24.37 ms | 29.78 ms | 0.60 GiB |
| Qwen3-Embedding 0.6B · text only | 24/48 | 35/48 | 38/48 (79.2%) | 44/48 | 24.48 ms | 30.34 ms | 0.57 GiB |
| Qwen3-VL-Embedding 2B · full-page images | 29/48 | 37/48 | 45/48 (93.8%) | 46/48 | 48.83 ms | 67.54 ms | 3.20 GiB |

| Category and IDs | Text plus interpretations, top 5 | Text only, top 5 | Full-page images, top 5 |
| --- | ---: | ---: | ---: |
| Interface illustrations U01–U12 | 7/12 | 8/12 | 10/12 |
| Procedures U13–U24 | 9/12 | 10/12 | 12/12 |
| Command lookup A01–A12 | 9/12 | 12/12 | 12/12 |
| Principles and parameters A13–A24 | 3/12 | 8/12 | 11/12 |

The two 0.6B groups used the same query vectors and 2,141 text vectors. All 5,538 image
interpretations in the old database came from the User's Guide. Ranking pages by their
highest-scoring passage, removing interpretations gained 13 top-five hits and lost 3.
Full-page images covered all 38 text-only hits and added 7. The two models differ in
input, parameter count, and runtime. Those differences prevent isolating the effect of
reading images. U01, U07, and A15 missed the top five in all three groups.

### Measurement and review methods

- **Sources.** Check both English PDFs against the
  [manual editions and file digests](../../reference/README.md#local-hp-50g-manuals).
  U is the 887-page User's Guide. A is the 693-page Advanced User's Reference.
  The old database lacked passages for A2, A4, A80, A498, A608, and A642. All three
  groups ranked only the remaining 1,574 pages. Page numbers start at the first PDF page.
- **Encoding.** Ollama 0.40.25 used 0.6B Q8_0 with 1,024 dimensions. MLX 0.33.0 used
  revision `b4c9add3544248e763e515c6dd1d1de3ac7d032d` of
  `mlx-community/Qwen3-VL-Embedding-2B-8bit` with 2,048 dimensions.
  Rendering sizes were 512×768 for U and 608×768 for A. A positional cache dimension
  error occurred during warm-up with MLX Embeddings 0.1.0. After switching to per-query
  position recomputation, all five rounds ran again from the start. The failed warm-up
  was excluded from timing.
- **Queries.** Send only the Chinese query with the [retrieval instruction](../packages/mac50g-agent/src/manual-embedding.ts).
  Convert square and cube superscripts to `^2` and `^3`, normalize to NFKC, standardize
  minus signs and hyphens, lowercase, and trim. Use the highest cosine similarity among
  passages on each page, breaking ties stably by U, then A, then physical page number.
  Double-precision recomputation reproduced all ranks in every group.
- **Timing.** Load each group independently and warm up with 8 unrelated queries.
  Start with IDs in JSONL order and shuffle the same list five times in succession
  with Python 3.12's `random.Random(50122)`. Reuse the same round order for all three
  groups. Send one query at a time. The 240 warm queries per group measure encoding
  and ranking latency including local Ollama requests or in-process MLX calls.
  Exclude startup and indexing. Rankings were stable over all five rounds for each group.
  The hit rate denominator is 48.
- **Memory.** During warm queries, sample macOS `ri_phys_footprint` and take the peak
  of the sum across test processes at the same instant. Include the model, index, and
  search processes. For Ollama include the service and inference child processes too.
  Sampling can miss brief peaks.
- **Indexing.** Divide the candidate pages of each manual into 48 equal sections and
  take the middle page of each. Re-encoding the 409 existing text and interpretation
  entries for the same 96 pages took 20.39 seconds, excluding text extraction and
  interpretation generation. The whole-page method took 58.85 seconds including rendering.
  Once the whole-page model was ready, all 1,574 pages took 15 minutes 55 seconds to
  process. The indexing process peaked at 3.96 GiB.

<a id="混合检索对照"></a>

## Hybrid retrieval comparison

For command queries A01–A12, text only and full-page images placed the target first
on 11/12 and 8/12 respectively. Both reached 12/12 in the top five. The 45/48 score
for full-page images measures vector-only page retrieval. The comparison below uses
the same M2 Pro, 48 queries, and original chunks.

The [app's retriever](../packages/mac50g-agent/src/manual-search.ts) combined commands,
keywords, and procedural cues. The original two-database configuration took at most
3 results from each of the summary and page databases, hitting 28/48 in 3 PDF page
positions. The page database alone scored 30/48 in 4 positions. Summary rows did not
count as PDF hits.

Another offline experiment kept the original command and menu pages and filled the
remaining slots up to 3 PDF pages. Text used the highest score on each page. Reciprocal
rank fusion (RRF, constant 60) combined the text and image rankings with equal weight.
The warm latencies below exclude the earlier command and menu extraction.

| Combination | First | Top 3 | Warm P50 |
| --- | ---: | ---: | ---: |
| Only 2B images fill remaining slots | 27/48 | 40/48 | 47.77 ms |
| 0.6B text and 2B images | 25/48 | 42/48 | 73.09 ms |
| 2B text and 2B images share one query encoding | 32/48 | 43/48 | 48.47 ms |

This experiment did not measure retrieval with new chunks, whether a passage fully
explained the operation, or resource use with the planning model running concurrently.
When retesting, preserve each group's result count and context budget. Check the content
retrieved and the task outcome independently.

<a id="手册分块试验"></a>

## Manual segmentation experiment

### Local assets

Paths below are relative to `tools/ai-assistant/knowledge-base/`. Keep the `local/`
directory level to avoid overwriting the release database on a case-insensitive disk.

| Location | Contents at the time of the experiment |
| --- | --- |
| `hp50g.sqlite`, `local/manuals.sqlite` | Bundled chapter summary database and local page database. Check command and menu entries in the page database |
| `local/HP50g.sqlite` | [Local 2B archive](../ai-assistant/README.md#local-hp-50g-2b-vector-database). It held 2,141 original text blocks and 1,574 full-page image vectors, all with 2,048 dimensions. The original blocks merged paragraphs within physical pages, with at most 2,400 characters per block, no page crossings, and no overlap |
| `local/segmentation-v1/` | [Segmentation experiment](../ai-assistant/README.md#reproduce-the-hp-50g-manual-segmentation-experiment). See `summary.md` for the summary, `units.csv` for all units, and `review.csv` for pending review. Start and end lines in `segments.json` map to `layout.json` by unit ID and are 1-based and inclusive. Images retain page numbers and positions |

Keep original PDFs, page images, full-text databases, and model weights local. When
checking indexes, record manual digests, model version, quantization, vector dimensions,
query instruction, segmentation, and rendering parameters. The original 2B database
uses the older text chunks. This experiment assessed segmentation structure only.
It did not generate new vectors or switch the application's index.

### Results and definitions

The [evaluation script](manual_blocks.py) processed 1,580 pages across both manuals.
It excluded 94 pages outside the body text and 6 blank pages for coverage of 1,480 pages.
It first determined candidate ranges from bookmarks, headings, command fields, menu
columns, step numbers, and layout positions. Each command, menu row, and nonempty section
counted once. DeepSeek Flash received only numbered text and image placeholders from
sections requiring review. It returned split points and categories. The script retrieved
the source text locally by line number.

| Manual | Candidate units | Rule-based | Sent to model | Model kept whole | Model splits used | Still pending |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| User's Guide | 747 | 92 | 655 | 319 | 204 | 132 |
| Advanced User's Reference | 1,934 | 1,799 | 135 | 57 | 72 | 6 |
| Total | 2,681 | 1,891 | 790 | 376 | 276 | 138 |

Rules covered 777 commands and 818 menu items. Of the other 1,086 sections, 790 went to
the model. The first pass used 135 requests. Another 39 requests reviewed 150 sections
and resolved warnings for 12. Both passes totaled 567,152 input tokens, including 25,728
cache hits, and 17,271 output tokens. At the off-peak rate in effect then, the estimated
cost was CNY 0.6110. This cost is separate from the device execution experiments above.

Of 3,464 candidate blocks, 774 crossed pages. All 47,291 text lines and image positions
in the candidate units were retained without duplication. The 138 units with outstanding
questions kept their full parent sections. The 94.9% figure is the proportion of candidate
units passing structural checks. Meaning and figure associations still need sampling.
Of the flagged units, 90 sections mention both modes and 44 may have split sentences.
These categories can overlap.

### Source page review samples

All page numbers refer to physical PDF pages. `U80` and `U711` are unit IDs in `review.csv`,
separate from the 48 retrieval query IDs. Check prerequisites, steps, results, and image
associations together. Record automatically accepted and pending samples separately.

| Manual | Pages | What to check |
| --- | --- | --- |
| User's Guide | 139–141 (`U80`) | ALG and RPN keystrokes on page 141 remained mixed after both segmentation passes. Match each sequence to the right screenshot |
| User's Guide | 777–778 (`U711`) | Saving to an SD card also triggered a mixed-mode warning. Check for distinct key sequences |
| User's Guide | 272–273 | Check whether the screenshot after the page break still belongs to the original step |
| User's Guide | 494–495 | A spot check found the worked example continued correctly. Recheck the material across the page break |
| User's Guide | 630–632 | Verify the program and save steps are complete |
| Advanced User's Reference | 128–129 | Check that the ACOSH figure remains linked to the preceding page |
| Advanced User's Reference | 310–311 | Check that the definition of RANK is complete across the page break |
| Advanced User's Reference | 649–650 | Check whether the new page header leaked into the DIFFEQ menu entry on the previous page |
