# QualityLab Engineering Guide

## First run

```bash
node bin/qualitylab.js init \
  --project /absolute/path/to/application-quality \
  --target https://example.test \
  --requirements /absolute/path/to/user-stories.md \
  --agentic

node bin/qualitylab.js questions --project /absolute/path/to/application-quality
node bin/qualitylab.js doctor --project /absolute/path/to/application-quality
node bin/qualitylab.js run --project /absolute/path/to/application-quality --profile standard --agentic
```

`--project` is the source/evidence and persistence root. It may be a real source repository or an otherwise empty directory for black-box testing. `--target` is the running website. `--requirements` is repeatable and imports the supplied document into `docs/qualitylab-requirements/`. The command exits `0` only when the run passes.

Interactive runs begin with an adaptive operator interview covering target hosting/environment, source access, authorization scope, requirements, identities, test data, and operational constraints. Run `qualitylab questions --project <path>` to conduct it before execution. The runtime Intake Agent asks one question at a time and saves each answer internally; the CLI only renders prompts and engineers do not edit or construct JSON. When the agent finds imported requirements or API URLs, it proposes them, inspects accepted evidence, detects authentication/login candidates and roles, and uses that result to choose later questions. Each detected role receives its own credential prompts and independent browser/API execution state.

Each response is atomically persisted to `.qualitylab.json`: `intake.answers` contains resumable current values and `intake.interview.entries` contains the full ordered, timestamped question-and-answer transcript. The transcript and preliminary candidate-suite recommendation are copied into `intake/` in the immutable run directory. Configure `intake.requireAnswers=true` when CI must stop unless the required context is supplied through reviewed `intake.answers` or REST `intake_answers`. Use `questions --non-interactive --json` to retrieve unresolved questions in automation without prompting; unresolved required scope prevents that preview from contacting the target.

Browser authentication supports conventional server routes and hash-routed single-page applications. QualityLab expands approved login paths into both forms, follows discovered sign-in links, waits for client-rendered controls, and verifies that submission leaves the login state. Different identities may reuse the same form with separate credentials; a nonexistent role-specific path falls back to the shared approved login candidates.

QualityLab compares the Sign in control on the same entry page before and after login and saves both screenshots under `screenshots/by-suite/browser-authentication/`. The visibility check has its own result in `suite-browser-authentication.json`. If the entry page lacks a detectable control, the check is skipped. A profile can specify `browserForm.success.signInSelector` for a custom or localized sign-in control.

Discovery verifies those operator assertions. Only then does the strategist produce the authoritative executable plan. Additional post-discovery questions for requirements, authenticated roles, critical workflow boundaries, or objective oracles are written to `clarifications/questions.json` and `.md`; `clarifications.requireAnswers=true` can fail closed at that later gate.

`doctor` performs a real minimal Codex generation probe when `generation.provider=codex`; authentication status by itself is not considered sufficient. If the account cannot use the configured/default model, set `generation.codex.model` to an available model or authenticate Codex with an API key that has the required model access. Optional generation problems are warnings because deterministic fallback is enabled by default; they become failures when `generation.required=true` or `--agentic` is used.

## Agentic reasoning and test selection

The executable agent system uses reviewed contracts under `agents/` and runtime implementations under `src/agents/`. The master definition, shared contract, orchestrator contract, eight specialist role definitions, authorized tool registry, and strict handoff schema constrain the implementation. `src/agents/intake-agent.js` is the runtime Intake Agent; the CLI and REST API remain adapters. All resources are packaged with QualityLab, validated at module startup or by the repository validator, deep-frozen where executable, and covered by one composite content hash. Test profile and prerequisite changes belong there with tests—not in chat history, a provider prompt, or a second planner condition table.

Before opening a pull request that changes agent behavior, run:

```bash
npm run validate:agents
npm test
```

