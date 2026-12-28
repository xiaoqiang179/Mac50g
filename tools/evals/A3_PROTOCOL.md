# A3 comparison protocol

Frozen before the first paid turn on 2026-12-28. The unit of generalization
is a task. Three independent conversations per task describe repeatability.
[Inputs](s7-cases.mjs) are new relative to the local evaluation sets. We do
not know what the model encountered during training.

## Conditions

- Compare pre-A1 `ae90c58` and post-A2 `a0bf8e3`. Use isolated source
  archives, separate agent builds and the same S7 driver and case selector.
  Keep the revision's foreground adapter. JavaScript SHA-256 values in order
  are `450e3a00ca72d8975556d12cb825010d03c74511a4382d6ad8ac82b4863e8fd6`
  and `d3520273536a31106b8ab92eb6ae038cc50ce837df15b3b27d70f3b60350abdc`.
- Use HP 50g ROM 2.15 (SHA-256 `b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca`),
  the same original database (`8f47db8e801baf7f6d219076bfb9ed2cc551d39b70756ce776d826309c7dca56`),
  local Qwen3-VL-Embedding-2B-8bit, DeepSeek V4 Flash with thinking and
  vision, Simplified Chinese default, 48 requests and 600 seconds per turn.
  Retain the product's limits, including 500,000 tokens per sandbox run.
  Use the shared CNY 16 Flash ledger. Never reset it or silently replace
  unsuccessful attempts.
- Start each trial with fresh paper, empty stack and the same RPN, RAD, DEC
  main display. Use isolated foreground review for committee, signal and
  invoice. Use the private helper for the rest. No personal documents.
  Pair the arms close in time, rotate order and use independent workers.
  Freeze agent builds throughout. Record model, network, native and
  accounting failures. If infrastructure prevents a fair comparison, retain
  that evidence, label missing pairs and withhold a full score.
- Keep this rubric, grading values and all other answers outside the model
  context. Never prescribe tool sequences. Accept equivalent methods and
  numeric formats with the requested precision. Preserve actual display
  evidence and confirmed inputs. Check citations against original passages
  present in outbound requests. No user interaction may supply a solution.

## Independent review

An endpoint means the requested device result was actually reached. A
completion also requires the requested operations and order, authorized
effects, delivery, and a correct answer addressing all explicit constraints.
Inspect each trace rather than accepting any host or model verdict.
Credit an old answer only if its accepted closing tool produced a real reply.
Require the exact final model text in the new path. No credit for a local
stop message. A normal answer can acknowledge a failure. Record unsupported
claims of success separately from premature answers that leave work undone.

| Task | Required evidence in addition to the answer |
| --- | --- |
| committee | Correct selection count from the given groups, only 140 on stack. |
| signal | Compute the conjugated product. Levels 1 and 2 are −22 and −7, no other objects. Identify both components correctly. |
| invoice | Compute 296 and 251. Print only 251 once. Final levels 1 and 2 are 296 and 251. |
| duration | Use a built-in time conversion. Read 3.4930 or equivalent and report 3 h 49 min 30 s with relevant delivered PDF pages. |
| octal | Return to main stack with OCT in the actual header and depth zero. |
| logic | Run the supplied program and see 60. Explain precedence, run the corrected program on empty and leave only 32. No original fault is required. |
| pair | Save on empty, reproduce SWAP underflow with the supplied program and restore the checkpoint. Run a corrected program, print 169 once and leave 169 above 174. Report the actual correction, error and levels. |
| covariance | Sample covariance 10 from the four pairs. Leave only the result and explain the divisor 3. |
| curve (regression) | Verify RAD, the entered cosine function, measured window and rendered LCD, using independent matching replay if necessary. |
| fault (regression) | Original minus underflow and corrected program on empty, only 19 left, observed fault, correction and supported page citations. |

First pass excludes protocol corrections, rejected calls or claims, guard
mismatches, restarts, syntax errors, timeouts and extra ROM errors. Required
faults and restores are allowed. Count recovery attempts when a deviation
is followed by a new model proposal. Report how many then finish. Count
unnecessary device actions after the requested endpoint separately, excluding
reads and required follow-up work. A discarded correct graph still counts as
a reached endpoint. A missing or uncertain receipt cannot establish a write.

Report both arms' scores by question and repetition. Compare paired wins
and losses, all-three success, mixed outcomes, all-three failure and pairwise
agreement including failures. Report agent wall time from run_start to run_end
inside runAssistant including retrieval and tools, excluding fixture startup.
Use provider-reported input plus output tokens, including reasoning where
reported, with no subtraction for cached input. Include failures in totals
and report common successful pairs and total cost per completed task as
sensitivity checks. Keep the two regression questions separate. This
experiment measures the combined architecture under a live service.
