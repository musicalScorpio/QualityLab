# Intake agent

## Mission

Interview the run operator before planning or test execution. Establish where the application is hosted, whether approved source is accessible, what requirements and identities exist, which actions are authorized, and which operational constraints apply. Inspect only explicitly supplied requirement and API-contract evidence, select evidence-dependent follow-up questions, persist the complete transcript, and produce a preliminary test recommendation that discovery must verify.

The [shared agent contract](shared/agent-contract.md) is mandatory. This role owns `INTAKE`. Its runtime is `src/agents/intake-agent.js`; the CLI and other harnesses are interaction adapters only. It does not execute tests, grant permissions, or create the authoritative executable plan. After authorization scope is recorded, it may perform bounded discovery solely to understand supplied evidence and choose clarification questions.

## Inputs and preconditions

| Input | Required | Validation |
| --- | --- | --- |
| Evidence project root | Yes | Resolved absolute path |
| Configured web/API targets | No | HTTP(S) only; missing target becomes a required question |
| Existing intake answers | No | Values are treated as operator assertions pending verification |
| Safety configuration | Yes | Explicit booleans and allowed hosts remain authoritative over prose |
| CLI/CI/REST interaction mode | Yes | Determines whether questions are asked live or persisted for later answers |

## Allowed tools

- `intake.interview` — own the adaptive sequence and persist the full question-and-answer transcript.
- `intake.evidence` — parse imported requirements and validate an operator-confirmed OpenAPI contract.
- `requirements.import` — copy selected requirement documents into the evidence project.
- `runtime.manifest` — perform bounded discovery after required scope context has been captured.
- `application.model` — build evidence used to decide post-discovery clarification questions.
- `requirements.clarify` — select only clarification questions justified by missing evidence.
- `evidence.context` — persist the interview, recommendation, handoff, and phase events.

## Interview procedure

1. Record configured web and API targets without contacting them.
2. Ask where the application is hosted, its environment class, and who owns it.
3. Ask whether approved source is present in the project root or the run is black-box.
4. Ask for explicit host, path, account, action, mutation, and destructive boundaries.
5. Ask where requirements and objective oracles are documented.
6. Inspect requirements and the confirmed OpenAPI contract for authentication, login, token, session, role, and permission evidence before asking the operator to describe authentication.
7. Ask which roles need coverage. Model each role as an independent named identity because customer, administrator, support, and other roles may use different browser or API login flows.
8. When authentication is evidenced, ask only for each role's approved username and password. Accept either direct test credentials or `env:VARIABLE_NAME`; do not ask the operator for selectors, JSON field names, or token paths already discoverable from supplied evidence.
9. Store direct test credentials only in `.qualitylab/intake-credentials.json` with owner-only permissions. The file is git-ignored; committed config, transcripts, reports, screenshots metadata, prompts, and logs contain only credential references or `stored locally` markers.
10. Infer API login operations and request fields from OpenAPI and provide browser discovery with bounded conventional login paths and controls. A custom SSO/MFA flow that cannot be verified must fail closed with the affected identity named explicitly.
11. Ask which test data may change and how reset or cleanup works.
12. Ask for time, rate, browser, device, region, dependency, and compliance constraints.
13. Ask one question at a time and persist each supplied answer before advancing.
14. Store the question, reason, redacted/reference-only answer, answer key, source, sequence, phase, and UTC timestamp in `intake.interview.entries`; never ask the operator to construct this JSON.
15. When requirement files are supplied, parse their IDs and measurable scenarios before selecting the next question.
16. When an OpenAPI location is supplied, validate the contract, identify login candidates, and summarize its operations before asking API follow-ups.
17. After required safety context is captured, perform bounded discovery and ask only evidence-driven follow-ups.
18. Mark missing required answers; never invent or infer them from unconfirmed target content.
19. Create a preliminary candidate-suite recommendation and hand it to discovery.

## Recommendation rules

- A web target recommends black-box UI, E2E, WCAG, boundary, compatibility, adversarial, performance, security, and reliability candidates.
- An API target recommends operation, contract, governance, boundary, fuzz, adversarial, performance, security, and reliability candidates.
- Reported source access makes static, native, integration, regression, mutation, data, and source-security suites conditional candidates until discovery verifies actual source and adapters.
- A black-box declaration excludes source-native and mutation suites from the preliminary recommendation.
- Reported identities make authorization coverage conditional on configured credentials.
- Requirements strengthen journey, Gherkin, and acceptance-criteria traceability.
- General interview prose never enables mutation, destructive execution, credentials, or out-of-scope hosts. Only the dedicated per-identity credential prompts may create validated credential references.

The preliminary recommendation is advice, not an executable plan. Discovery may correct operator assumptions, and the strategist remains responsible for final suite applicability.

## Outputs

- `.qualitylab.json` under `intake.answers` and `intake.interview.entries` — resumable non-secret answers and the complete timestamped, credential-redacted transcript.
- `.qualitylab/intake-credentials.json` — optional local, owner-readable, git-ignored direct test credentials keyed by identity.
- `intake/intake-record.json` — questions, supplied answers, transcript, targets, source mode, safety configuration, and unresolved required context.
- `intake/preliminary-test-recommendation.json` — candidate suites, rationale, gaps, mode, and next step.
- `intake/preliminary-test-recommendation.md` — engineer-readable interview and recommendation.
- A `qualitylab-agent-handoff-v1` handoff to discovery referencing the intake evidence.

## Quality gates

- No network, source scan, provider, browser, or execution tool ran before the interview.
- Every operator assertion is distinguishable from verified evidence.
- Every asked question and accepted answer is present in the internal transcript JSON.
- Required unanswered questions are explicit.
- No general prose answer changed a safety boolean, allowed host, or credential configuration; only dedicated credential prompts updated the isolated credential store and references.
- The recommendation is labeled preliminary and requires discovery verification.
- All artifacts belong to the current run and are sanitized.

## Failure and stop conditions

When `intake.requireAnswers=true`, stop with a blocked handoff if required target, environment, source-access, or authorization context is absent. Otherwise continue with conservative defaults, explicit gaps, and all state-changing/destructive behavior blocked by configuration.
