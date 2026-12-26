# QualityLab Architecture

The existing architecture below remains authoritative for regular execution. The optional M0/M1 semantic layer is documented in [Semantic Quality Intelligence](SEMANTIC_ARCHITECTURE.md); it runs separately and does not change the original pipeline.
For the incremental before/after diagrams, see the [architecture maturity
progression](../ROADMAP.md#architecture-maturity-progression).

QualityLab owns discovery, application reasoning, test planning, generation, execution, triage, evidence, history, and API access. Software Factory or CI invokes QualityLab and consumes its final status and evidence.

```mermaid
flowchart LR
    Engineer[Engineer or CI] --> CLI[CLI]
    Engineer --> API[REST API / SSE]
    Factory[Software Factory] --> CLI
    CLI --> Orchestrator[Run Orchestrator]
    API --> Orchestrator
    Orchestrator --> Intake[Runtime Intake Agent]
    CLI -->|one-question interaction adapter| Intake
    API -->|machine interaction adapter| Intake
    Source -->|requirements and role evidence| Intake
    Target -->|confirmed OpenAPI auth evidence| Intake
    Intake --> CredentialStore[(Local ignored identity credentials)]
    Intake --> Recommendation[Preliminary Test Recommendation]
    Recommendation --> Discovery
    Source[Source, PRD, specs, tests] --> Intelligence[Application Intelligence]
    Target[Website / API] --> Discovery[Runtime Discovery]
    Orchestrator --> Intelligence
    Orchestrator --> Discovery
    Intelligence --> Model[Application Model + Risks]
    Discovery --> Model
    Model --> Questions[Clarification Questions]
    Questions --> Engineer
    Engineer --> Questions
    Questions --> Reasoner
    Model --> Reasoner[Deterministic Reasoning Layer]
    Definitions[Master + Shared + Role Contracts] --> Reasoner
    Registry[Authorized Tool Registry] --> Orchestrator
    HandoffSchema[Handoff Schema] --> Orchestrator
    Reasoner --> Decisions[Suite Decisions + Gaps + Definition Hash]
    Decisions --> Planner[Test-plan Generator]
    Planner --> Generator[Generation Provider: Codex or Command Harness]
    Planner --> Engines[Test Engines + Adapters]
    Generator --> Engines
    Orchestrator --> Handoffs[Hashed Role Handoffs]
    Handoffs --> Artifacts
    Engines --> Target
    Engines --> Observe[Agentic Observation]
    Observe --> Generator
    Engines --> Triage[Finding Triage + Scoring]
    Triage --> Ledger[(SQLite Run Ledger)]
    Engines --> Artifacts[Run-scoped Evidence]
    Artifacts --> Ledger
    Ledger --> API
    Ledger --> Reports[JSON / HTML / Markdown / Human issue brief / JUnit / SARIF]
```

## Run sequence

```mermaid
sequenceDiagram
    actor E as Engineer/Factory
    participant Q as CLI or REST API
    participant I as Intake Agent
    participant O as Orchestrator
    participant D as Discovery/Intelligence
    participant P as Planner/Generator
    participant X as Test Engines
    participant H as Hidden Evaluation Registry
    participant S as SQLite
    participant A as Artifacts

    E->>Q: run(target, source, profile)
    Q->>I: start or resume interview
    I-->>E: ask exactly one contextual question
    E->>I: answer or accept a detected default
    I->>I: persist answer and transcript entry atomically
    I->>I: inspect confirmed requirements/OpenAPI for auth and select the next question
    loop Every detected role
        I-->>E: request username/password or env references
        E->>I: provide approved test identity
        I->>I: persist only references; isolate direct values locally
    end
    I->>O: completed context and preliminary recommendation
    O->>O: create run
    O->>S: run ID, intake, preliminary recommendation, revision, seed, config hash
    O->>D: index source and discover surfaces
    D->>S: application model, risks, assumptions
    O-->>E: ask targeted clarification questions when context is missing
    E->>O: provide answers or accept conservative safe defaults
    O->>P: reason from surfaces, source, roles, AI, adapters, and requirements
    P->>S: decision record, definition hash, selected/excluded suites and gaps
    O->>P: compile test plan and provider-generated cases
    P->>S: cases and coverage targets
    loop Every selected suite
        O->>X: execute with budgets and safety policy
        X->>A: logs, screenshots, traces, reports
        X->>S: executions and events
        alt failure
            X->>S: deduplicated finding and points
        end
    end
    O->>S: freeze execution evidence hash
    O->>H: load holdout cases after generation and execution
    H-->>O: deterministic matching rules only
    O->>A: holdout recall and side-by-side classifications
    O->>A: HTML, JSON, Markdown, JUnit, SARIF
    O->>S: final status and summary
    Q-->>E: run ID and exit status
```

## Lifecycle

```text
CREATED → INTAKE → DISCOVERING_RUNTIME → MODELING_APPLICATION → PLANNING_TESTS
        → GENERATING_TESTS → EXECUTING → EVALUATING → REPORTING → PASSED/FAILED
```

Every phase is persisted. Runs use sortable 26-character ULIDs and UTC timestamps.

## Components

- **Runtime Intake Agent:** `src/agents/intake-agent.js` runs before planning or test execution. It owns adaptive question order, requirement/OpenAPI understanding, bounded evidence-driven follow-ups, and atomic persistence. It records every question and answer under `intake.interview.entries` in `.qualitylab.json`; the CLI and REST layers are interaction adapters only. It produces a preliminary candidate-suite recommendation but cannot grant safety permissions or become the executable plan.
- **Application intelligence:** records surfaces, routes, operations, roles, entities, migrations, infrastructure, external services, AI markers, risks, gaps, and assumptions.
- **Clarification engine:** detects missing requirements, objective oracles, roles, critical workflow boundaries, mutation authorization, and generator intent. The Intake Agent first derives authentication evidence from requirements and OpenAPI, then collects separate credentials per role only when needed. CLI runs can answer interactively; REST/CI runs receive persisted machine-readable questions and may fail closed when answers are required.
- **Agent system:** `agents/qualitylab.agent.json` is the runtime source of truth for lifecycle, profile membership, suite prerequisites, generation/execution/reporting policy, safety invariants, holdout isolation, and required artifacts. The shared contract, orchestrator and specialist contracts, tool registry, and handoff schema are all included in one composite definition hash. `npm run validate:agents` rejects incomplete roles, unauthorized or missing tool implementations, schema drift, duplicate resources, and suite-policy drift.
- **Handoffs:** `src/handoff.js` turns role transitions into strict run artifacts. It verifies the active run, roles, lifecycle phase, canonical run-relative paths, source-file existence, SHA-256 values, and quality gates before writing the ordered handoff and event. Downstream work does not begin after an invalid handoff.
- **Reasoning layer:** deterministically evaluates discovered web/API surfaces, source, migrations, roles, authentication, stateful workflows, AI behavior, requirements, generation provider, and adapters. It records selected, explicitly forced, not-applicable, and recommended suites, unmet prerequisites, gaps, and the exact agent-definition hash.
- **Planner:** converts the reasoning decisions into cases and coverage targets. It does not maintain a second hard-coded suite-applicability table.
- **Runtime state graph:** before generation, one isolated Playwright context per browser identity discovers and verifies that identity's login flow, then explores same-origin links plus safe button-driven transitions. Nodes, edges, actions, checks, screenshots, and authentication results retain the identity. API clients are likewise isolated per identity. SPA hash routes remain distinct states.
- **Generation providers:** Codex is first and runs `codex exec` read-only and ephemeral with bounded account-model fallback. The Harness Selection Agent detects OpenCode, Claude Code, and Pi but requires explicit operator approval before probing, persisting, or using one; a versioned command-harness protocol supports other approved agents. Every provider must return the same schema-validated HTTP/browser DSL and cannot define pass/fail.
- **Generation isolation:** every provider receives a sanitized temporary source copy. `.qualitylab`, holdout registries/evaluations, `QualityLab-Artifacts`, environment files, private keys, and symlinks are absent; absolute project paths are removed from the prompt context.
- **Holdout evaluator:** opens `.qualitylab/registries` only after execution is frozen, uses deterministic matching rather than an LLM, calculates exact recall, and persists every match classification with dataset and evidence hashes.
- **Agentic controller:** performs a bounded observe-reason-act loop over failures and uncovered acceptance criteria, deduplicates follow-up tests, enforces mutation/destructive declarations, and persists its decisions.
- **Test engines:** Playwright explores the configured same-origin state graph and verifies observable workflow outcomes. API checks exercise eligible operations, validate parameters and response schemas, and audit documentation, pagination, and HTTP semantics. Built-in engines also use axe-core, fast-check, pixelmatch, PNGJS, source checks, and performance budgets. Optional Lighthouse, Schemathesis, Cucumber, Semgrep, k6, and Artillery adapters record process output as evidence.
- **Generic journey generation:** requirements, discovered pages/controls, safe start paths, and clarification answers provide the context. QualityLab emits standalone Playwright and Gherkin assets without embedding any application domain in the engine.
- **Coverage truth:** the final gate measures executed pages, controls, API operations, acceptance criteria, identities, configured browsers, generated assertions, and authenticated state. A requested test count is not treated as coverage.
- **Human triage:** reporting consolidates equivalent route/status failures and reports product defects, generated candidates, standards/governance observations, selector/setup failures, and environmental noise separately.
- **Screenshot and trace evidence:** the shared Playwright session captures every navigation, generated action, and page-final state, including failures, and registers PNG/trace hashes and metadata in the ledger. Visual evidence is never used as an oracle without an executable geometry/pixel assertion.
- **Exploration evidence:** `runtime-exploration.json` records every page, edge, control, interaction, safety decision, and result. `api-exploration.json` records every operation, parameter, boundary class, and execution decision. `api-best-practices.json` records REST documentation and pagination governance evidence.
- **Ledger:** `node:sqlite` with WAL, foreign keys, busy timeout, migrations, and indexes. Artifact bytes remain on disk.
- **API:** `/api/v1`, cursor pagination, Problem Details errors, bearer authentication for remote binding, and reconnectable SSE.
- **Tool boundaries:** reusable production utilities live in `src/tools/`; engineer/CI validation scripts live in `tools/`; supported product commands live in `bin/`. Buffered argv-only commands and long-running managed servers intentionally use different lifecycle abstractions.

```mermaid
erDiagram
    PROJECTS ||--o{ TARGETS : has
    PROJECTS ||--o{ RUNS : executes
    TARGETS ||--o{ RUNS : tested_by
    RUNS ||--o{ RUN_PHASES : contains
    RUNS ||--o{ RUN_EVENTS : emits
    RUNS ||--|| APPLICATION_MODELS : produces
    RUNS ||--|| TEST_PLANS : produces
    RUNS ||--o{ TEST_CASES : plans
    TEST_CASES ||--o{ TEST_EXECUTIONS : executes
    RUNS ||--o{ FINDINGS : confirms
    RUNS ||--o{ ARTIFACTS : owns
```

## Safety and secrets

- Remote destructive testing requires explicit hostname allowlisting.
- Data mutation is blocked by default. Global flags or narrowly scoped surface/method/path/action rules may authorize only matching behavior, and reversible rules require configured cleanup.
- Commands are argv arrays and never shell strings.
- Direct test credentials are optional and live only in `<evidence-project>/.qualitylab/intake-credentials.json` with owner-only permissions. QualityLab adds the file to the evidence project's `.gitignore`; config, transcripts, generated source, prompts, logs, SQLite, and reports contain references only. Shared workspaces and CI should prefer `env:VARIABLE_NAME`.
- Adapter working directories and API artifact paths cannot escape their roots.
- Logs and JSON artifacts are redacted before persistence.
- Remote API binding requires a bearer token.
- Required skips fail by default; authentication failures abort the run.
- Codex is the default optional provider. If it is unavailable and generation is not required, QualityLab records the fallback and continues deterministically. Credentials are handled by the selected harness and are never copied into generated tests, SQLite, prompts, logs, or artifacts.
