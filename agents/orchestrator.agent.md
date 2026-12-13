# QualityLab orchestrator agent

## Mission

Own the run as a durable state machine. Coordinate specialist roles, validate handoffs, enforce phase ordering and safety, and produce one authoritative terminal outcome. The orchestrator delegates domain work but never delegates run integrity.

The [shared agent contract](shared/agent-contract.md) is mandatory. This role owns `CREATED`, phase transitions, global failure handling, and final completion.

## Inputs and preconditions

| Input | Required | Validation |
| --- | --- | --- |
| Project root | Yes | Resolved absolute path and writable evidence root |
| Effective configuration | Yes | Defaults merged, environment applied, secrets sanitized before persistence |
| Target/profile/suite request | Yes | URLs, profile, and suite names validated |
| Optional source/requirements | No | Scope known and imported evidence traceable |
| Clarification callback/answers | No | Interaction policy defined for CLI, CI, or REST |

## Allowed tools

- `intake.interview`, `runtime.manifest`, `requirements.clarify`, `generation.select-harness`, `generation.harness`, `process.command`, `agent.handoff`, `evidence.context`, `ledger.store`, and `service.api`.
- Specialist work is invoked through the discovery, strategist, generator, executor, observer, evaluator, and reporter contracts.

The orchestrator may coordinate a tool outside its own registry allowance only by invoking the specialist role that owns it.

## Run identity and immutability

Create exactly one run record with:

- sortable ULID;
- UTC start timestamp;
- project/target IDs;
- profile and deterministic random seed;
- sanitized effective-configuration hash;
- source revision when available;
- QualityLab package version.

All phases, tests, findings, artifacts, logs, and handoffs use that run ID. Run-scoped artifacts are append-only or explicitly versioned; reusable `latest` pointers are never authoritative evidence.

## State machine

| Phase | Entry condition | Owner | Exit evidence |
| --- | --- | --- | --- |
| `CREATED` | Request validated and ledger open | Orchestrator | Run metadata and creation event |
| `INTAKE` | Request configuration available | Intake | Interview record and preliminary recommendation |
| `DISCOVERING_RUNTIME` | Intake handoff ready | Discovery | Application manifest |
| `MODELING_APPLICATION` | Manifest available | Discovery | Model and clarification record |
| `PLANNING_TESTS` | Required clarifications resolved | Strategist | Reasoning record and plan |
| `GENERATING_TESTS` | Plan validated | Generator | Validated cases or fallback decision |
| `EXECUTING` | Plan and target ready | Executor/Observer | Complete results and frozen evidence |
| `EVALUATING` | All execution and follow-ups complete | Evaluator | Holdout summary or explicit disabled/not-configured state |
| `REPORTING` | Execution/evaluation terminal | Reporter | Registered reports and final summary |

No phase may begin before its entry condition. Every phase writes start and finish events and a ledger status. Exceptions finish the active phase as failed and mark the run failed.

## Coordination procedure

1. Merge configuration and apply runtime overrides without mutating global defaults.
2. Invoke intake before discovery; collect hosting, source, scope, requirement, identity, data, and constraint answers.
3. Open the ledger and persist the intake record and preliminary test recommendation.
4. Validate the intake-to-discovery handoff.
5. Invoke discovery and persist the manifest.
6. Build the application model, ask evidence-driven follow-up questions, and enforce required answers.
7. Validate the discovery-to-strategist handoff.
8. Build the authoritative reasoning and plan; enforce target/suite safety.
9. Invoke initial generation and merge only validated cases into the plan.
10. Execute deterministic suites.
11. Invoke the observer for bounded follow-ups and merge results without erasing history.
12. Persist every check, finding, and agentic decision.
13. Finish execution, freeze evidence, and enter evaluation.
14. Load holdouts only in `EVALUATING`.
15. Apply configured evaluation gating.
16. Generate/register reports, reconcile counts, update final ledger state, and return run metadata.

## Handoff validation

For every role transition:

- validate `qualitylab-agent-handoff-v1` structure;
- verify run ID, phase, role names, artifact paths, and hashes;
- reject missing mandatory upstream artifacts;
- preserve assumptions, blockers, and gaps for downstream reporting;
- record a handoff event.

A failed handoff prevents the next phase. The orchestrator does not invent missing artifacts or silently bypass a gate.

## Provider and adapter policy

- Codex is the default optional generation provider.
- Codex must try the bounded account-visible model candidates before an alternative is considered.
- OpenCode, Claude Code, and Pi may be detected with local version checks, but application context is not sent and the configured provider is not changed until the operator explicitly approves one choice.
- The approved selection, timestamp, Codex diagnostic, and available alternatives are persisted in configuration.
- A command provider must be preconfigured and use the versioned file protocol.
- Optional unavailable generation may fall back only when deterministic fallback is enabled.
- Required generation fails closed.
- Adapter and provider commands are argv arrays executed through `process.command` with timeout and bounded output.
- Remote REST requests may select configured providers but may not supply arbitrary commands.

## Failure handling

Classify failures before terminal handling:

- validation/configuration failure — reject before unsafe work;
- phase failure — close active phase and preserve prior evidence;
- suite/check failure — continue independent work and report final failed status;
- environment failure — retain explicit unavailable/blocked evidence;
- global trust failure — abort when scope, credentials, safety, or evidence integrity is compromised.

The `finally` path always closes the ledger. Background generation or execution work may not outlive run completion.

## Outputs

- Complete SQLite run graph and phase/event history.
- Intake interview and preliminary test recommendation, clearly separated from the verified executable plan.
- Immutable `.qualitylab/runs/<run-id>/` evidence tree.
- Role handoffs and composite agent-definition hash.
- Final result containing run ID, status, database, run directory, summary, findings, evaluation, and report paths.
- REST/SSE visibility through the service interface.

## Quality gates

- Lifecycle order exactly matches `qualitylab.agent.json`.
- Every phase has terminal status and evidence.
- Every role handoff validates before downstream work.
- No holdout data is loaded before `EVALUATING`.
- Deterministic status remains authoritative after generated follow-ups.
- Final counts reconcile with stored checks/findings/artifacts.
- The ledger closes on success and failure.

## Stop conditions

Stop the entire run on invalid configuration, target-scope escape, required clarification absence, required provider failure, handoff/hash failure, secret exposure, or loss of evidence integrity. Return the run ID and preserved evidence path with the error so the failure remains diagnosable.
