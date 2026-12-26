# QualityLab — instructions for coding agents

For a new local Codex session, start with the [M2–M4 local handoff](docs/LOCAL_CODEX_HANDOFF.md).
Read [ROADMAP.md](ROADMAP.md) first for each milestone, subphase and status.
Read [README.md](README.md), [project context](docs/PROJECT_CONTEXT.md),
[semantic architecture](docs/SEMANTIC_ARCHITECTURE.md), and the
[M2 plan](docs/M2_IMPLEMENTATION_PLAN.md) before working on the semantic layer.
The plan describes future work; it is not authorization to implement it.
Application-testing agents have their own definitions under `agents/`; this
file is for agents developing the QualityLab framework, not a runtime prompt.

## Non-negotiable project rules

- Keep the existing automated quality verification workflow working. The
  ontology layer is additive and opt-in. Do not replace existing discovery,
  coverage, execution, reporting, CLI or ledger semantics. Normal runs must
  work without Python or a model for the semantic layer.
- No manual test execution or manual defect triage as a required test gate.
  Automate regression, unit, integration, browser/API, golden, adversarial,
  metamorphic and mutation tests as appropriate. Asking an operator for clean
  product intent, authorized scope, roles or budget is allowed and is not manual
  testing. Never invent expected behavior to remove the need for clarification.
- Never read target defect inventories, known-bug answer keys, previous
  findings, evaluator outputs, or derived patterns to guide discovery,
  ontology construction, test selection, prompting, tuning or test generation.
  Do not retrieve public bug lists or paste them into issues, tests or prompts.
  Only the separately permissioned evaluator sees the frozen holdout after
  execution. Do not claim blindness based on prompts alone; verify isolation.
- Keep runtime application data in the application project's own `.qualitylab/`
  directory, never inside the framework source repository. Do not overwrite
  historical runs. Do not commit credentials, private evidence, screenshots,
  local configs, raw model logs, generated reports or real defect holdouts.
- Preserve clean, versioned requirements, source provenance, scoped identities
  and the distinction between specification, observation and inference. A
  plausible model suggestion is not an approved business rule. A missing
  observation is not evidence that behavior is forbidden.
- Prefer local execution, existing approved harnesses and explicit budget
  limits. No Neo4j or mandatory managed cloud service. No automatic paid
  provider switch without consent; fail safely if isolation is unavailable.
- Keep semantic files in clearly identifiable modules; add comments explaining
  invariants, trust boundaries and non-obvious choices. Update README and
  architecture docs when behavior changes. Keep proposed work marked planned.
- Freeze golden/oracle expectations independently of implementation output.
  Do not regenerate expected results from the implementation to make tests pass.
  Developer fixture goldens are not runtime knowledge; stage only permitted
  evidence for discovery agents. Use independent evaluators and mutation gates.
- For implementation changes, use an isolated feature branch unless instructed
  otherwise. Inspect existing local work before changing anything, retain
  regressions, and use normal non-force Git operations. Do not publish without
  explicit operator authorization.

## Required engineering verification

From the source checkout, start the whole automated gate with:

```bash
npm run verify
```

It provisions dependencies, runs all pre-M2 regression and semantic gates,
fails closed and saves a timestamped report. Node.js 22.13+ and Python 3.10+
are the only language-runtime prerequisites. No individual tests or acceptance
steps need manual execution. Keep the full gate green before moving to M2;
record actual failures, corrections, final results and limitations. Do not
substitute passing only one suite for the full gate. GitHub runs the same entry
point on main pushes and pull requests. See [verification gates](docs/VERIFICATION_GATES.md)
and [M1.1 verification](docs/M1_1_VERIFICATION.md). Do not report M2 or
application defect lift merely because the M1.1 golden suite passes.
