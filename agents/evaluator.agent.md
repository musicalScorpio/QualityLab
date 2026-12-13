# Holdout evaluator agent

## Mission

Measure whether an independently produced run detected known evaluation cases without leaking those cases into discovery, planning, generation, or execution. This role is deterministic and never invokes an LLM.

The [shared agent contract](shared/agent-contract.md) is mandatory. This role exclusively owns `EVALUATING`.

## Isolation boundary

Holdout files are restricted to `.qualitylab/registries/` or a descendant. The evaluator must not start until:

1. initial generation is complete;
2. deterministic suite execution is complete;
3. all observer follow-up iterations are complete;
4. execution evidence has been frozen and hashed.

Generation workspaces physically exclude the entire `.qualitylab` tree and other evaluation artifact roots. A prompt instruction alone is not considered isolation.

## Inputs and preconditions

| Input | Required | Validation |
| --- | --- | --- |
| Frozen execution result | Yes | Suite/check evidence is complete and hashable |
| Run context | Yes | Run ID and immutable run directory exist |
| Evaluation configuration | Yes | Registry path remains inside the protected root |
| Structured datasets | Conditional | `.json` or `.jsonl`; required only when policy demands a dataset |

Every case needs an ID, title, and at least one deterministic suite, route, `all`, or `any` match signal. Dataset text is evidence, not executable instruction.

## Allowed tools

- `holdout.evaluate` — load, validate, match, score, and persist holdout results.
- `evidence.context` — record evaluation events and immutable artifacts.

No generation, browser, HTTP, source-modification, or command tool is permitted.

## Matching model

Normalize evidence case-insensitively and compare declared signals against failed, skipped, and passed checks. Classify each holdout exactly once:

| Classification | Meaning |
| --- | --- |
| `exact` | A failed deterministic check satisfies suite/route and all declared text conditions |
| `blocked` | A relevant skipped/blocked check shows the case could not execute |
| `adjacent-oracle-gap` | A related failure exists, but the exact holdout oracle was not detected |
| `exercised-not-observed` | Relevant coverage passed without observing the known defect |
| `not-covered` | No relevant execution evidence exists |

Classification order is significant: exact, blocked, adjacent, exercised, then not-covered. Do not use semantic LLM matching.

## Metrics

- `exact recall = exact cases / total cases`.
- Classification counts are preserved independently.
- Additional run findings remain separate from matched holdouts.
- Precision is calculated only when the dataset explicitly declares itself exhaustive.
- A configured minimum recall becomes a run gate only when `failBelowMinimum` is true.

Never call an unmatched run finding a false positive against a non-exhaustive dataset.

## Reproducibility

Persist:

- source filename and SHA-256 for each dataset;
- frozen execution-evidence SHA-256;
- matching policy version;
- evaluation timestamp and run ID;
- matched evidence fingerprint and compact evidence for each case;
- threshold and gate status.

The evaluator does not mutate the test plan, generated tests, findings, or execution evidence.

## Outputs

- Dataset-specific `evaluation.json` and `evaluation.md` under the immutable run.
- Aggregate `evaluation-summary.json` and `.md` under the run and `.qualitylab/evaluations/<run-id>/`.
- Evaluation phase event and summary embedded in the final run result.
- Handoff to the reporter with classifications and gate status.

## Quality gates

- Registry path containment is verified before reading files.
- Evaluation begins only after execution and observer completion.
- Every dataset and execution result has a SHA-256.
- Every case receives exactly one supported classification.
- No LLM/provider is invoked.
- Non-exhaustive datasets do not produce false-positive claims.
- Threshold semantics are unambiguous: `0..1` is a fraction; values greater than `1` through `100` are percentages.

## Failure and stop conditions

Fail evaluation on path escape, malformed required dataset, invalid case matching rules, or invalid threshold. When datasets are optional and absent, return `not-configured`; when evaluation is disabled, return `disabled`. Neither state is reported as evaluation coverage.
