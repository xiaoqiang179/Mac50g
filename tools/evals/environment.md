# Mac50g paired experiment record

Copy this template for each experiment. Change one factor at a time. Keep separate
version records for A and B and one shared list of conditions. Pass the shared record's
unique ID or digest as `env` to the scorer. Use a new experiment ID when the factor
under test changes.

| Experiment | Record |
| --- | --- |
| Experiment ID, date, and reviewer | |
| Single change and expected benefit | |
| A commit, build, and configuration | |
| B commit, build, and configuration | |
| Primary metrics, blocking conditions, and acceptable regressions | |

## Common conditions

| Item | Record |
| --- | --- |
| Test level (live model with isolated ROM, deterministic ROM, or simulated faults) | |
| Suite, dataset version, reference path fingerprint, executed key capture method, scorer fingerprint, and review rules version | |
| Repetitions, A/B order, and mapping from trials to random seeds | |
| Model provider, exact model version, sampling, reasoning, and vision settings | |
| ROM revision and digest, per-case initial snapshot IDs, clock, and emulation speed | |
| Device, OS version, language, key layout, and skin | |
| Knowledge base, manual search settings, tool versions, authorization rules, and prompt version | |
| Round limits, wall time, retries, cancellation, and measurement start and end points | |
| Recoverable faults, reviewer cross-check procedure, and dispute resolution | |
| Evidence directory ID, redaction method, and digest of the original review records | |

Use IDs and digests. Do not attach credentials, raw conversations, ROMs, or machine
snapshots. If any shared condition cannot be fixed, record the discrepancy and report
the results separately.
