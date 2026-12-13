# QualityLab agent system

QualityLab's agent behavior is a reviewed, executable contract. It is not recovered from chat history and it is not delegated to an unconstrained prompt.

## Structure

| Resource | Responsibility |
| --- | --- |
| `qualitylab.agent.json` | Versioned master policy: lifecycle, profiles, suite prerequisites, generation, execution, reporting, safety, and holdout isolation |
| `shared/agent-contract.md` | Rules shared by every role: authority, evidence, tools, handoffs, failures, and stop conditions |
| `orchestrator.agent.md` | Run state machine, phase ownership, handoff enforcement, and terminal behavior |
| `*.agent.md` | Intake, discovery, strategist, generator, executor, observer, evaluator, and reporter operating contracts |
| `src/agents/*-agent.js` | Runtime implementations for agents that require adaptive state and interaction; currently includes the Intake Agent |
| `tool-registry.json` | One registry for tool IDs, implementations, authorized roles, and side effects |
| `schemas/handoff.schema.json` | Strict cross-role handoff protocol |

Shared rules live once in the shared contract. Role files contain only role-specific inputs, procedures, outputs, quality gates, and failure behavior. Runtime behavior belongs in `src/`; the Markdown contracts describe and constrain it rather than duplicating its implementation.

The CLI and REST layers are adapters, not agents. For example, `src/cli.js` renders terminal prompts while `src/agents/intake-agent.js` owns question order, evidence inspection, transcript persistence, and adaptive follow-up selection. Shared parsing and storage stay in reusable modules so the CLI, REST API, and future harnesses do not reimplement agent logic.

## Runtime enforcement

`src/reasoning.js` validates and deep-freezes the master definition at startup. Its composite SHA-256 includes the master JSON, shared contract, orchestrator and specialist definitions, tool registry, and handoff schema. Every reasoning record stores that hash so a run can be traced to the complete operating policy.

`src/handoff.js` validates role transitions, hashes required upstream artifacts, and writes ordered evidence under `.qualitylab/runs/<run-id>/handoffs/`. A missing artifact, invalid role, unsafe path, failed gate marked ready, or run-ID mismatch stops the transition.

The LLM can propose tests but cannot decide pass/fail. Deterministic engines, recorded evidence, and the shared outcome taxonomy remain authoritative.

## Change workflow

1. Change the master, shared contract, role contract, registry, or schema that owns the behavior.
2. Update the corresponding runtime implementation; do not hide behavior in prose.
3. Add or update automated tests.
4. Run:

```bash
npm run validate:agents
npm test
```

`tools/validate-agent-definitions.mjs` verifies required role sections, tool authorization and implementation paths, handoff-schema strictness, resource uniqueness, composite hashing, and exact parity between the 30 executable suites and their agent policies.