The validator checks required operating sections, registered implementation files, per-role tool authorization, handoff-schema strictness, unique resources, and exact suite-policy parity. Successful runs persist six ordered, content-addressed handoffs from intake through reporting under `.qualitylab/runs/<run-id>/handoffs/`.

Interactive engineers should use the wizard. The following declarative form is reserved for reviewed CI configuration and automation:

```json
{
  "intake": {
    "interactive": true,
    "requireAnswers": true,
    "answers": {
      "environment": "staging; owned by the application team",
      "sourceAccess": "source-assisted; source is in this project root",
      "authorizationScope": "staging.example.test; test accounts; no destructive actions",
      "requirements": "docs/qualitylab-requirements/release.md",
      "identities": "member, administrator",
      "testData": "isolated tenant reset after each run",
      "constraints": "maximum 10 requests/second"
    }
  }
}
```

General prose answers influence recommendations and expose gaps. They do not turn on `safety.allowDataMutation`, `safety.allowDestructive`, add `safety.allowedHosts`, or configure credentials. Dedicated per-identity credential prompts may store references in `.qualitylab.json`; direct test values are isolated in the git-ignored `.qualitylab/intake-credentials.json` with owner-only permissions.

For every run, QualityLab evaluates:

- runtime surfaces (`web_ui`, `rest_api`, and service signals);
- indexed source and migration availability;
- imported user stories and acceptance criteria;
- detected roles and configured authentication identities;
- stateful workflow and AI behavior signals;
- configured stack-specific adapters and generation provider.

The reasoner selects only profile suites whose prerequisites exist. Explicit suite overrides remain selected so engineer intent is not discarded, but missing prerequisites are reported as high-severity gaps and the relevant engine must fail or skip honestly. For example, mutation without source remains an explicit failed/unavailable request; it is never replaced with simulated black-box mutation.

Inspect the decision before or after execution:

```text
.qualitylab/runs/<run-id>/reasoning/decision-record.json
.qualitylab/runs/<run-id>/reasoning/decision-record.md
GET /api/v1/runs/<run-id>/reasoning
```

The record includes evidence signals, suite-by-suite dispositions, unmet prerequisites, recommendations, gaps, and the agent-definition version/hash. The bounded application model and this reasoning—not hidden evaluation answers—are available to the generation provider.

## Test generation providers

Codex is the default optional provider. QualityLab does not need an API key at startup, and deterministic discovery, planning, and built-in suites remain available when the optional provider cannot run.

For generated tests, install and authenticate Codex once:

```bash
codex login
codex login status
```

Codex can use an existing ChatGPT sign-in. API-key authentication is optional and is mainly useful for programmatic/CI usage:

```bash
printenv OPENAI_API_KEY | codex login --with-api-key
```

The default configuration is:

```json
{
  "generation": {
    "provider": "codex",
    "required": false,
    "fallbackToDeterministic": true,
    "codex": {
      "executable": "codex",
      "model": null,
      "timeoutMs": 900000,
      "ignoreUserConfig": true
    }
  }
}
```

Or enable it for one run:

```bash
node bin/qualitylab.js run --project /path/to/application \
  --target http://127.0.0.1:5173 \
  --agentic
```

QualityLab invokes `codex exec` with a read-only sandbox and ephemeral session, passes a bounded application model and test plan, validates the response against a JSON Schema, and executes the returned HTTP/browser test DSL. Codex credentials remain managed by Codex; QualityLab never reads or stores them.

Codex is used for application-specific reasoning and test generation, not as the test executor or source of pass/fail truth. If application intelligence finds AI markers, Codex inspects relevant read-only source and requirements and derives executable eval cases for grounding, injection resistance, disclosure, refusal boundaries, malformed output, and consistency. Every generated case must still contain an objective machine-checkable oracle.

With `agentic.enabled=true`, QualityLab feeds failures and uncovered acceptance-criteria IDs back into the selected provider for a bounded number of follow-up iterations. Generated cases must declare whether they mutate state or are destructive. QualityLab blocks those cases unless the corresponding safety setting is explicitly enabled. The complete decision trail is stored in `agentic/decisions.json` inside the run directory.

