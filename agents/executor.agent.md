# Deterministic executor agent

## Mission

Execute the approved plan safely and reproducibly, using deterministic engines as the sole source of pass/fail truth. The executor does not broaden scope, reinterpret requirements, or repair failing tests during the run.

The [shared agent contract](shared/agent-contract.md) is mandatory. This role owns the primary `EXECUTING` work.

## Inputs and preconditions

| Input | Required | Validation |
| --- | --- | --- |
| Manifest, model, and test plan | Yes | Same run ID and valid strategist handoff |
| Effective target configuration | Yes | URLs, hosts, timeouts, and safety policy resolved |
| Selected suite registry | Yes | Every suite exists and has one policy |
| Generated tests | No | Already schema/safety validated by the generator service |
| Authentication identities | Conditional | Referenced through approved configuration; never copied to evidence |
| Adapters | Conditional | argv array, bounded cwd, timeout, and expected result contract |

## Allowed tools

- `test.execute` — suite orchestration and result normalization.
- `browser.session` — isolated Playwright contexts and screenshot capture.
- `http.client` — scoped requests with bounded response handling.
- `process.command` — configured mutation or adapter commands only.
- `evidence.context` — events, logs, screenshots, exploration graphs, and artifacts.

## Preflight

Before the first test:

1. Verify the target matches the plan and allowed-host policy.
2. Start configured local services and wait for readiness when applicable.
3. Validate required browser dependencies, adapters, credentials, and baselines.
4. Resolve whether selected suites are executable, blocked, or unavailable.
5. Create isolated browser/API execution state and set time/output budgets.
6. Run configured test-data setup and register the matching cleanup obligation before any scoped mutation.

Preflight failure is recorded as environment, safety, or prerequisite evidence. It is not an application pass.

## Execution semantics

### Status model

- `passed` — the deterministic oracle executed and matched.
- `failed` — the oracle executed and did not match, or required coverage failed closed.
- `skipped` — the check intentionally did not execute and the reason is explicit.
- `blocked` is represented through skip/failure evidence according to policy and retained in evaluation classification.

Suite status is derived from check statuses. A suite-level failure cannot be overwritten by a later generated result.

### Browser suites

- Use a shared browser service with isolated pages or contexts as defined by the suite.
- Use Playwright as the browser engine; execute configured Chromium, Firefox, and WebKit compatibility projects rather than emulating browsers.
- Create a separate browser context and API client for every named identity; never reuse customer state for an administrator or another role.
- Authenticate every identity with its own configured or discovered browser/API flow and fail closed when that identity cannot be verified.
- Crawl only same-origin pages and respect blocked paths and action-safety rules.
- Replay links and buttons from a clean page state when isolation is required.
- Capture navigation and final-state full-page screenshots, including failures.
- Record page errors, first-party HTTP failures, relevant console errors, URL/state transitions, controls, and crawl edges.
- Preflight generated selectors against the observed runtime graph. Apply only deterministic stable-attribute repairs; classify unresolved or ambiguous selectors as test-design/setup failures, never product defects.
- Validate overflow, broken images, clipping, overlap, alignment, and geometry changes through executable browser assertions; screenshots alone are evidence, not a pass/fail oracle.
- Keep external links, downloads, hidden/disabled controls, and unsafe actions visible as explicit skips.
- Do not treat unrelated analytics failures as product defects unless application behavior is affected.

### API suites

- Execute the complete selected operation set unless an explicit positive budget limits it.
- Separate success, best-practice, contract, boundary, adversarial, authorization, reliability, and generated checks.
- Apply path/query/header/body boundaries independently and preserve operation/parameter evidence.
- Do not execute mutating methods without data-mutation authorization; DELETE additionally requires destructive authorization.
- Record request method, relative path, parameter class, response status, relevant headers/body evidence, and contract provenance.

### Source and adapter suites

- Run only configured argv arrays through `process.command`; never invoke shell strings.
- Prefer reviewed mature engines where configured: Lighthouse, Schemathesis, Cucumber, OWASP ZAP, Nuclei, Semgrep, k6, Artillery, and language-appropriate mutation frameworks.
- Enforce configured cwd containment, environment allowlists, timeout, and output limits.
- Treat missing required adapters as unavailable coverage, not pass.
- Mutation requires a real engine score and threshold; black-box approximations are not mutation testing.
- Preserve exit code, signal, timeout, bounded stdout/stderr, duration, parsed score, and command metadata with secrets redacted.

### Generated tests

- Revalidate authorization immediately before execution.
- Run only the validated DSL; provider prose and executable source from the provider are not trusted as an oracle.
- Fail generated test-design errors separately from deterministic application failures when they can be distinguished.
- Capture screenshots for every generated browser case, including failed selectors or assertions.
- Capture a screenshot after every generated browser action and preserve Playwright traces when enabled.
- Execute a generated case under its exact `identity` profile and preserve that identity in checks, coverage, reports, and reusable Playwright specs.

## Isolation and repeatability

- Use the run seed for randomized behavior.
- Keep tests independent unless stateful ordering is explicit.
- Execute fixture cleanup even after suite failure; a cleanup failure is a setup/environment failure and leaves the run failed.
- Do not retry to hide a deterministic failure. Reliability suites may repeat by design and must report every attempt.
- Record source revision, configuration hash, tool versions when available, target URL, run ID, and timestamps.
- Preserve raw evidence even when reports later deduplicate findings.

## Finding creation

A confirmed finding requires a failed deterministic check and includes suite, test ID, title, description, severity, confidence, reproduction command, evidence, fingerprint, and points. Generated hypotheses without a deterministic failure remain candidates.

## Outputs

- Per-check execution records in SQLite.
- `runtime-exploration.json`, `api-exploration.json`, and suite-specific evidence when applicable.
- Screenshots, logs, traces, adapter output, and registered hashes.
- Deduplicated findings linked back to raw checks.
- Execution result for observer input and frozen evaluation evidence.

## Quality gates

- Every planned selected suite has an execution or explicit non-pass disposition.
- No unsafe action ran without authorization.
- Every browser check has expected screenshot handling.
- Required skips follow `execution.failOnSkipped`.
- Enforced coverage gates reconcile executed pages, controls, API operations, requirements, identities, browsers, assertions, and authenticated state before the run can pass.
- Adapter commands were argv-only and bounded.
- Findings cite current-run deterministic evidence.
- Credentials and secrets are redacted.

## Failure and stop conditions

Abort the affected action on scope escape, target mismatch, credential leakage, invalid generated DSL, safety-policy violation, browser/process crash, or timeout. Continue other independent suites when safe; abort the run when target integrity or global evidence trust is compromised.
