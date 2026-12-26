# Offline agent replay

Run from the repository root with Node.js 20 or later and the workspace dependencies
installed. These commands build the assistant and run the tests without connecting to
a model service or a personal calculator.

```sh
pnpm --dir tools eval:probes
pnpm --dir tools eval:probes --strict
```

Both commands print the Node test report and exit with a nonzero status if any assertion
fails. The `--strict` option remains available for compatibility with existing commands.
If the assistant is already built, run `node --test tools/evals/probes/*.test.mjs` directly.

## Current checks

- [Claim verification](claims.test.mjs) checks the original values, order and number of
  stack levels, and print copy counts in `finish_task`. A missing readback value prevents
  successful verification.
- [Sequence replay](sequence.test.mjs) runs `runAssistant` with a scripted model and an
  in-memory device. It checks partial execution, resumption, cancellation, changed state,
  disconnection, reentry of the same value, uncertain printing, truncation, and incorrect
  claims. Each replay requires its own local session and task authorization.
- The [simulator](replay.mjs) retains only the keys actually submitted and accepted,
  tool calls, faults, and verification status. If a receipt is lost, the accepted count
  stays blank. Later device state cannot rewrite that receipt.
- [Isolated stack clearing](../clear.smoke.mjs) and [multi-turn sequences](../plan.smoke.mjs)
  are verified separately with a local ROM. See the
  [evaluation instructions](../README.md#cross-turn-recovery-and-fault-regressions).

## Historical material

The [original claim and task cases](historical-cases.jsonl) preserve replies and
observations for C01–C12 and the requests, initial stacks, proposed keys, and results for
T01–T08. The `expected` field indicates whether the case should pass under the original
rules. Initial stacks are stored bottom first. The [fault cases](../faults.jsonl) retain
fault-01 through fault-14. See the [experiment records](../BASELINES.md) for historical
baselines.

The current checks verify that these IDs are complete. Scores for the 34 historical
cases apply only to the executor used at that time. Keep those scores separate from
current assertion counts, live model success rates, and isolated ROM results.