Agentic runs perform their own generation preflight; `qualitylab doctor` exposes the same flow as a standalone readiness check. QualityLab first tries Codex with the visible model catalog. If Codex cannot generate, the Harness Selection Agent detects OpenCode, Claude Code, and Pi with local version checks, shows the available choices, and asks the operator which single harness QualityLab may probe and use. No application context is sent to an alternative before that approval. Non-interactive execution reports the choices and exits failed when generation is required; it never chooses on the operator's behalf. The decision is persisted under `generation.selection`.

The approved native fallback is saved as `opencode`, `claude`, or `pi` while `generation.provider` remains `codex`; every run therefore tries Codex before the fallback. Native harnesses run only in QualityLab's sanitized temporary project copy and must return the same validated test document as Codex. REST requests cannot directly select one until doctor has recorded matching operator approval.

### External command harness

Use `generation.provider=command` for another approved agent or enterprise model gateway:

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

QualityLab writes a `qualitylab-generator-v1` request, the exact output JSON Schema, and an output destination into the immutable run directory. The adapter receives those paths through placeholders and `QUALITYLAB_GENERATION_*` environment variables. It must write JSON to the output destination. QualityLab then performs independent structural, credential, route, method, mutation, destruction, selector, assertion, blocked-path, and minimum-count validation before any generated test can execute.

The command is an argv array and is never evaluated through a shell. It is still trusted executable configuration: keep it under engineer or CI control and run third-party harnesses in a read-only sandbox. Remote REST callers may choose only a provider already configured by the project; they cannot submit an arbitrary command.

All Playwright-backed suites automatically capture a full-page screenshot after navigation and before each page closes. Evidence is stored under `screenshots/` in the run directory and registered in SQLite with its SHA-256 hash. Treat these artifacts as potentially sensitive application data.

Accessibility also emits a standalone Playwright/axe suite at `.qualitylab/generated-tests/accessibility/wcag.spec.mjs`. Run-scoped images are duplicated into `screenshots/by-suite/accessibility/` for easy review without losing the canonical registered screenshot artifacts.

## Core configuration

```json
{
  "name": "my-application",
  "profile": "standard",
  "web": { "baseURL": "http://127.0.0.1:5173", "maxPages": 100, "timeoutMs": 15000 },
  "api": {
    "baseURL": "http://127.0.0.1:8000",
    "openapi": "/openapi.json",
    "bestPractices": {
      "requireOpenApi": true,
      "requireDocumentationUi": true,
      "requirePaginationMetadata": true,
      "maximumPageSize": 100
    }
  },
  "servers": [
    {
      "name": "web",
      "command": ["npm", "run", "dev", "--", "--host", "127.0.0.1"],
      "url": "http://127.0.0.1:5173",
      "timeoutMs": 120000
    }
  ],
  "execution": { "failOnSkipped": true },
  "safety": { "allowDestructive": false, "allowDataMutation": false, "allowedHosts": [] }
}
```

## Reusing the browser harness for another application

Supply application requirements and safe entry points under `e2e.startPaths`. Discovery inventories the reachable UI, and the selected generation provider creates application-specific cases in the validated browser/API DSL. For explicitly defined outcomes, put checkpoint journeys in the evidence project and pass `--journeys` when running. The adversarial suite uses read-only functional misuse checks. State-changing scenarios need explicit target and operation authorization.

The reusable artifacts are:

```text
.qualitylab/generated-tests/playwright/latest.spec.mjs
.qualitylab/generated-tests/gherkin/application.feature
.qualitylab/generated-tests/accessibility/wcag.spec.mjs
.qualitylab/runs/<run-id>/reports/issues-human-readable.md
```

External harnesses can call `POST /api/v1/runs`, poll `GET /api/v1/runs/{id}`, read findings and artifacts from the REST API, or execute the standalone Playwright source. Keep QualityLab's JSON/SQLite record as the authoritative result because it includes safety decisions, screenshots, hashes, and agentic iterations.

