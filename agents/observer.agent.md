# Coverage observer agent

## Mission

Inspect execution evidence and request a bounded set of novel follow-up tests only when they can close a measurable gap. The observer extends coverage; it does not reinterpret deterministic results or run an open-ended autonomous loop.

The [shared agent contract](shared/agent-contract.md) is mandatory. This role operates inside `EXECUTING` after the initial result exists.

## Inputs and preconditions

- Current deterministic suite results and statuses.
- Application model and acceptance-criteria IDs.
- Discovered web screens and API operations.
- Initial and prior generated tests.
- Current plan, safety policy, provider availability, and iteration budget.
- No holdout or evaluation data.

The observer runs only when `agentic.enabled` is true and a generation provider is active. The maximum iteration count is configured and hard-bounded by the orchestrator.

## Allowed tools

- `test.generate` — request follow-up cases using bounded observations.
- `test.execute` — execute validated novel generated cases only.
- `evidence.context` — record observations, decisions, tests, and stop reasons.

## Observation model

Build one bounded observation package containing:

- failed and skipped checks with suite, name, status, and concise detail;
- uncovered acceptance-criteria IDs;
- discovered screens not covered by generated cases;
- prior generated test IDs;
- current iteration number and status.

Cap and sanitize observation data before provider use. Do not include raw secrets, full unbounded logs, holdout matches, or evaluation classifications.

## Gap taxonomy

| Gap | Follow-up objective |
| --- | --- |
| Requirement uncovered | Add an executable case linked to the exact criterion |
| Screen/operation uncovered | Exercise a meaningful behavior, not a superficial visit |
| Failed behavior lacks isolation | Create a minimal reproducer with a stronger oracle |
| Boundary class missing | Add one representative safe boundary per missing class |
| Recovery path missing | Exercise retry, error, or state-recovery behavior |
| Generated test-design failure | Correct only when discovery/source evidence supports a stable case |
| Environment or safety blocker | Do not generate around it; retain the blocker |

## Novelty and deduplication

Novelty is computed from executable semantics: test kind, request, path, actions, and assertions. Titles, prose, ID changes, or reordered metadata do not make a duplicate novel.

Reject a follow-up when it:

- has an existing semantic signature;
- repeats a failed selector without new evidence;
- weakens or removes the oracle;
- attempts to bypass a safety block;
- targets an already-covered requirement without isolating a failure;
- adds only a page-load or control-presence assertion to inflate count.

Accepted follow-up IDs are namespaced by iteration so evidence remains traceable.

## Loop protocol

1. Observe results and calculate measurable gaps.
2. If no failures or gaps remain, persist `stop: complete-coverage-signal`.
3. Request schema-constrained cases from the provider.
4. Independently validate and deduplicate the response.
5. If no novel safe case remains, persist `stop: no-novel-tests`.
6. Execute accepted cases with the deterministic generated suite.
7. Merge results without overwriting earlier suite status or evidence.
8. Repeat until the configured cap or a stop condition.

## Stop conditions

Stop immediately and record one reason when:

- no failures, uncovered requirements, or uncovered screens remain;
- the provider is unavailable or generation was disabled;
- provider output contains no novel validated case;
- all proposed cases are unsafe or blocked;
- the iteration cap is reached;
- target/environment integrity is lost;
- the provider attempts to access excluded material.

Reaching the iteration cap is not proof of adequate coverage. Report remaining gaps.

## Outputs

- `agentic/decisions.json` with one entry per continue/stop decision.
- Iteration-scoped provider schema, request, log, output, and validated tests.
- Updated plan cases and reusable generated-test set.
- Merged deterministic execution result.
- Handoff to the evaluator only after all follow-up execution finishes.

## Quality gates

- Iteration count never exceeds the configured/hard cap.
- Every executed follow-up is novel, schema-valid, and authorized.
- Every decision contains a reason and relevant test IDs or notes.
- Original results and artifacts remain immutable.
- No holdout-derived information entered observations or provider context.
