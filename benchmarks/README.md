# Comparative testing (M0)

**Hypothesis:** An ontology-enhanced testing architecture discovers more
independently verified defects, or achieves comparable results with less
resource use, than an equivalent-budget conventional QualityLab run.

## Freeze the baseline

The original source revision is
`b270c40bfa553d1db7c680554daf15a19e819767`. Preserve it before any
enhancement. Existing application run records only identify the application
source revision and QualityLab version; do not retroactively claim the old
runs were produced by a specific QualityLab commit without evidence.

Use the original mode (no `--ontology`) on a pinned, resettable authorized target.
For a finished run, make a separate baseline record:

```bash
node bin/qualitylab.js runs --project ../MyEvidenceProject
node bin/qualitylab.js baseline --project ../MyEvidenceProject --run <run-id>
```

The command reads the SQLite ledger in read-only mode, records run/config
identity, check and finding status counts, and checks registered artifact hashes.
It does not read the hidden registry, copy raw defect descriptions, infer model
usage, or calculate recall. The snapshot is written once to
`.qualitylab/benchmarks/baselines/<run-id>.json`. Missing or modified artifacts
are explicit; do not use an incomplete snapshot as a controlled baseline.
Back up the untouched run evidence separately outside agent access.

## Experimental groups

| Group | Configuration |
| --- | --- |
| A | Original QualityLab, baseline budget |
| B | Original QualityLab plus equivalent extra generation/execution budget |
| C | Original QualityLab plus semantic discovery and additional verification |

Match application revision, seed data/reset policy, clean requirements,
authorized identities, safety limits, model/harness versions, and budgets
(tokens, wall clock, test execution) for B and C. Repeat trials, report
variability, and record failures and blocked checks. Use independently prepared,
previously unseen variants to measure generalization; public answer keys may
already appear in model training data.

Evaluate all frozen results using one versioned, independent matching policy.
If evaluator logic is improved, re-score the same frozen evidence separately
and report classification improvement separately from defect discovery lift.
Use distinct verified defects, known-defect recall, precision only where true
labels are independently established, unmatched findings, assertion coverage,
token/time/cost metrics and additional verified detections. Never treat
unmatched issues as automatically false positives.

## Blind boundary

No answer key, evaluation output, or derived defect pattern may influence
ontology engineering, discovery, prompts, test planning or generation. Place
holdouts in a separately permissioned evaluator workspace; do not grant testing
harnesses access to it. M1's deterministic bridge only reads two allowlisted,
registered discovery artifacts. Does not provide OS isolation for a future LLM
agent; M2 must implement and test that permission boundary before use.
No holdout is committed here or supplied to synthetic tests.

## Current status

M0 includes the source pin, freeze/snapshot capability, regression baseline
methodology and synthetic leakage checks. Historical external application runs
and fresh equal-budget experiments must be captured from the operator's local
evidence projects. M1 produces graphs, not new test execution or defect lift.
M4 will implement automated comparisons.

M1.1 independently evaluates the semantic infrastructure using synthetic golden
graphs, competency questions, negative tests and curated mutations. These are
not application defect inventories or measurements of defect discovery lift.
See [the separate semantic evaluation gate](../semantic-evals/README.md).