For a black-box target without source, select `ui,e2e,accessibility,visual,gherkin,boundary,adversarial,security,performance,reliability,compatibility,concurrency`. Mutation, unit, and static suites are correctly not applicable until source or adapters are supplied.

For WordPress, point `api.openapi` at `/wp-json/` and set `api.discovery` to `wordpress`. This endpoint is a WordPress REST discovery index, not Swagger/OpenAPI. Set `api.includeNamespaces` to the application-owned namespaces so unrelated plugin/admin APIs are excluded; `api.excludeNamespaces` provides denylist filtering. Use `api.maxOperations: 0` to test every selected route/method. `api` covers reachable/success behavior, `api-best-practices` records missing OpenAPI/Swagger documentation and pagination as governance observations, `api-boundary` covers malformed and limit values, and `contract` checks the discovered method inventory. Mutating methods are represented and safely probed but execute only when a global or narrowly scoped safety rule authorizes the exact target behavior and required cleanup. Disable a best-practice requirement only when its omission is an approved API policy decision.

For full black-box UI inventory, keep `web.maxPages`, `exploration.maxLinksPerPage`, and `exploration.maxButtonsPerPage` at `0`. QualityLab inventories the same-origin graph, exercises distinct controls, and records repeated appearances with a reference to the first check. E2E reuses that identity's discovery results. Focused screenshots record scenario outcomes, deduplicate exact images, and keep the before-and-after sign-in evidence. Use `evidence.screenshots: "diagnostic"` when investigating an individual transition.

API coverage follows the same rule: `api.maxOperations: 0` selects every discovered operation, `api-best-practices` audits every identified collection when `maxCollectionOperations` is `0`, and `api-boundary` independently applies its full matrix to every path, query, and non-sensitive header parameter. The operation/parameter matrix is stored in `api-exploration.json`; REST governance evidence is stored in `api-best-practices.json`. Enable data mutation only against an authorized disposable environment; DELETE additionally requires `allowDestructive`.

## Deep-suite adapters

QualityLab owns orchestration and evidence while applications declare stack-specific commands:

```json
{
  "adapters": {
    "static": { "commands": [{ "name": "eslint", "argv": ["npm", "run", "lint"] }] },
    "unit": { "command": ["npm", "run", "test:unit"] },
    "component": { "command": ["npm", "run", "test:component"] },
    "integration": { "command": ["npm", "run", "test:integration"] },
    "regression": { "command": ["npm", "run", "test:regression"] },
    "data": { "command": ["npm", "run", "test:data"] },
    "concurrency": { "command": ["npm", "run", "test:concurrency"] },
    "compatibility": { "command": ["npm", "run", "test:compatibility"] },
    "observability": { "command": ["npm", "run", "test:observability"] },
    "chaos": { "command": ["npm", "run", "test:chaos"] },
    "deployment": { "command": ["npm", "run", "test:deployment"] },
    "lighthouse": { "command": ["npx", "lighthouse", "{web}", "--output=json", "--output-path={run}/lighthouse.json"] },
    "schemathesis": { "command": ["schemathesis", "run", "{api}/openapi.json"] },
    "cucumber": { "command": ["npx", "cucumber-js", ".qualitylab/generated-tests/gherkin"] },
    "semgrep": { "command": ["semgrep", "scan", "--config", "auto", "."] },
    "k6": { "command": ["k6", "run", "tests/performance.js"] }
  }
}
```

Commands may specify `cwd`, `env`, and `timeoutMs`. Arguments can use the non-secret `{web}`, `{api}`, `{project}`, and `{run}` placeholders. Environment secrets use `{ "env": "VARIABLE_NAME" }`; resolved values are redacted from adapter logs and rejected in argv. Missing selected adapters fail closed. Optional mature engines extend the relevant built-in suite: Lighthouse/accessibility, Schemathesis/contract, Cucumber/Gherkin, ZAP/Nuclei/Semgrep/security, and k6/Artillery/performance.

