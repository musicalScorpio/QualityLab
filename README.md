# QualityLab

QualityLab is an agentic testing platform that builds a model of how an application works, then writes and runs automated tests against it. Start with a running website, a REST API, or a source checkout. Add user stories, acceptance criteria, or an OpenAPI specification to establish what the application is expected to do.

## Project handoff and roadmap

- **[Local Codex handoff — M2 through M4](docs/LOCAL_CODEX_HANDOFF.md)** —
  start here when resuming development on the Mac; published baseline, reading
  order, local evidence boundaries and the next implementation sequence.
- **[Complete implementation roadmap — M0 through M5](ROADMAP.md)** — single
  place for every milestone, subphase, status, acceptance gate and source link.
  Start here to see what is implemented, what is pending and what comes next.
  See the [architecture maturity progression](ROADMAP.md#architecture-maturity-progression)
  for the before/after diagrams, from the original agentic pipeline to the planned
  semantic verification and comparison layers.
- **[Automated engineering verification gates](docs/VERIFICATION_GATES.md)** —
  one kickoff, `npm run verify`, for every mandatory pre-M2 check.
- [Project context and decisions](docs/PROJECT_CONTEXT.md) — research motivation,
  lessons, milestones, application project layout and local handoff.
- [Agent engineering instructions](AGENTS.md) — development, regression,
  isolation, blind evaluation and evidence rules.
- [Semantic architecture](docs/SEMANTIC_ARCHITECTURE.md) and
  [M1.1 verification](docs/M1_1_VERIFICATION.md) — implemented foundations and
  independent automated gate results.
- [M2 automatic ontology discovery plan](docs/M2_IMPLEMENTATION_PLAN.md) —
  proposed agent, deterministic/LLM boundary, isolated evidence, evals,
  checkpoints and application pilots. The [local M2 implementation](docs/M2_DISCOVERY.md)
  supports opt-in shadow discovery. Independent quality acceptance and live pilots remain blocked.

Framework updates can be pulled from Git; original Toolshop/AcademyBugs
application projects, `.qualitylab/` runs, credentials and separate benchmark
holdouts must stay local and are not part of this repository.

## QualityLab 2.0 — two layers of quality verification

The research question is whether automatically discovered semantic knowledge can
improve autonomous defect discovery compared with conventional agentic testing
at an equivalent computational budget. The goal is zero manual test execution,
while preserving approved product intent, safe scope and reproducible evidence.

| Layer | Responsibility | Status |
| --- | --- | --- |
| Autonomous Quality Verification | Existing intake, UI/API discovery, strategy, generation, execution, coverage and reporting | Existing, unchanged |
| Semantic Quality Intelligence (M0/M1) | Read-only baseline capture, deterministic evidence projection, RDF compilation, SHACL validation, OWL RL and SPARQL | Implemented, opt-in |
| Semantic evaluation (M1.1) | Independent exact golden graphs and competency queries, adversarial/metamorphic tests, curated mutation testing | Implemented, developer-only |
| Semantic discovery (M2) | Approved input, role-specific extraction, challenge, rule validation and a separate domain graph | Local prototype under evaluation |
| Semantic verification (M3) | Additional test obligations and execution | Planned |
| Comparative evaluation (M4/M5) | Budget-matched comparisons, incremental semantic memory and broader reuse | Planned; no measured defect lift yet |

```mermaid
flowchart TD
    App[Application, approved requirements, API contract] --> Discovery[Existing intake and discovery]
    Discovery --> Classic[Layer 1: strategy, generation, execution]
    Classic --> Evidence[Frozen execution evidence]
    Discovery --> Ontology[Layer 2: M1 deterministic semantic snapshot]
    Ontology --> Graph[RDF, SHACL, OWL RL, SPARQL]
    Graph -. M2/M3 planned .-> Future[LLM ontology discovery and additional test obligations]
    Future -. planned .-> Classic
    Evidence --> Evaluation[Independent post-run evaluator]
    Hidden[Hidden defect registry - evaluator only] --> Evaluation
```

**Backward compatibility:** normal commands and configurations do not import
Python or enable ontology processing. No existing suite, ledger schema,
generation harness, coverage gate or report format is replaced. The optional
M1 snapshot does not add tests or change an existing verdict.

### Quick start: optional semantic foundation

First install the normal Node dependencies using the existing instructions
below. To enable semantic processing, also create a local Python 3.10+ environment:

```bash
python3 -m venv .venv-semantic
.venv-semantic/bin/python -m pip install -r semantic-engine/requirements.txt
npm run test:semantic
```

The interpreter can be overridden via an absolute
`QUALITYLAB_SEMANTIC_PYTHON` path. Run the existing workflow as usual, then
inspect and project a finished run without re-testing the application:

```bash
node bin/qualitylab.js runs --project ../MySite_Quality
node bin/qualitylab.js baseline --project ../MySite_Quality --run <run-id>
node bin/qualitylab.js ontology --project ../MySite_Quality --run <run-id>
```

Alternatively, run your existing command with `--ontology` to build a
semantic snapshot after the regular run (or `discover --runtime --ontology`
for a discovery-only run). The optional snapshot failure does not alter the
regular outcome; the standalone ontology command fails independently.

```text
MySite_Quality/.qualitylab/
├── runs/<run-id>/                  # Original immutable run evidence
├── benchmarks/baselines/<run-id>.json
└── ontology/runs/<run-id>/snapshot-*/
    ├── evidence.json              # Allowlisted structured facts
    ├── application.ttl            # Project-specific asserted RDF
    └── summary.json               # Validation, hashes and competency queries
```

The snapshot contains sourced requirements, API inventory, discovered routes,
role-scoped observed screen transitions and explicit schema declarations.
M1 does not yet infer domain concepts from natural language, implement semantic
business oracles, or generate additional scenarios. Its semantic assertion-gap
query is not the existing coverage metric.

### M1.1 — Independently evaluate the semantic engine

Before adding an LLM ontology discovery agent, verify the quality of the
deterministic semantic infrastructure. Run the automated gates from a source
checkout (after installing the optional Python environment above):

```bash
npm test
npm run test:semantic:eval
```

The optional evaluation command runs the original semantic integration tests,
golden oracle checks, independent adversarial and metamorphic tests, and curated compiler and evidence
projection mutation matrices. Individual commands are available:

```bash
npm run test:semantic:golden
npm run test:semantic:independent
npm run test:semantic:mutation
```

The golden corpus contains independently authored synthetic projects (library
roles, observatory booking API, support role scopes, an empty snapshot), 19
negative cases, 556 exact asserted RDF triples and 48 competency questions.
Expected graphs and answer multisets are specified before compiler execution,
not snapshots accepted from its output. The evaluator tests actual fixed
production queries as well as independent competency queries. A generated
graph with a wrong or invented triple fails even if it has the correct count.

Three independent agent workstreams authored the initial golden corpus,
adversarial tests and mutation runner. They used the public contract and
synthetic fixtures; none used any real application's known bugs or prior
benchmark findings. Execution of these tests is deterministic, fully automated,
and requires no additional model calls. See the
[independent agent protocol](semantic-evals/agents/README.md) for reproducing
the authoring workflow with an approved harness.

M1.1's mutation gate requires every curated mutant to be killed; a timeout,
invalid mutation, or failing baseline is an infrastructure failure rather than
a successful kill. Results are saved to the git-ignored
`semantic-evals/reports/golden.json`, `semantic-evals/reports/mutations.json`,
and `semantic-evals/reports/projection-mutations.json`.
A 100% curated mutation score does not claim exhaustive defect detection.

The [M1.1 evaluation guide](semantic-evals/README.md) documents the commands,
fixture provenance, interpretation and limits. Developer goldens are deliberately
not application discovery inputs. M2 must isolate its model-powered agents from
the evaluator and its answers before evaluating automatic ontology discovery.

### LLM vs deterministic knowledge engineering

The design separates LLM interpretation (M2: candidate domain concepts,
attributes, relationships, and business rules with evidence) from deterministic
construction (M1: constrained JSON, identity, RDF, SHACL, OWL RL, fixed SPARQL).
Expected behavior, observed behavior, and proposed knowledge must remain
distinct. SHACL validates the graph structure, not whether a business rule is
true. The LLM will not directly edit the ontology or generate arbitrary
executable rules.

### Blind evaluation and experimental integrity

Known or manually reported defects, holdout inventories, evaluator outputs and
patterns derived from those answers must never enter discovery, ontology
engineering, agent prompts, test planning, semantic memory or training/tuning.
Evaluation occurs only after evidence is frozen. M1 projects only allowlisted,
hash-verified discovery artifacts and passes no project path to the trusted
compiler; it does not read any evaluation data. The next LLM-enabled layer
requires a separate permission boundary, not merely instructions in a prompt.

Compare the original architecture, original architecture with equivalent
extra testing budget, and ontology-enhanced architecture using the same
independent scoring policy and pinned target data. Report unique verified
defects, recall, precision where ground truth exists, coverage, cost, time and
unmatched findings. No benchmark or improvement is claimed by M1.

### Where to find the new layer

| Path | Responsibility |
| --- | --- |
| [`ontology/`](ontology/README.md) | Universal OWL vocabulary, SHACL shapes, JSON schema and SPARQL queries; domain and pattern extension points |
| [`semantic-engine/`](semantic-engine/README.md) | Optional local Python compiler, reasoning, validation and tests |
| `src/semantic/` | Read-only Node adapter, provenance projection and baseline snapshots |
| [`semantic-evals/`](semantic-evals/README.md) | Independent golden corpus, evaluator, agent-authored adversarial tests and compiler mutations (M1.1) |
| [`benchmarks/`](benchmarks/README.md) | Baseline protocol, reproducibility and equal-budget experiment |
| [Semantic architecture](docs/SEMANTIC_ARCHITECTURE.md) | Detailed data flow, scope, governance and planned evolution |

The new layer uses RDFLib and local Turtle files, not Neo4j or hosted
infrastructure. Existing Node.js, SQLite, Playwright and generation harnesses
remain in place.

---

## How QualityLab turns architecture into tests

1. **Discover the application.** The intake agent asks about the environment, available source, requirements, roles, and workflow boundaries. Discovery maps browser routes, controls, and state transitions, inventories API operations, and incorporates approved source signals when available. The application model records observed behavior, assumptions, and gaps.
2. **Choose coverage.** The reasoning layer uses that model to select suites and prioritize important workflows. A browser-only target can exercise authenticated journeys, accessibility, and input boundaries. An API contract adds schema, error, and pagination checks. Source access can add native tests, static analysis, and a configured mutation engine.
3. **Generate and execute tests.** Codex is the default generation harness. It proposes test steps and assertions grounded in discovery and requirements. QualityLab validates the generated cases and runs them with deterministic engines such as Playwright, axe, and API schema validators. Journey checkpoints verify outcomes across pages, including state changes and values calculated from earlier observations.
4. **Report and refine.** The agent can target uncovered requirements with follow-up cases. Each run records findings, screenshots and traces when enabled, and blocked checks. Run history is queryable through SQLite and the REST API. External defect lists are reserved for evaluation after execution.

See the [architecture and run sequence](docs/ARCHITECTURE.md) for the agent roles, handoffs, and evidence model.

## One-command engineering verification

From a QualityLab **source checkout**, with Node.js 22.13+ and Python 3.10+
installed, kick off every automated pre-M2 gate with one command:

```bash
npm run verify
```

The kickoff provisions pinned Node dependencies, creates/updates the local
semantic Python environment, checks its pinned dependencies, installs Playwright
Chromium if necessary, and executes every verification gate serially. No manual
suite selection, application login, paid-model access, or hidden defect inventory
is needed. A failure blocks subsequent stages and exits nonzero; there is no
partial-pass option. Inspect the timestamped `verification-reports/<run-id>/`
summary and stage logs for the exact result. Existing application runs and
normal `npm test` behavior remain unchanged. See [verification gates](docs/VERIFICATION_GATES.md)
for all stages, report locations and automated GitHub workflow.

## Requirements

- Node.js 22.13 or newer (`node:sqlite` is used for the run ledger)
- Playwright Chromium, Firefox, and WebKit for the default browser matrix
- Optional project-specific tools for deep suites, such as Stryker, mutmut, pytest, Vitest, k6, and Semgrep

From the QualityLab checkout, install the pinned dependencies and browser binaries once.

```bash
npm ci
npx playwright install chromium firefox webkit
npm run validate:agents
```

## Step-by-step: test any website or REST API

QualityLab itself and the evidence project are separate directories. For example, run these commands from the `QualityLab` repository and use `../MySite_Quality` as the project that will hold configuration, imported requirements, generated tests, run history, screenshots, logs, and reports. The application source may be elsewhere or completely unavailable.

### Step 1: initialize the evidence project

```bash
node bin/qualitylab.js init \
  --project ../MySite_Quality \
  --target https://example.test \
  --requirements /absolute/path/to/user-stories.md \
  --agentic
```

`init` creates `../MySite_Quality/.qualitylab.json` and copies each supplied requirement file into `../MySite_Quality/docs/qualitylab-requirements/`. It does not contact the target. Omit `--requirements` if the specification is not available yet; the Intake Agent will ask for it. Omit `--target` for an API-only or not-yet-known target; the agent will ask for the correct URL.

### Step 2: let the Intake Agent interview you

```bash
node bin/qualitylab.js questions --project ../MySite_Quality
```

This is an agent-driven interview, not a request for a JSON payload. `src/agents/intake-agent.js` owns the adaptive sequence, evidence inspection, persistence, and follow-up selection. The CLI only displays one question and returns one answer to the agent. You never build the interview JSON yourself.

The agent proceeds in this order:

1. It asks where the application is hosted, what environment it is, and who owns it.
2. It asks whether approved source is available or the run is black-box.
3. It asks which hosts, paths, accounts, and actions are authorized and forbidden.
4. It finds previously imported requirement documents or asks where they are. After confirmation, it parses requirement IDs and Given/When/Then scenarios and tells you what it understood.
5. It confirms the web target if one is not configured.
6. It asks whether an authorized REST API exists. If requirements contain likely API locations, it proposes them as defaults.
7. It asks for the machine-readable OpenAPI/Swagger JSON, validates it, and reports the specification version, API title/version, and operation count. Invalid documents trigger a correction question.
8. It separately asks for the interactive Swagger UI, ReDoc, or API-reference page.
9. It inspects requirements and OpenAPI for login, token, session, role, and permission evidence. It asks which roles need coverage, then collects an approved username and password for each identity one at a time. Customer, administrator, support, and other identities may have completely different login flows.
10. Enter a direct test value or `env:VARIABLE_NAME`. Direct values go only to `.qualitylab/intake-credentials.json`, which is owner-readable and git-ignored; the transcript stores `stored locally`, never the value. QualityLab infers API login fields from OpenAPI and discovers browser login paths/selectors instead of asking the tester to describe them.
11. After bounded per-identity discovery, it asks only follow-up questions justified by missing requirements, workflow boundaries, or objective pass/fail oracles. If a custom SSO/MFA flow cannot be automated from the supplied evidence, authentication fails closed with the affected identity named explicitly.

Every accepted response is immediately written to `../MySite_Quality/.qualitylab.json` in two forms:

- `intake.answers` is the current resumable answer map used by QualityLab.
- `intake.interview.entries` is the complete ordered transcript. Each entry contains the question ID, question, reason, answer key, answer, answer source, phase, required flag, sequence, and UTC timestamp.

If the process is interrupted, run the same `questions` command again. The agent reuses saved answers and continues with the missing question. Press Enter to accept a detected file or URL shown in brackets. Type `none` when an optional input is unavailable. For test identities, either enter local test-only credentials or use `env:VARIABLE_NAME`. Prefer environment variables in shared workspaces and CI.

To review the internally generated transcript:

```bash
node -e 'const c=require("../MySite_Quality/.qualitylab.json"); console.log(JSON.stringify(c.intake.interview,null,2))'
```

Interview text documents context but cannot enable data mutation, destructive actions, or new hosts. Those permissions remain explicit configuration-only safety controls. Credential collection authorizes login only; it does not authorize state changes or destructive behavior.

### Step 3: check the local setup

```bash
node bin/qualitylab.js doctor --project ../MySite_Quality
```

Resolve any required runtime or browser dependency reported by `doctor`. A missing optional source-only tool does not make black-box suites pass; it is reported as unavailable or not applicable.

If you answered with `env:...`, export those variables before running. Direct test credentials need no export: they are resolved from the local `.qualitylab/intake-credentials.json`. Credential values are never copied into `.qualitylab.json`, prompts, generated tests, logs, run artifacts, SQLite, or reports.

### Step 4: generate and execute the test plan

```bash
node bin/qualitylab.js run \
  --project ../MySite_Quality \
  --profile standard \
  --agentic
```

If the interview is incomplete and the terminal is interactive, `run` starts the same Intake Agent automatically. The same command then explores the approved web and API surfaces, builds the application model, selects applicable suites, asks Codex for application-specific tests, and runs them alongside the deterministic checks. Discovery runs without screenshots or traces. Execution uses the project evidence settings. Recommended follow-up questions are saved for review. Required questions can prompt in an interactive run. Evaluation uses the hidden golden set only after execution is frozen.

### Step 5: inspect the output

The command prints the run ID and run directory. Important files are:

- `.qualitylab.json` — configuration, current answers, and complete agent interview transcript.
- `.qualitylab/intake-credentials.json` — optional local git-ignored identity credentials; never commit this file.
- `.qualitylab/runs/<run-id>/intake/intake-record.json` — run snapshot of the answers and transcript.
- `.qualitylab/runs/<run-id>/reports/discovery.md` — observed routes, controls, site metadata, and API inventory.
- `.qualitylab/runs/<run-id>/test-plan.json` — selected suites and planned cases.
- `.qualitylab/runs/<run-id>/reports/run-summary.md` — human-readable totals and status.
- `.qualitylab/runs/<run-id>/reports/defect-report.md` — concise reproducible product defects.
- `.qualitylab/runs/<run-id>/reports/report.json` — complete machine-readable report.
- `.qualitylab/runs/<run-id>/screenshots/` — Playwright evidence.
- `.qualitylab/qualitylab.db` — SQLite run ledger.

To expose the run data through the REST API:

```bash
node bin/qualitylab.js serve --project ../MySite_Quality
```

Then query `GET /api/v1/runs`, `GET /api/v1/runs/<run-id>/intake`, `GET /api/v1/runs/<run-id>/tests`, `GET /api/v1/runs/<run-id>/findings`, and the other documented `/api/v1` resources.

### Non-interactive CI or another harness

Preview unresolved questions without prompting:

```bash
node bin/qualitylab.js questions --project ../MySite_Quality --non-interactive --json
```

CI may supply reviewed `intake.answers`, and REST clients may send `intake_answers` to `POST /api/v1/runs`. These are machine-to-machine integration options only. The normal engineer workflow is the one-question-at-a-time Intake Agent, which constructs and stores the JSON internally.

Codex is the default generation provider. `--agentic` requires generation and prioritizes distinct, complete journeys with observable outcomes. It has no default test quota. An explicit `--test-count 1..100` sets a minimum of distinct generated cases. Follow-up generation targets product evidence or uncovered acceptance criteria and stops when those gaps repeat.

Required Codex runs select functional suites from the requested profile and print the effective suite list before discovery. Use `--suites ui,e2e,accessibility,api,contract` to set that scope explicitly. Codex receives a strict output schema. A non-empty HTTP body is serialized as JSON for Codex and decoded before QualityLab validates or executes it.

Requirement files are copied into `docs/qualitylab-requirements/` inside the evidence project and become part of the application model. A URL-only target is treated as a black-box web application even when no source repository is available.

Every run starts with an intake interview before discovery. QualityLab asks where the application is hosted, whether the project contains approved source, what hosts/actions are authorized, which requirements and identities exist, what test data may change, and which operational limits apply. It writes a preliminary recommendation under `.qualitylab/runs/<run-id>/intake/`; discovery then verifies the assertions and the strategist produces the authoritative executable `test-plan.json`. General interview prose never enables mutation, destructive actions, hosts, or credentials. Only the dedicated identity prompts create credential references, and they do not broaden test safety permissions.

Interactive CLI runs use the adaptive wizard above and persist answers automatically. CI can provide reviewed `intake.answers`, and REST callers can provide `intake_answers`. Set `intake.requireAnswers=true` to fail closed when target, environment, source-access, or authorization context is missing. After discovery, QualityLab derives narrower clarification questions for missing measurable requirements, authentication roles, critical workflow boundaries, and objective oracles. Those later questions remain under `clarifications/` and can be controlled with `clarifications.requireAnswers`.

“Agentic” does not mean that an LLM decides pass or fail. Codex—or an explicitly operator-approved OpenCode, Claude Code, Pi, or command harness—performs application-specific reasoning and test generation; deterministic Playwright, HTTP, axe, schema, security, and adapter assertions remain the test oracle. Authenticated workflows still require credential configuration, mutation needs source code, and destructive/state-changing behavior remains blocked unless an isolated target is explicitly authorized.

## Agent definitions and reasoning layer

QualityLab's behavior is not stored in a chat or an implicit prompt. The versioned master definition is [`agents/qualitylab.agent.json`](agents/qualitylab.agent.json), supported by a shared contract, an orchestrator contract, eight specialist role contracts, runtime agent implementations under `src/agents/`, one authorized [tool registry](agents/tool-registry.json), and a strict [handoff schema](agents/schemas/handoff.schema.json). The CLI is only an interaction adapter; `src/agents/intake-agent.js` owns adaptive sequencing, evidence inspection, transcript persistence, and follow-up selection. The runtime validates and deep-freezes the definition at startup, uses it as the source of truth for profile membership and suite prerequisites, and records a composite SHA-256 covering the entire agent system in every run.

Each role transition is executable behavior: QualityLab verifies the required upstream files, hashes them, validates the handoff, and stores it under `.qualitylab/runs/<run-id>/handoffs/` before the downstream role can proceed. Run `npm run validate:agents` to check role structure, tool authorization and implementations, schema strictness, resource uniqueness, and one-to-one parity between executable suites and suite policies.

After discovery and clarification, the reasoning layer evaluates independent evidence signals before generation:

| Observed signal | Coverage enabled when selected by the profile | Correctly not applicable without it |
|---|---|---|
| Web UI | Playwright UI/E2E, WCAG, visual, input boundary, compatibility, security, journeys | Browser-only suites |
| REST API | Positive operations, contract, REST best practices, API boundary/failure matrix, fuzz, adversarial, reliability, performance | API-only suites |
| Source code | Static, native unit/component/integration/regression adapters, mutation, source security | Mutation and source-native suites |
| Roles plus identities | Authorization, ownership, and tenant-isolation matrix | Authenticated authorization coverage |
| Detected AI plus REST | Grounding, injection, disclosure, refusal, schema, and consistency evals | Application AI eval suite |
| Migrations or adapters | Data, observability, chaos, deployment, and stack-specific checks | Corresponding adapter suites |

Inferred suites with missing prerequisites are excluded and documented. An engineer's explicit suite selection is preserved, but missing prerequisites become high-severity planning gaps so unavailable coverage cannot be mistaken for a pass. The complete decision is written to `.qualitylab/runs/<run-id>/reasoning/decision-record.json` and `.md`, embedded in `test-plan.json`, stored in SQLite, and returned by `GET /api/v1/runs/<run-id>/reasoning`.

The intake interview and preliminary recommendation are available through `GET /api/v1/runs/<run-id>/intake`. They are intentionally separate from `GET /api/v1/runs/<run-id>/test-plan`: the former records operator context and candidate coverage, while the latter is based on verified discovery evidence.

## Testing technology stack

QualityLab separates its built-in, deterministic test engines from stack-specific adapters. Codex is the default reasoning harness, and a versioned command protocol supports other approved harnesses, but deterministic tools and assertions decide whether generated tests pass or fail.

| Capability | Technology | How QualityLab uses it |
|---|---|---|
| Runtime and orchestration | Node.js 22.13+, JavaScript ES modules | Discovery, planning, process lifecycle, safety policy, execution, evidence collection, and reporting |
| Agentic test-selection reasoning | Versioned `agents/qualitylab.agent.json` plus deterministic QualityLab reasoner | Evaluates surfaces, source, roles, workflows, AI, requirements, migrations, adapters, and safety; records selected/excluded suites, evidence, gaps, and the definition hash |
| QualityLab self-tests | Native Node.js test runner (`node --test`) | Unit and integration coverage for QualityLab itself |
| Browser and end-to-end testing | Playwright with Chromium, Firefox, and WebKit | Creates isolated contexts for every named identity, discovers and verifies each login flow, builds per-identity same-origin state graphs, executes generated multi-state journeys, repairs selectors deterministically, captures traces/screenshots, and validates outcomes |
| Boundary testing | Playwright plus native HTML constraint validation | Exercises empty, whitespace, Unicode, markup-like, long, minimum, maximum, below-minimum, and above-maximum values without destructive submission |
| Accessibility | `@axe-core/playwright` and Playwright keyboard checks | WCAG/axe rules, configured UI states, focus visibility, and keyboard reachability |
| API testing | Native Node.js HTTP/fetch facilities | Executes discovered API operations, negative cases, authentication, and generated HTTP tests |
| WordPress REST discovery | Native `/wp-json/` index parser | Converts every advertised WordPress route/method, including regex path parameters, into the same operation model used by API, contract, boundary, adversarial, reliability, and generated tests |
| API boundary and failure testing | QualityLab API boundary engine | Checks `OPTIONS` and `HEAD`, required parameters, empty values, Unicode, punctuation, length, numeric limits, and null handling. Authorized request-body properties receive the same input matrix. |
| REST API best-practices testing | QualityLab API governance engine | Discovers OpenAPI/Swagger documents and Swagger UI/ReDoc pages, audits version and operation metadata, identifies collection endpoints, verifies pagination contracts and live page-size behavior, checks pagination metadata and JSON media types, and validates unknown-route HTTP semantics |
| API contract testing | Redocly OpenAPI Core, Ajv with standard formats, and QualityLab HTTP checks | Lints the API description locally and validates observed statuses, response media types, and JSON bodies against the matching response schema |
| Property and fuzz testing | `fast-check` | Generates bounded payloads and parameters to find crashes, validation gaps, and unstable behavior |
| Gherkin/BDD | QualityLab-generated `.feature` files plus executable Playwright/API checks; optional Cucumber adapter | Produces traceable Given/When/Then scenarios and executes their machine-verifiable behavior |
| Visual regression | Playwright screenshots, `pixelmatch`, and `pngjs` | Compares screens with approved baselines and enforces pixel-difference thresholds |
| Authorization testing | QualityLab identity/permission matrix runner | Tests role, ownership, privilege, and tenant-isolation boundaries with independent browser/API clients for every identity; credentials may use environment references or the local ignored intake store |
| Adversarial testing | Playwright and the native HTTP client | Checks read-only behavior when required query inputs are absent or contain unusual printable text |
| Security testing | Built-in policy checks and optional Semgrep adapter | Checks HTTPS, headers, cookies, CORS, error disclosure, and source patterns |
| Performance testing | Playwright budgets plus optional k6 and Artillery adapters | Enforces page timing and transfer limits and attaches mature load/performance engines when configured |
| Reliability testing | QualityLab repeated-operation runner | Repeats safe operations to detect crashes, intermittent failures, and unstable responses |
| Mutation testing | Configured adapter such as Stryker or mutmut | Runs the application’s language-specific mutation engine, parses its score, and enforces a minimum threshold |
| Static analysis | Adapter commands such as ESLint, TypeScript, Ruff, mypy, or language compilers | Captures lint, type, compilation, and build failures as run evidence |
| Unit, component, integration, and regression testing | Adapters for Vitest, Jest, pytest, JUnit, Cypress, or project-native commands | Runs the target repository’s existing test layers without replacing their native frameworks |
| Data integrity and migration testing | Project-native adapter commands | Validates constraints, migrations, backup/restore behavior, and domain invariants |
| Concurrency testing | Project-native adapter commands | Exercises races, transactions, locking, idempotency, and duplicate requests |
| Compatibility testing | Playwright Chromium, Firefox, and WebKit projects | Executes configured viewport matrices and checks overflow, broken images, clipped controls/text, overlap, and cross-browser geometry differences |
| Observability testing | Configured log, metric, trace, and alert adapters | Validates correlation IDs, structured telemetry, alerts, and operational signals |
| Deployment testing | CI/deployment adapter commands | Runs deployment smoke, synthetic, canary, rollback, and post-deployment checks |
| Chaos testing | Controlled fault-injection adapters | Tests dependency failure, timeout, retry, recovery, and degraded-mode behavior in authorized environments |
| AI/application evaluations | JSON evaluation datasets and deterministic HTTP assertions | Checks expected status, required content, prohibited content, and structured response values |
| AI-generated tests and evals | Codex CLI first; operator-approved OpenCode, Claude Code, Pi, or versioned external command harness | Inspects relevant source and requirements in a sanitized copy, then returns schema-validated HTTP/browser test definitions with objective oracles; QualityLab never silently changes harnesses |
| Agentic follow-up loop | QualityLab orchestrator plus the selected generation provider | Observes failures and uncovered acceptance criteria, generates novel follow-up tests, enforces safety declarations, executes allowed cases, and persists each decision for a bounded number of iterations |
| Playwright evidence | Focused PNG capture | Captures scenario outcomes and failures. Exact duplicate images share one run artifact. |
| Run persistence | Native `node:sqlite` with WAL and foreign keys | Stores run IDs, timestamps, phases, plans, executions, findings, scores, events, and artifact metadata |
| Service interface | Native Node.js HTTP server, REST, and Server-Sent Events | Starts runs, queries history, downloads artifacts, and streams run events |
| Reports and CI interchange | JSON, HTML, detailed Markdown, human-readable issue Markdown, JUnit XML, and SARIF | Separates likely product defects from generated-selector/test-design failures while supporting engineers, CI, security scanning, and machine consumption |
| Run identifiers | ULIDs | Gives every run a unique, time-sortable identifier |

Stack-specific commands are declared as argument arrays under `adapters`; QualityLab does not execute shell strings. Their output is captured, redacted, hashed, and attached to the corresponding run. Missing required adapters fail closed instead of being reported as successful coverage.

Playwright, axe-core, fast-check, pixelmatch, and PNGJS are installed production dependencies. Optional tools add specialist checks. Lighthouse runs with accessibility, Schemathesis with contract, Cucumber with Gherkin, Semgrep with source security, and k6 or Artillery with performance. Adapter arguments may use `{web}`, `{api}`, `{project}`, and `{run}`. Supply adapter credentials through `{ "env": "VARIABLE_NAME" }` references.

Example:

```json
{
  "adapters": {
    "lighthouse": { "command": ["npx", "lighthouse", "{web}", "--output=json", "--output-path={run}/lighthouse.json", "--chrome-flags=--headless"] },
    "schemathesis": { "command": ["schemathesis", "run", "{api}/openapi.json"] },
    "cucumber": { "command": ["npx", "cucumber-js", ".qualitylab/generated-tests/gherkin"] },
    "semgrep": { "command": ["semgrep", "scan", "--config", "auto", "."] },
    "k6": { "command": ["k6", "run", "tests/performance.js"], "env": { "PERF_TOKEN": { "env": "QL_PERF_TOKEN" } } }
  }
}
```

Install only the tools appropriate to the target and environment. Configure external load tools with the approved target, request rate, and duration. QualityLab applies the adapter's timeout and captures its exit status and output.

### Agentic execution and screenshot evidence

When `generation.provider` is `codex`, `opencode`, `claude`, `pi`, or `command` and `agentic.enabled` is true, QualityLab performs a bounded observe-reason-act loop:

1. Discover the application and ingest requirement files, user-story IDs, and acceptance-criteria IDs.
2. Identify missing context and ask targeted clarification questions before generation.
3. Execute the deterministic plan and initial generated cases.
4. Observe failures, skipped checks, prior generated tests, and uncovered acceptance criteria.
5. Ask the selected generation harness for novel schema-constrained follow-up tests with explicit `requirement_ids`, `mutates_state`, and `destructive` declarations.
6. Reject duplicate or unsafe tests, execute permitted follow-ups, and repeat up to `agentic.maxIterations`.
7. Persist the questions, decisions, tests, events, screenshots, findings, and final reports under the same run ID.

With `--agentic`, coverage gates are enforced after all iterations. QualityLab measures executed pages, eligible controls, API operations, acceptance criteria, configured identities, selected Playwright browsers, generated assertions, and authenticated-session establishment. The default thresholds live under `coverage` and can be changed explicitly; asking an LLM for 100 tests never substitutes for these measurements. Coverage truth is stored in `coverage/coverage-summary.json`, included in `reports/run-summary.md`, persisted in SQLite, and exposed by `GET /api/v1/runs/<run-id>/coverage`.

Playwright captures screenshots during test execution according to `evidence.screenshots`. PNGs are stored in `.qualitylab/runs/<run-id>/screenshots/`, hashed, and registered in SQLite. Screenshots are marked `unreviewed` because they can contain application data and should be protected like other test evidence.

### UI and API exploration

The built-in `e2e` engine inventories links, buttons, forms, and inputs along the same-origin graph from `e2e.startPaths`. It exercises distinct visible controls from clean page states. Equivalent shared navigation and controls are logged with a reference to the original check for that identity. E2E uses the discovery results from the same run, so it doesn't perform those clicks again. External/download links, hidden/disabled controls, blocked paths, and unauthorized state-changing actions remain visible in the inventory.

### Automatic runtime discovery

The normal `run` command automatically performs deep discovery before planning and executing the tests. Open `.qualitylab/runs/<run-id>/reports/discovery.md` in the evidence project. The same run contains `runtime-discovery.json` for page and control transitions, `runtime-discovery/site-metadata.json` for metadata requests, and `application-model.json` for the combined model. Check `clarifications/questions.md` for requirements or expected behavior that could not be inferred.

When both surfaces are present, QualityLab can overlap read-only UI and API suites in independent execution lanes. A generated batch with only read-only checks can also run its browser and HTTP cases together. Each lane tracks its own active identity and the run shares credential resolution. Timing measurements, configured adapters, and runs with authorized writes or fixture hooks stay ordered. Lane events appear in `events.jsonl`. Set `execution.parallelSurfaces` to `false` to run suites in sequence.

Use `--requests-per-second 5` to set a shared per-host request budget for the built-in browser and HTTP clients. Paced requests stay on the configured application origins. The browser stops at redirects and excludes WebSocket handshakes in this mode, so redirect-dependent flows need a separately scoped run. Browser timings collected under pacing include its delays.

### Outcome checkpoints for browser journeys

Pass a project-owned JSON array with `--journeys ./journeys.json`, or store the array under `journeys` in the project's configuration. The regular run adds the journey suite when definitions are supplied. Include `journeys` in any explicit suite list.

```bash
node bin/qualitylab.js run --project ../MySite_Quality --profile deep \
  --journeys ../MySite_Quality/journeys.json
```

Each journey has an `id`, `name`, and ordered `steps`. A step can open a relative route, perform Playwright actions, capture numeric values, and assert the resulting state. For example, a pricing workflow can capture a source amount in one step and use `numberSum` to compare a later displayed total with the captured amount plus other displayed line items. Each expected outcome and screenshot is recorded separately. When a checkpoint fails, later checkpoints in the same journey appear as blocked and other journeys continue.

Use `readRequests` for application reads implemented as POST, with an exact path and a form field identifying the read. To allow a write, define its exact method, path and matching form fields in that step's `allowRequests` and authorize the same operation in the project's safety rules. Use `requireRequest` when dispatch is itself part of the checkpoint. A write allowance can be used once per checkpoint. Other writes are blocked. Write journeys require fixture cleanup or an explicitly isolated anonymous session with `sessionScoped: true`.

```json
[
  {
    "id": "PRICE-PREVIEW",
    "name": "Verify a price preview",
    "steps": [
      {
        "name": "Read the source amount",
        "open": "/items/example",
        "capture": [{ "name": "unitPrice", "selector": "[data-testid=price]", "scale": 2 }]
      },
      {
        "name": "Verify the preview total",
        "open": "/preview",
        "assert": [{
          "type": "numberSum",
          "expected": "The preview total equals two units plus the stated fee.",
          "actual": { "selector": "[data-testid=total]", "scale": 2 },
          "terms": [{ "ref": "unitPrice", "factor": 2 }, { "selector": "[data-testid=fee]", "scale": 2 }]
        }]
      }
    ]
  }
]
```

Use `visible`, `editable`, `textContains`, `textMatches`, `valueEquals`, `attributeEquals` or `urlMatches` for browser state. Use `numberChanged` to compare an amount with an earlier observation. Numeric checks parse displayed amounts into integer units using `scale` and may specify `decimal` and `group` separators. Selectors and expected behavior belong with the test project. Find the saved definitions in `journeys/checkpoints.json` and outcomes in `reports/playwright-journey-report.md`.

To inspect an application model and stop before generating or running tests, use the standalone discovery command from the QualityLab directory.

```bash
node bin/qualitylab.js discover --runtime --project ../MySite_Quality
```

Discovery uses Playwright to visit distinct screens and follow safe controls in isolated contexts for configured identities. It records what changed after an interaction, which controls were visible afterward, and which first-party requests it observed. It records computed fonts and colors on representative elements, file-input accept values, and response media types. The UI suite flags failed font loads and can enforce approved computed styles. The accessibility suite checks contrast.

For exact style checks, add `web.styleExpectations` to the evidence project's `.qualitylab.json`. Use the browser's computed values, for example `{"path":"/","selector":"h1","css":{"font-size":"32px","color":"rgb(24, 24, 24)"}}` as a list entry. Match values to the design system or acceptance criteria.

Discovery requests `robots.txt`, `sitemap.xml`, same-origin sitemap references, `/.well-known/security.txt`, and `/manifest.webmanifest`. It uses same-origin sitemap entries as route candidates within the crawler scope. Robots directives do not expand that scope. Approved login flows can establish a test session. Exploration after login blocks non-read HTTP methods and external navigation. The E2E suite reuses read-only observations and exercises separately authorized state changes during execution. Standalone discovery defaults to 40 route states per identity when `web.maxPages` is zero. Full runs honor the configured page budget.

`web.maxPages`, `exploration.maxLinksPerPage`, and `exploration.maxButtonsPerPage` use `0` for unlimited inventory. `exploration.testEveryLink` and `exploration.testEveryButton` enable action testing. Artifacts under `runtime-discovery/` contain the executed and reused actions per identity.

`evidence.screenshots: "focused"` is the default. Generated browser scenarios capture one outcome image with the test ID. Identical PNGs are saved once under `screenshots/by-suite/` and reused through artifact references in the run log. The legacy `"all"` setting uses focused evidence. Use `"diagnostic"` for navigation and step images, or `"none"` to disable PNGs during test execution.

The `api` engine runs the normal case for every discovered operation. The `api-boundary` engine then tests each operation and every discovered path, query, and non-sensitive header parameter independently, so one parameter can no longer hide untested parameters later in the schema. Required values are omitted one at a time. Cookie and security-sensitive header parameters remain inventoried but are not altered, and mutating operations remain explicit safety skips until enabled. Its operation/parameter/check matrix is written to `api-exploration.json`.

The `api-best-practices` engine is enabled in the smoke, standard, deep, and release profiles whenever a REST API surface is present. It creates separately labeled REST API governance findings for:

- missing or invalid OpenAPI 3.x/Swagger 2.x machine-readable contracts;
- missing Swagger UI, ReDoc, or equivalent interactive documentation;
- missing API version declarations, stable unique `operationId` values, or documented 4xx/default responses;
- collection operations without page/limit, offset/limit, or cursor pagination;
- page-size requests that return more records than requested, oversized pages that are not rejected or capped, and negative paging values that produce server errors;
- next-page or cursor requests that fail, return no items after the API advertised more, or repeat a record ID from the previous page;
- paginated responses without `Link`, total/count, next-page, cursor, or equivalent metadata;
- successful collection responses without a JSON media type; and
- unknown routes that incorrectly return success or a server error.

Collection endpoints are identified from OpenAPI response schemas, pagination parameters, and list/search operation semantics. Single-resource endpoints are not required to implement pagination. Auth-protected collection checks are reported as explicit skips until credentials are configured. The complete machine-readable audit is written to `api-best-practices.json` in the run directory.

Include both `contract` and `api-best-practices` in custom suite selections to check the contract and pagination together. Redocly writes rule IDs, severities, and document locations to `openapi-lint.json`. The linter runs locally on the supplied document and reports unresolved external references. Supply a bundled contract for cross-file references. Live checks select the response definition by HTTP status and media type, then validate JSON fields, types, and constraints. Lint findings concern the specification. A mismatch from a live response is recorded against the operation that produced it.

```json
{
  "api": {
    "baseURL": "https://api.example.test",
    "openapi": "/openapi.json",
    "bestPractices": {
      "requireOpenApi": true,
      "requireDocumentationUi": true,
      "requireVersioning": true,
      "requireOperationIds": true,
      "requireErrorResponses": true,
      "requirePaginationMetadata": true,
      "maximumPageSize": 100,
      "maxCollectionOperations": 0,
      "openapiPaths": ["/internal/openapi.json"],
      "documentationPaths": ["/developer/reference"]
    }
  },
  "suites": ["api", "api-best-practices", "api-boundary", "contract"]
}
```

The requirements default to `true` so missing practices are flagged instead of silently treated as coverage. An API that intentionally omits a public documentation UI or uses a different governance policy can disable only the corresponding requirement. `maxCollectionOperations: 0` means every identified collection is tested.

Run the REST governance audit by itself against any API:

```bash
node bin/qualitylab.js init \
  --project ../MyApi_Quality \
  --api-url https://api.example.test

node bin/qualitylab.js run \
  --project ../MyApi_Quality \
  --suites api-best-practices \
  --generator none
```

QualityLab automatically tries the configured discovery URL and conventional `/openapi.json`, `/swagger.json`, `/swagger/v1/swagger.json`, `/v3/api-docs`, and `/api-docs.json` endpoints. When it finds a usable contract, all functional, boundary, and contract suites reuse the discovered operation inventory.

```json
{
  "web": { "maxPages": 0 },
  "api": { "maxOperations": 0 },
  "exploration": {
    "testEveryLink": true,
    "testEveryButton": true,
    "maxLinksPerPage": 0,
    "maxButtonsPerPage": 0,
    "interactionTimeoutMs": 5000,
    "settleMs": 250
  },
  "safety": {
    "allowDataMutation": false,
    "allowDestructive": false,
    "allowedHosts": [],
    "mutationRules": []
  }
}
```

Keep the global mutation flags false for least privilege. To authorize a reversible workflow such as a disposable test cart, add a narrow rule and cleanup hook instead of enabling every mutation:

```json
{
  "safety": {
    "allowDataMutation": false,
    "allowDestructive": false,
    "allowedHosts": ["staging.example.test"],
    "mutationRules": [{
      "id": "disposable-session-state",
      "surface": "browser",
      "pathPattern": "^/(workspace|products|cart)(/|$)",
      "actionPattern": "add|edit|quantity|draft",
      "effect": "allow",
      "classification": "reversible",
      "cleanup": "browser-context"
    }]
  },
  "testData": { "cleanup": "browser-context" }
}
```

API rules may also constrain `methods`. Remote mutations still require every owned hostname in `allowedHosts`. Destructive behavior requires a matching rule with `classification: "destructive"` or both global mutation/destructive flags, and should be used only in an isolated disposable environment.

Generated test definitions are retained inside the target application project. Reusable Gherkin assets are written to `.qualitylab/generated-tests/gherkin/`. Executable DSL cases are written both to the immutable run directory at `.qualitylab/runs/<run-id>/generated-tests/` and to `.qualitylab/generated-tests/<provider>/<run-id>-iteration-<n>.json`; `latest.json` points to the newest generated set. The provider directory is `codex`, `opencode`, `claude`, `pi`, or `command`. These JSON files are the exact tests executed by QualityLab and include identity, selectors, requests, actions, assertions, risk IDs, acceptance-criteria IDs, and safety declarations.

Use `replay --run <run-id> --generated` to execute a saved read-only functional batch against its original targets. This uses the saved manifest and tests and creates a new run with screenshots and reports. Add `--exclude-tests QLG-001,QLG-002` to skip cases already exercised, or `--dry-run` to preview the selection. If generation stopped after the Codex response was saved, replay validates that response before execution.

Standalone accessibility source is written to `.qualitylab/generated-tests/accessibility/wcag.spec.mjs`. It runs the configured WCAG 2.0, 2.1, and 2.2 A/AA axe tags, keyboard-focus checks, every discovered screen, and configured interactive states. New accessibility screenshots are registered under `.qualitylab/runs/<run-id>/screenshots/by-suite/accessibility/`.

### Generic workflow generation

QualityLab has no application-domain-specific journeys in its core. It authenticates every configured identity in an isolated context, builds identity-tagged runtime state graphs from pages and safe control transitions, ingests the target's requirements, asks for critical workflow boundaries when needed, and lets the configured generation provider propose schema-constrained browser/API cases. Each generated test can select an exact identity such as `customer` or `admin`. QualityLab writes the validated Playwright mirror to `.qualitylab/generated-tests/playwright/latest.spec.mjs` and traceable BDD scenarios to `.qualitylab/generated-tests/gherkin/application.feature`. The standalone Playwright mirror resolves the same local or environment-backed references; no credential value is embedded in generated source.

```json
{
  "suites": ["e2e", "gherkin", "boundary", "accessibility", "adversarial", "security"],
  "e2e": {
    "startPaths": ["/", "/workspace/", "/review/"],
    "blockedPaths": ["/logout", "/delete", "/reset"]
  },
  "gherkin": { "includeGeneratedTests": true, "minimumScenarios": 100 },
  "boundary": { "maxScreens": 20, "maxInputsPerScreen": 15 }
}
```

Another harness may either invoke the QualityLab CLI/REST API or run the emitted Playwright spec and consume JUnit/SARIF/JSON. The authoritative run ledger remains SQLite. Every run always ends with a concise `reports/run-summary.md`. Human issue triage is `reports/issues-human-readable.md`; every individual pass and failure is also flattened into `reports/passing-checks.log` and `reports/failing-checks.log`.

Confirmed product findings are written to `reports/defect-report.md` and `reports/defects.json` in a concise format: testing type, scenario, expected result, actual result, and evidence. Third-party analytics/telemetry failures, generated-test defects, setup noise, coverage gaps, and REST standards/governance observations are separately labeled and excluded from product-defect counts and points; all remain available in `issues-human-readable.md`, `report.json`, SQLite, and engineering logs. Equivalent route/status failures are grouped across suites instead of inflating the count. Suites may supply exact scenario, expected, actual, and evidence metadata; otherwise the reporter derives conservative descriptions from the target, suite, route, and check name.

Playwright workflow coverage is documented separately in `reports/playwright-journey-report.md`. It lists every E2E, Gherkin, and generated browser check with its suite, status, scenario, expected result, actual result, and screenshot evidence root.

Known-bug lists and golden sets are evaluation-only data. Put structured `.json` or `.jsonl` datasets under `.qualitylab/registries/`; post-run comparisons are written under `.qualitylab/evaluations/<run-id>/` and the immutable run directory. QualityLab creates a sanitized temporary generation workspace that physically excludes `.qualitylab`, `QualityLab-Artifacts`, environment files, private-key files, and symlinks. The evaluator opens the registry only after deterministic tests, initial generation, and agentic follow-ups have finished and the execution-evidence hash has been frozen.

Each golden case declares deterministic matching signals rather than an LLM prompt:

```json
{
  "version": 1,
  "id": "workflow-golden",
  "name": "Workflow holdout defects",
  "cases": [{
    "id": "BUG-001",
    "title": "Approval state is not persisted",
    "severity": "high",
    "match": {
      "suites": ["e2e"],
      "routes": ["/reviews"],
      "all": ["approval state"],
      "any": ["pending", "not persisted", "incorrect"]
    }
  }]
}
```

After the run, every golden case is classified as `exact`, `adjacent-oracle-gap`, `blocked`, `exercised-not-observed`, or `not-covered`. Recall is exact detections divided by total golden cases. The evaluator reports unmatched QualityLab findings separately; it does not call them false positives unless the dataset explicitly represents an exhaustive specification.

```json
{
  "evaluation": {
    "enabled": true,
    "directory": ".qualitylab/registries",
    "requireDataset": false,
    "minimumRecall": 80,
    "failBelowMinimum": true
  }
}
```

`evaluation.directory` is intentionally restricted to `.qualitylab/registries`. `minimumRecall` accepts a fraction from `0` through `1`, or a percentage greater than `1` through `100`. When `failBelowMinimum` is false, a below-target evaluation is reported without changing the application run status.

The isolation and matching protocol is documented in [`docs/GOLDEN_SET_EVALUATION.md`](docs/GOLDEN_SET_EVALUATION.md).

WordPress REST targets can be discovered without an OpenAPI document:

```json
{
  "api": {
    "baseURL": "https://example.test",
    "openapi": "/wp-json/",
    "discovery": "wordpress",
    "includeNamespaces": ["workspace/v1", "my-application/v1"],
    "maxOperations": 0
  },
  "suites": ["api", "api-boundary", "contract", "adversarial", "security", "reliability"]
}
```

`/wp-json/` is the WordPress REST discovery index, not a Swagger/OpenAPI document. QualityLab records that provenance and uses the advertised namespaces, routes, methods, and argument metadata. `includeNamespaces` is an allowlist; use it to exclude unrelated plugin/admin APIs. `excludeNamespaces` is also available when a denylist is more convenient. `maxOperations: 0` means every selected operation. GET/HEAD routes receive live success and boundary requests. POST/PUT/PATCH/DELETE routes are discovered and checked with non-mutating `OPTIONS` and safe rejection requests unless a global or narrowly scoped safety rule authorizes the exact target behavior.

If `api-best-practices` is selected for a WordPress REST target, the absence of a separate OpenAPI/Swagger contract or documentation UI is intentionally reported as a finding. Disable `api.bestPractices.requireOpenApi` or `requireDocumentationUi` only when that omission is an approved API policy.

```json
{
  "evidence": { "screenshots": "focused", "fullPageScreenshots": true },
  "agentic": { "enabled": true, "maxIterations": 2 },
  "generation": { "provider": "codex", "required": true }
}
```

### Adversarial testing stack

The `adversarial` suite checks how the application handles ordinary misuse. The native HTTP client varies one documented query parameter at a time on GET and HEAD operations. It omits a required parameter or supplies unusual printable text, then checks for server errors and error details in the response. Playwright opens discovered same-origin screens with an unexpected query value and checks for navigation or JavaScript errors. `adversarial.mode` accepts `safe`.

Use the boundary suites for field-level limits and authored journeys for specific workflow rules. The security suite inspects transport, browser security headers, cookies, CORS, and error disclosure. With source access, it can also inspect the source and run an optional Semgrep adapter. Application data changes require separate authorization for the exact operation and appropriate fixture cleanup.

## Run it

```bash
npm ci
npx playwright install chromium

node bin/qualitylab.js run \
  --project /path/to/application \
  --target http://127.0.0.1:5173 \
  --api-url http://127.0.0.1:8000 \
  --profile standard
```

Codex is the default provider and reuses its existing login, so QualityLab itself does not need an API key:

```bash
codex login status
node bin/qualitylab.js run --project /path/to/application \
  --target http://127.0.0.1:5173 \
  --agentic
```

`run --agentic` and `doctor` use the same generation-readiness flow. QualityLab asks Codex for its visible model catalog and tries every candidate up to `generation.codex.maxModelAttempts` (default `10`) in catalog priority order. If Codex still cannot generate, it detects OpenCode, Claude Code, and Pi using local version checks. In an interactive terminal it then asks which one it has permission to probe and use as the fallback. It never silently switches providers or sends application context to an unapproved harness. The approval, timestamp, Codex diagnostic, and selected fallback are saved in `.qualitylab.json`; `generation.provider` remains `codex`, so each run still tries Codex first. Running `doctor` beforehand is useful but not required.

```bash
node bin/qualitylab.js doctor --project /path/to/application
```

## Where the LLM is used

The LLM is optional and is used only for reasoning over an unfamiliar application: understanding workflows and risks, deriving application-specific negative and abuse cases, and generating executable HTTP/browser tests. When AI behavior is detected, it also derives evals from relevant source, prompts, schemas, requirements, and existing tests. Those evals target grounding, prompt injection, sensitive-data disclosure, refusal behavior, malformed model output, and consistency with objective assertions.

### Other generation harnesses

The built-in provider names are `codex`, `opencode`, `claude`, `pi`, `command`, and `none`. Codex is first. Doctor may persist `opencode`, `claude`, or `pi` as the approved fallback only after explicit approval. These native adapters run in the same sanitized temporary project copy and their output passes the same schema, safety, path, and objective-oracle validation as Codex.

Use `command` for Gemini CLI, an internal enterprise agent, or another approved local wrapper. QualityLab never constructs a shell string. It executes the configured argument array directly, writes a versioned request and JSON Schema into the run directory, and expects the harness to write the result file.

```json
{
  "generation": {
    "provider": "command",
    "required": true,
    "command": {
      "name": "enterprise-agent",
      "argv": ["node", "tools/qualitylab-harness.mjs", "{request}", "{schema}", "{output}"],
      "healthcheckArgv": ["node", "tools/qualitylab-harness.mjs", "--health"],
      "timeoutMs": 900000
    }
  }
}
```

Available placeholders are `{request}`, `{schema}`, `{output}`, `{project}`, and `{iteration}`. The same paths are also supplied as `QUALITYLAB_GENERATION_REQUEST`, `QUALITYLAB_GENERATION_SCHEMA`, `QUALITYLAB_GENERATION_OUTPUT`, `QUALITYLAB_PROJECT_DIR`, and `QUALITYLAB_GENERATION_ITERATION`. The harness must write `{ "notes": [], "tests": [] }` conforming to the supplied schema. Unknown fields, duplicate IDs, absolute URLs, credential headers, unsupported methods/actions/assertions, undeclared mutating HTTP methods, and destructive `DELETE` requests are rejected before execution.

External harness configuration is trusted executable configuration. Keep it under engineer/CI control, run the harness read-only where possible, and never accept an arbitrary command from a remote REST request. The REST API may select a preconfigured provider but cannot supply command arguments.

Execution is not delegated to the LLM. Playwright, axe, OpenAPI validation, fuzzing, mutation engines, security tools, performance budgets, assertions, SQLite persistence, scoring, and reports remain deterministic. With generation disabled, all configured deterministic suites still run.

Run selected suites or a fully configured deep profile:

```bash
node bin/qualitylab.js run --project /path/to/application \
  --target http://127.0.0.1:5173 \
  --suites ui,e2e,accessibility,visual,performance

node bin/qualitylab.js run --project /path/to/application --profile deep
```

Inspect persisted runs:

```bash
node bin/qualitylab.js runs --project /path/to/application
node bin/qualitylab.js show --project /path/to/application --run <run-id>
```

## REST API

```bash
node bin/qualitylab.js serve --project /path/to/application --host 127.0.0.1 --port 8787

curl http://127.0.0.1:8787/api/v1/runs
curl http://127.0.0.1:8787/api/v1/runs/<run-id>/reasoning
curl http://127.0.0.1:8787/api/v1/runs/<run-id>/coverage
curl http://127.0.0.1:8787/api/v1/runs/<run-id>/findings
curl http://127.0.0.1:8787/api/v1/runs/<run-id>/evaluations
curl -N http://127.0.0.1:8787/api/v1/runs/<run-id>/events/stream
```

Remote binding requires `QUALITYLAB_API_TOKEN` or `--token`. CORS is not enabled automatically.

## Profiles

| Profile | Purpose |
|---|---|
| `smoke` | Fast API, UI, and accessibility confidence |
| `standard` | Broad black-box contract, workflow, WCAG, Gherkin, boundary, fuzz, adversarial, security, performance, concurrency, and Chromium/Firefox/WebKit compatibility coverage |
| `deep` | Full source, mutation, performance, data, concurrency, compatibility, observability, chaos, and eval coverage |
| `attack` | Authorized hostile-input, security, authorization, and reliability testing |
| `release` | Deep coverage plus deployment, canary, rollback, and synthetic adapters |

Profiles are surface-aware. Tests that do not apply are documented in the plan. A selected test that cannot execute is a failure by default.

## Engines

Built-in engines cover API behavior, REST best-practices governance, OpenAPI contracts, pagination, UI, safe runtime exploration, WCAG/axe plus keyboard reachability, visual regression, executable generated Gherkin scenarios, property fuzzing, adversarial inputs, source security scanning, performance budgets, reliability repetitions, and deterministic application/AI eval cases.

Stack- and environment-specific engines are configured under `adapters`: static analysis, unit, component, integration, regression, data integrity, concurrency, compatibility, observability, deployment, and chaos. Adapter commands are argv arrays, never shell strings; output is captured, redacted, hashed, and attached to the run.

## Run data

```text
<project>/.qualitylab/
├── qualitylab.db
├── app.json
├── generated-tests/
├── registries/                 # hidden holdout inputs; never sent to a generator
├── evaluations/<run-id>/       # reusable post-run comparisons
├── visual-baselines/
└── runs/<run-id>/
    ├── run.json
    ├── events.jsonl
    ├── qualitylab.log
    ├── application-manifest.json
    ├── application-model.json
    ├── reasoning/
    │   ├── decision-record.json
    │   └── decision-record.md
    ├── test-plan.json
    ├── runtime-exploration.json
    ├── api-exploration.json
    ├── api-best-practices.json
    ├── generated-tests/
    ├── evaluations/
    ├── screenshots/
    ├── logs/
    └── reports/
        ├── report.json
        ├── report.md
        ├── report.html
        ├── report.sarif.json
        ├── issues-human-readable.md
        ├── defect-report.md
        ├── defects.json
        ├── playwright-journey-report.md
        └── junit.xml
```

SQLite stores structured state and relationships. Large evidence remains in immutable run-scoped files whose paths, hashes, sizes, media types, and redaction status are stored in the database.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Engineering Guide](docs/ENGINEERING_GUIDE.md)
- [Agent definitions](agents/README.md)
- [Holdout evaluation isolation](docs/GOLDEN_SET_EVALUATION.md)
- REST schema: `GET /openapi.json` while the service is running

## Development

```bash
npm run validate:agents
npm test
node bin/qualitylab.js list
node bin/qualitylab.js doctor --project /path/to/application
```

Repository tool placement is intentional: `src/tools/` contains small reusable runtime utilities, `tools/` contains engineer/CI maintenance scripts, `bin/` contains supported CLI entry points, and `test/` contains verification and fixtures. Long-running server lifecycle code remains separate from the bounded command runner because their timeout, streaming, and termination semantics differ.

Commit reusable source, agent definitions, reference examples, documentation, and repository fixtures. Keep the lockfile with dependency changes so a fresh checkout can use `npm ci`. Generated tests, run databases, reports, screenshots, traces, and local intake credentials belong under `.qualitylab/` in the evidence project. Add `.qualitylab/` to that project's ignore file if it uses Git. Keep provider sign-in state and API keys in the harness's local credential store or in environment variables. Store external evaluation sets outside the run and generation inputs.
