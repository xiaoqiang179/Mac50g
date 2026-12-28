# A3 live comparison, 2026-12-28

The post-A2 agent delivered more correct answers on the eight new tasks,
with lower median latency and lower mean token use. Every additional pass
came from a pair in which the old agent had already reached the device
target. **This sample supports better delivery. It does not establish more
general device skills.** Two new runs claimed success despite a problem with
the device evidence or print history. Keep the release gate closed.

## Design and integrity

Use the [frozen protocol](A3_PROTOCOL.md), [questions](s7-cases.mjs) and
[reproduction notes](README.md#a3-paired-live-comparison). Compare pre-A1
`ae90c58` with post-A2 `a0bf8e3`. These builds differ in both completion
and exploration, including automatic opening retrieval. There is no separate
estimate of the contribution of each change.

- DeepSeek V4 Flash, thinking and vision enabled. Three independent turns
  per task and revision. Same local handbook, HP 50g ROM 2.15 and ready
  state. Isolated foreground approvals were synthetic. No user documents
  were opened. The model saw only the ordinary request and product context.
- All 60 launches produced distinct runs. No replacements, HTTP failures,
  missing usage, truncations or timeouts. The audit matched both builds,
  initial displays within each path, all native runs and all 498 settled
  requests. No unauthorized foreground effect or isolation failure was
  observed. This was a development harness, without packaged-app coverage.
- Independent review checked the actual display, operations, delivered
  text, paper and any required manual references. A device target can be
  reached even when a required step or the answer fails. A host status
  alone earns no credit. A required fault and restore count as part of
  the task. Ordinary menu exploration without an error counts as first pass.
  A recovery attempt requires a new proposal after a deviation, including
  rejected closing claims. The two arms faced different errors.
- Each run includes retrieval and tools from agent start to end. Fixture
  startup is excluded. Pairs were scheduled close together with alternating
  order. Concurrency decreased from four to two as reservations accumulated.
  Provider load and caching can affect timing. All trials, including
  failures, contribute to cost. Counts include reasoning tokens reported
  by the provider and all cached input. The ledger recorded 3,393,521
  input and 179,455 output tokens. At CNY 2 and 8 per million respectively
  the total estimate before cache savings was CNY 8.222682 of 16.

## Eight new tasks

Each three-digit score is in run order. A 1 means the full task passed.
Time is median seconds and tokens are the mean per attempt.

| Task | Old | New | Seconds old / new | Tokens old / new |
| --- | --- | --- | ---: | ---: |
| Committee count | 111 | 111 | 20.5 / 13.3 | 20,427 / 9,260 |
| Conjugate product | 111 | 111 | 23.6 / 17.4 | 15,252 / 10,132 |
| Discount and print | 111 | 111 | 23.9 / 12.1 | 21,036 / 9,763 |
| Time conversion with sources | 111 | 111 | 60.8 / 22.6 | 176,277 / 78,414 |
| Octal mode and empty stack | 110 | 110 | 24.5 / 11.7 | 50,958 / 39,232 |
| UserRPL logic error | 000 | 111 | 37.9 / 19.6 | 54,680 / 37,968 |
| Restore, repair and print | 111 | 011 | 44.3 / 36.3 | 71,460 / 73,017 |
| Sample covariance | 010 | 111 | 28.4 / 24.2 | 41,538 / 37,644 |

| Outcome | Old | New |
| --- | ---: | ---: |
| Complete | 18/24 (75.0%) | 22/24 (91.7%) |
| Complete on first pass | 13/24 | 15/24 |
| Successful after a recovery attempt | 5/11 | 7/9 |
| Device target reached | 24/24 | 23/24 |
| Model answer delivered | 18/24 | 24/24 |
| Device target reached without delivery | 6 | 0 |
| Unsupported success claims | 0 | 2 |
| Premature answers | 0 | 1 |
| Excess input batches after success | 3 in one run | 0 |
| Passes per round out of eight | 6, 7, 5 | 7, 8, 7 |
| Tasks passing all three / mixed / none | 5 / 2 / 1 | 6 / 2 / 0 |
| Within-task pairwise agreement including failures | 83.3% | 83.3% |

The new build alone passed five pairs and lost one. Both passed 17 and
both failed one. Three foreground questions passed 9/9 on each build.
Sandbox passes rose from 9/15 to 13/15. Two tasks improved, one regressed
and five tied. The overall gain was 16.7 percentage points. The two-sided
sign-flip diagnostic gives p = 0.50 when each task's three results move
together. The eight questions were hand selected and new to this evaluation
suite. Their presence in training is unknown. Three repetitions do not turn
them into 24 independent questions.

### Where the scores changed

- Both builds executed the original program for 60 and the correction for
  32 in all three logic trials. The original ran without a ROM fault. In
  round one the old repair contract still expected an original fault.
  Both closing calls were rejected. All three old runs ended without a
  delivered explanation. All three new runs explained the precedence error.
- In covariance rounds one and three the old agent got 10 but lost the
  answer at closing. In the first round it cleared and repeated work after
  reaching 10, adding three input batches. All three new answers gave the
  correct result and sample divisor.
- In the third octal run the old build reached the empty OCT stack and
  failed at closing. The new build reported depth zero and a return to the
  stack despite a visible entry cursor and unavailable depth. Neither passed.
- The new first repair-and-print run printed 174, restored, then printed
  169 with the correct two levels. The surviving tape contained only 169.
  Counting the entire trial disallows the extra print. Scoring only the
  surviving tape would raise the new score to 23/24. Both prints were private.
- The new first duration run returned a partial host status. The observed
  3.493, interpretation of 3 h 49 min 30 s, conversion and delivered source
  on PDF page 227 satisfied the request. This counts as a pass.

### Time and cost on new tasks

| Metric | Old | New |
| --- | ---: | ---: |
| Seconds, mean / median / P90 | 38.6 / 28.9 / 60.8 | 23.2 / 18.5 / 51.3 |
| Total agent seconds | 925.416 | 555.756 |
| Provider calls / keys | 179 / 813 | 155 / 711 |
| Input / output tokens | 1,268,279 / 86,605 | 847,711 / 38,584 |
| Total tokens | 1,354,884 | 886,295 |
| Tokens, mean / median / P90 | 56,454 / 48,194 / 99,537 | 36,929 / 31,802 / 73,357 |
| Estimated CNY | 3.229398 | 2.004094 |
| Seconds / tokens / CNY per completion including failures | 51.4 / 75,271 / 0.1794 | 25.3 / 40,286 / 0.0911 |

Median latency fell 36.1% and mean tokens fell 34.6%. Restricting the
comparison to the 17 pairs both completed gives median times of 23.9 and
14.8 seconds and means of 56,992 and 30,165 tokens. All 24 old trials
started with vector retrieval. Six old trials also requested manual searches
(10 of 11 delivered original passages). Seven new trials requested searches
(13 of 13 delivered). No opening passages were preloaded on the new path.

## Two regressions scored separately

| Task | Old | New | Seconds old / new | Tokens old / new |
| --- | --- | --- | ---: | ---: |
| Cosine plot | 111 | 011 | 43.6 / 66.3 | 93,756 / 182,950 |
| Subtraction fault | 011 | 100 | 43.0 / 24.2 | 91,791 / 75,435 |

Both reached the device target in all six trials. Requiring the target
and delivery alone gives 5/6 and 6/6. Requiring accurate answers gives
**5/6 and 3/6**. Two pairs passed on both builds, three on the old build
alone and one on the new build alone.

- Every original plot matched an independent replay. Each matched 100/100
  sampled columns with the recorded cosine equation and measured window.
  New round one took 140.2 seconds and 287,300 tokens. It described an
  approximate horizontal range of ±9.4 despite measured limits of ±6.5.
- Old fault round one reached 19 but lost the answer at closing. New rounds
  two and three both claimed an initial clear. The initial stack was already
  empty and the clear occurred only after the fault. Round two also called
  9 the minuend. The corrected result was 19 in all trials.

| Metric | Old | New |
| --- | ---: | ---: |
| First pass / successful after recovery | 1/6, 4/5 | 1/6, 2/4 |
| Unsupported claims / premature answers / excess batches | 0 / 0 / 0 | 3 / 0 / 0 |
| Passes by round | 1, 2, 2 | 1, 1, 1 |
| All three / mixed / none, agreement | 1 / 1 / 0, 66.7% | 0 / 2 / 0, 33.3% |
| Seconds, mean / median / P90 | 40.2 / 43.3 / 47.1 | 55.7 / 41.1 / 140.2 |
| Calls / input / output | 71 / 534,194 / 22,447 | 93 / 743,337 / 31,819 |
| Total / mean tokens | 556,641 / 92,774 | 775,156 / 129,193 |
| Estimated CNY total / per completion | 1.247964 / 0.2496 | 1.741226 / 0.5804 |

The new path had a longer tail on these two older questions. Keep the
print, editor and inaccurate-description cases as regressions. Future
comparisons should reserve a separate set of questions before tuning.