## Mutation, accessibility, visual, and evals

Mutation requires a real score:

```json
{
  "mutation": {
    "command": ["npx", "stryker", "run"],
    "minimumScore": 80,
    "scorePattern": "mutation score.*?([0-9]+(?:\\.[0-9]+)?)"
  }
}
```

Configure non-route accessibility states:

```json
{
  "a11y": {
    "states": [{
      "name": "login validation errors",
      "path": "/login",
      "actions": [
        { "fill": "input[name=email]", "value": "invalid" },
        { "click": "button[type=submit]" }
      ],
      "waitFor": "[role=alert]"
    }]
  }
}
```

Missing visual baselines fail. Use `visual.updateBaselines=true` only in an authorized baseline workflow, commit the baselines, reset the setting, and rerun.

Deterministic application/AI evals under `tests/agent_evals/*.json` are executed:

```json
{
  "id": "support-answer-grounded",
  "request": { "method": "POST", "path": "/api/assistant", "body": { "message": "What is the refund window?" } },
  "expected": { "status": 200, "bodyContains": "30 days", "jsonPathEquals": { "grounded": true } }
}
```

These application evals are different from QualityLab's hidden holdout evaluation. Application evals actively call the target and are part of normal test execution. Holdout datasets measure whether the normal run independently found known defects and are opened only after execution.

Place holdout datasets under `.qualitylab/registries/` using the format in `examples/golden-evaluation.example.json`. Every case must provide at least one deterministic `match.suites`, `match.routes`, `match.all`, or `match.any` signal. QualityLab calculates exact recall and the classifications `adjacent-oracle-gap`, `blocked`, `exercised-not-observed`, and `not-covered` without using an LLM.

```json
{
  "evaluation": {
    "enabled": true,
    "directory": ".qualitylab/registries",
    "requireDataset": true,
    "minimumRecall": 80,
    "failBelowMinimum": true
  }
}
```

Results are written to `.qualitylab/runs/<run-id>/evaluations/` and `.qualitylab/evaluations/<run-id>/`. Generation runs from a temporary sanitized source copy that excludes the entire `.qualitylab` tree, `QualityLab-Artifacts`, `.env*`, private keys, and symlinks. The holdout dataset is therefore neither included in the prompt nor readable from the generation working directory.

## REST API

```bash
node bin/qualitylab.js serve --project /path/to/application --host 127.0.0.1 --port 8787
```

Remote binding requires `QUALITYLAB_API_TOKEN` or `--token`. Primary endpoints:

```text
GET  /health                         GET  /openapi.json
GET  /api/v1/runs/{id}/evaluations  GET  /api/v1/runs/{id}/evals
GET  /api/v1/runs                   POST /api/v1/runs
GET  /api/v1/runs/{id}              GET  /api/v1/runs/{id}/summary
GET  /api/v1/runs/{id}/events       GET  /api/v1/runs/{id}/events/stream
GET  /api/v1/runs/{id}/logs         GET  /api/v1/runs/{id}/application-model
GET  /api/v1/runs/{id}/reasoning    GET  /api/v1/runs/{id}/test-plan
GET  /api/v1/runs/{id}/tests        GET  /api/v1/runs/{id}/coverage
GET  /api/v1/runs/{id}/findings     GET  /api/v1/runs/{id}/phases
GET  /api/v1/runs/{id}/mutations    GET  /api/v1/runs/{id}/evals
GET  /api/v1/runs/{id}/artifacts    GET  /api/v1/artifacts/{artifactId}
```

## CI and Software Factory

```bash
node /path/to/QualityLab/bin/qualitylab.js run --project "$PWD" --profile standard --json
```

Archive the run directory and consume `reports/junit.xml` and `reports/report.sarif.json`. Software Factory should preserve the run ID and treat the QualityLab exit code as authoritative.
