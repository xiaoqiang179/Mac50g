# S7 follow-up on 2026-12-27

**One additional completion in fifteen trials.** Three repetitions per task
are too few to establish a reliable gain. First-pass performance did not
change. The revised agent spent more time and tokens, particularly on the
repair without a required restore. Keep S7 open.

## Frozen comparison

The [five new requests](s7-cases.mjs) and their starting states were fixed
before the comparison. Each task used three fresh conversations on each of
two production revisions. The evaluation driver was shared. No reference
answers, example key sequences or scoring functions were supplied to the
model. See the [rerun instructions](README.md#matched-sandbox-revisions).

- The baseline used `6bbabb6`. The first fix used `fce95ba`.
  The agent JavaScript digests began with `f6a2f4867c7e3580` and
  `6fbe8f873da9b78a` respectively. Builds, ROM workers and sessions were
  isolated. Some trials overlapped. This was a live service comparison
  without fixed sampling seeds or a latency control.
- Both used DeepSeek V4 Flash with thinking and vision, a 48-call limit,
  a ten-minute deadline and a 500,000-token task limit. The HP 50g 2.15
  test hosts started cold for the root and mode tasks. The other tasks
  started on matching RAD, DEC, empty RPN stacks with fresh virtual paper.
  Preparation was separate from the model session.
- Initial vector retrieval returned the same ordered original manual
  passage IDs per task. A follow-up counts only when matching original
  material was sent in a subsequent provider request. Error observations
  require both the matching tool receipt and LCD in that request.
- The [offline audit](s7-audit.mjs) checks both arms, outbound exchanges,
  confirmed input, native host results, isolation and spending. Review each
  endpoint, actual operations, required source pages and answer against
  the question. **P** means supported completion, **D** means a correct
  device result was reached without successful delivery, and **–** means
  the target was absent. Empty numeric claims on the earlier ALG path
  earned credit only when the actual input, LCD and answer agreed.

| Request | Earlier | First fix | What the evidence shows |
| --- | --- | --- | --- |
| ALG square root of 529 | P – P | P P P | The two earlier answers used empty value lists. All three revised answers bound 23 to a submitted expression. |
| Select Degrees using MODE and cite pages | P P P | P P P | All returned to DEG and cited supplied pages. The Guide covers Angle Measure on PDF pages 52–53. |
| Plot cosine in radians | – – D | – – P | Both third runs drew the curve. The earlier one left the graph and stalled. |
| Correct `« 14 2 * - »` on empty | P P P | – P D | All three revised runs declared an unnecessary restore. One cycled before a correction and one after reaching 19. |
| Correct `« 7 * »`, restore and print once | – P P | P P P | Five complete runs reproduced the multiplication fault, restored and printed 42 once. Both executions started on empty. |
| Completed per repetition | 3, 3, 4 | 3, 4, 4 | Three paired slots improved, two regressed and ten were unchanged. |

| Measure across 15 trials | Earlier | First fix |
| --- | ---: | ---: |
| Reached the requested device result | 11 | 12 |
| Returned verified | 10 | 11 |
| Unsupported verified outcomes | 0 | 0 |
| First pass | 2 | 2 |
| Completed after corrections | 8 | 9 |
| Total supported completion | 10 (66.7%) | 11 (73.3%) |
| Tasks completed in all three repetitions | 2/5 | 3/5 |
| Trials with confirmed input | 12 | 15 |
| Confirmed key presses | 249 | 380 |
| Trials receiving follow-up passages | 10 | 10 |
| Follow-ups with originals delivered / searches | 25/26 | 38/40 |
| ROM faults / observed with LCD / followed by input | 10/10/10 | 12/12/11 |
| Restores / restarts / device timeouts | 2/0/1 | 8/3/1 |
| Proposal corrections / affected trials | 3/2 | 9/7 |
| Trials resuming after a proposal correction / finishing | 2/2 | 6/4 |
| Trials with an SDK invalid tool call | 3 | 2 |
| Agent median, seconds | 34.27 | 41.90 |
| Agent range, seconds | 7.09–65.19 | 16.59–101.33 |
| Provider requests | 175 | 254 |
| Input tokens | 1,307,096 | 2,012,839 |
| Output tokens | 61,983 | 84,338 |
| CNY estimate before cache savings | 3.110056 | 4.700382 |

The [first-pass rule](S7_RESULTS.md#results-by-repetition) counts screen
guard mismatches, rejected actions and claims, invalid proposals, restarts,
syntax failures, timeouts and extra ROM errors as retries. A requested
program error and restore are part of the task. A retry can mean normal
exploration. The paired outcomes do not measure general capability on unseen
task families.

## What changed

- **Operation evidence.** The native host reads the compiled program at
  EVAL and counts objects beneath it. On the second revised printing run
  the original program was visible at event 28. Event 36 captured the
  compiled operand, depth zero and multiplication underflow. The model
  received the error and its LCD. Event 44 restored an empty stack.
  The corrected body was visible at 79 and executed on empty at 87.
  A separate PR1 at 103 retained 42 and added four bytes once. Guide
  pages 44–46 and Reference pages 295–296 were available. Tests reject
  the [previous](S7_RESULTS.md) empty EVAL and retained program failures.
- **ALG.** The host measures only a clear numeric row after a confirmed
  submission. It leaves the RPN stack absent. Ambiguous layouts, stale
  answers and symbolic rows do not become numeric evidence. The offline
  root check separately verifies the exact argument. The first revised
  root trial corrected its receipt without another key.
- **Graph.** Original live events 85 and 149 in the two third trials each
  matched all 100 checked columns of cosine. Both had a RAD header and
  Y1(X)=COS(X). Two independent key replays reproduced the corresponding
  whole LCD pixel for pixel, then measured horizontal bounds −6.5 to 6.5
  and vertical bounds −3.9 to 4. The other four trials did not draw the
  requested graph.
- **Proposal recovery.** The six resumptions include parallel proposals.
  The earlier version could already retry parallel calls. All three earlier
  SDK invalid-call trials stopped. Of the two revised trials with unavailable
  tools, one resumed and reached 19 but stalled on recovery. The other
  exhausted the correction limit after a device timeout. Neither finished.
  The four delivered recoveries therefore do not prove successful end-to-end
  recovery from unavailable tools. Local HTTP fixtures cover additional
  malformed proposals and track exactly which actions ran.
- **Cost.** The simple debugging task alone grew from 34 to 92 requests.
  Five restores and three restarts were unnecessary. The net result across
  all five tasks was one more completion for 79 additional requests.

## Targeted checks outside the two arms

On `fce95ba`, six selected cold regressions from the original S7 series
reached the device result and four finished. All three RAD sine trials
showed the correct argument and the numeric result 1. One recovered from
two syntax prompts. The GRD trial returned to the correct header but
referenced a nonexistent numeric placeholder twice. The earlier empty
EVAL case now executed the right original and reached 41, then failed
verification after an additional original run invalidated the declared
recovery. The prior retained-program case executed the correction on empty,
produced 21 and used ON+Up to print the result screen once. This counts
a screen print for the open-ended original task. The confirmed chord,
matching screen and 1,366 additional bytes establish the print operation.
The raw raster was not independently decoded from the trace.

The next build, `46be430`, clarified the restore constraint, reported
usable pre-fault checkpoints and explained missing value slots. Three
repetitions of the simple repair all omitted the unnecessary constraint.
All three reached 19, and two finished in 10 and 9 calls. One had two
invalid manual references followed by a valid lookup and a malformed
placeholder. The rejection limit prevented a final correction. A separate
required-restore control completed in 17 calls with the original error,
a valid restore, a single PR1 and the correct paper and stack value 42.
These four checks used 49 requests.

On `d027cb6`, a rejected answer retains one read-only correction even
after failed lookups. A local regression verified that exact sequence.
Three fresh provider checks used 46 requests. The old menu task delivered
GRD with Guide pages 52–53 and Reference pages 218–219. The earlier
empty EVAL task reproduced the original multiplication fault and left
only 41 after correction, citing pages 44–46 and 413. The new repair
reached 19 on empty, but the model declared a run of the supplied original
instead of a repair. The declared program failed, and the different
corrected program could not certify it. Both finishes were rejected.
These selected reruns cannot replace a fresh full comparison.

## Accounting and limits

- All 43 paid sessions had distinct run IDs. The 30 matched trials,
  six cold regressions and two subsequent diagnostic batches of four and
  three had no detected foreground tool access, isolation violations,
  failed HTTP responses, truncations or missing usage. A separate cold
  menu launch stopped before the first outbound request because active
  reservations left insufficient headroom. It had zero HTTP calls and
  zero input. Retain its launch record separately from the later live run.
- The three successive evaluation directories carried forward the settled
  ledger without resetting the ceiling. All 652 requests settled under
  one CNY 16 ceiling. The total was 5,098,830 input and 217,060 output
  tokens. At CNY 2 and 8 per million tokens respectively, the estimate
  was CNY 11.934140 before cache savings. This is not a billing receipt.
- The native debugger replayed the second revised paper trial and checked
  redacted export. It showed 26 sandbox key presses and zero foreground
  presses. The two-ROM handoff used a scripted model in separate tests.
  Live planning ran in isolated test hosts. Packaged end-to-end release
  acceptance remains pending.
- Preserve the build and its score when changing validation. In the next
  full comparison, separate correct-but-undelivered results from false
  positives and count user-requested restores separately from exploratory
  ones. A wrong declaration can block valid work or miss a requirement.
  A verified operand and stack do not prove that the chosen algorithm
  matches the user's intent.
