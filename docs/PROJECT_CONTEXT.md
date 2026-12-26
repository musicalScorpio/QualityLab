# QualityLab project context and handoff

**Handoff date:** 2026-12-26. **Status:** M0, M1 and M1.1 implemented and
independently verified; M2 in local evaluation with [open qualification gates](M2_DISCOVERY.md). This document is the durable
context for continuing the project from another machine or coding session.
It is developer documentation, not an input to an app-testing agent.

## Why this project exists

QualityLab began as a weekend research project challenging the automation-last
mindset in QA. Instead of waiting until a human writes a manual test, can an
agent understand an application, its approved requirements and its interfaces,
plan quality checks, generate executable tests, run them and independently
verify the findings? The goal is autonomous quality verification, not just
LLM-generated Playwright scripts or a chatbot that describes test cases.

The research started with a software-factory idea: own the orchestration and
quality policy, use specialist agents and existing harnesses for execution.
QualityLab is the reusable verification framework, separate from any app or
software factory that builds one. It can test an existing service without
requiring a source checkout. With an authorized checkout, unit and mutation
analysis can also be appropriate. Use UI/API contracts, approved functional
stories and acceptance criteria, role-specific journeys and testable business
outcomes; scenario-based Given/When/Then thinking is useful, but Cucumber is
not a requirement. Playwright is the web automation engine. Choose other
checks (API, accessibility, performance, adversarial/security, differential,
unit, mutation and golden evaluation) according to available evidence and scope.
See the [README](../README.md) and [architecture](ARCHITECTURE.md) for actual
supported checks, not every possible research ambition.

## What the first experiments taught us

The following is the owner's retrospective account of the initial research,
not a newly measured benchmark:

- Over several weekends, the owner considered using a new CRUD app but chose
  existing public practice applications with known injected defects so that
  autonomous detections could eventually be scored independently.
- AcademyBugs was the initial web target. Because clean formal acceptance
  criteria were not available to the owner, they reverse-engineered roughly
  20 stories and 100 criteria. These are reconstructed test intent, not
  official requirements; they need independent provenance and review before
  use as an experimental oracle. WordPress REST discovery exposed broader
  infrastructure routes than the application scope required.
- The early discovery scope was too broad, consuming substantial model tokens
  and prompting a move from Codex Plus to Pro. This motivated bounded URL
  and API scope, budget controls, and tighter evidence selection.
- The initial results were uneven. The owner refined instructions for actionable
  issue reports (expected behavior, actual behavior, evidence) and used browser
  automation to understand the reporting workflow rather than manually filling
  a template. Do not allow that workflow to expose existing issue contents to
  the testing agent; target report submission is not an experiment requirement.
- An intake/interviewer agent became important: ask meaningful clarifying
  questions and persist structured intent before running. A single authenticated
  session is insufficient for applications with multiple personas. Gather
  separate approved role identities, safe completion boundaries and reset
  rules; do not infer access from an observed page.
- Model exhaustion and provider replacement are separate from capability
  detection. Detect alternative executables/versions without unnecessary
  inference calls; probe only an operator-selected alternative. No silent
  switch, spend or expanded access. Reuse existing supported providers.

These lessons shaped the current framework; they are not a defect answer key
or instructions to search for particular target defects. Do not tune a run
from previously found target issues. Early results motivated continued research;
no verified claim of overall recall, false-positive rate or ontology uplift is
made here. There are no target defect lists in this handoff.

## Architecture decision: two complementary layers

| Layer | Responsibility |
| --- | --- |
| 1. Autonomous Quality Verification | Existing intake/interview, discovery, scenario strategy, generation, execution, observation, evaluation and reporting; preserve normal workflow. |
| 2. Semantic Quality Intelligence | Build an explicit, evidence-grounded, project-scoped model of the domain and its rules; eventually produce extra test obligations for the existing execution engines. |
| Independent evaluation | Freeze evidence; score independently with pre-established oracles and a protected holdout. No feedback into testing agents. |

Ontology is not a replacement for regular checks. It provides a second way to
reason about consistency, state, roles, relationships, data constraints and
coverage of domain behavior. The research hypothesis is incremental value
versus regular QualityLab at an equivalent total resource budget, not simply
that an additional agent can find more issues when allowed to do more work.

Use local RDFLib / Turtle, OWL RL, SHACL and SPARQL for explicit structure,
validation, entailment and querying; Node.js remains the orchestrator and
SQLite the existing evidence ledger. Python is optional for semantic runs.
No Neo4j is needed now; reconsider graph storage, MCP, GraphRAG or incremental
memory only after the actual graph workload and evaluation justify them.
An LLM is useful for proposing semantic concepts and interpretations; it
must not directly mutate the trusted graph or define arbitrary executable rules.

## Completed milestones and evidence

| Milestone | State |
| --- | --- |
| Original framework | Reference revision `b270c40bfa553d1db7c680554daf15a19e819767`. |
| M0 — baseline and research protocol | Read-only baseline capture, source pin, independent comparison protocol; see [benchmarks](../benchmarks/README.md). Historical app baselines still need local capture. |
| M1 — deterministic semantic foundation | Opt-in projection of registered pre-execution evidence, local compiler, core ontology, SHACL, OWL RL, fixed SPARQL, immutable per-run snapshots. No LLM or new test execution. |
| M1.1 — evaluation hardening | Independent synthetic golden author, adversarial/metamorphic tester and mutation author; automated regression, goldens, competency queries and mutation gate. |
| M2 — automatic ontology discovery | [Scoped discovery](M2_DISCOVERY.md) under evaluation, pilot blocked. |
| M3 — semantic verification | Derive test obligations and integrate with existing execution without replacing regular checks. Planned. |
| M4 — measurable comparison | Matched-budget and independently scored experiments, using frozen outputs and blind defect evaluation. Planned. |
| M5 — semantic memory and evolution | Incremental version-aware graphs, retrieval/MCP only if justified. Planned. |

The published M0/M1 and M1.1 implementation commits are `2520461` and
`f60e3ad`. The original local commits `3912987` and `89f3073` had identical
source trees at publication. The M1.1 implementation verification recorded
144/144 default regression tests,
23/23 independent golden cases, 993/993 golden checks, 48/48 competency
questions, 556/556 exact expected triples with no extra triples, 27/27 curated
compiler mutants and 8/8 projector mutants killed. These are synthetic
infrastructure measurements, not application bug detection scores. The initial
runs exposed provenance/pointer consistency and projector input-validation
weaknesses; independent tests caught them, fixes were made without changing
golden expectations. Read the full [verification record](M1_1_VERIFICATION.md)
for all gates, before/after figures, mutation scope and browser limitations.
The later M1.1.6 unified verification kickoff (`102be4b`) passed all seven
current stages, including 149/149 default regression tests, and the first
GitHub Actions run completed successfully. See [verification gates](VERIFICATION_GATES.md)
and [local Codex handoff](LOCAL_CODEX_HANDOFF.md).

## App projects and their local evidence

Framework code belongs in this Git repository. Each app under test has its own
project directory and its own `.qualitylab/` artifacts. The owner already has
Toolshop and AcademyBugs project directories, credentials, intake and run
history on the Mac. Do not recreate, overwrite, or upload these directories.
They were not available for inspection in the development environment when
M1.1 was verified; do not assume exact paths or historical run counts.

| Candidate | Approved input considerations |
| --- | --- |
| [Toolshop](https://with-bugs.practicesoftwaretesting.com/) | UI target; existing clean functional requirements compiled from the upstream practice project; [Swagger](https://api-with-bugs.practicesoftwaretesting.com/api/documentation), [OpenAPI document](https://api-with-bugs.practicesoftwaretesting.com/docs?api-docs.json). Verify contract, scope, permissions and data reset before testing. The normal version is a separate possible control, not an input to blind discovery unless the experimental protocol explicitly allows it. |
| [AcademyBugs](https://academybugs.com/find-bugs/) | Web practice target, scoped discovery of [WordPress REST inventory](https://academybugs.com/wp-json/), reconstructed acceptance criteria. Exclude answer/explanation/report-history pages and unrelated WordPress routes. Never use defect-specific content as product intent. |

Those URLs identify the previously selected candidates; this handoff does not
retest the public endpoints, verify access or grant permission to mutate them.
Do not navigate to benchmark defect registries while discovering the app.
An independent evaluator will manage any known-defect answer key externally.
The user wants to compare against independently/manual-reported issues, but
**the actual inventory, its count and all historical run results remain
unverified here**. Use historical runs as descriptive evidence unless versions,
inputs and budgets can be recovered; use fresh controlled trials for causal
comparisons. Do not derive ontology concepts from defect matches.

Illustrative directory layout (use the actual existing local project paths):

```text
CODING/
  QualityLab/                 # Git-tracked framework and developer fixtures
    ontology/                 # reusable ontology resources, not target graphs
    semantic-engine/          # local deterministic compiler
    src/semantic/             # Node orchestration and evidence projection
    semantic-evals/            # synthetic developer evaluation
    benchmarks/               # protocol
    docs/                     # design, decisions, verification, roadmap
  Toolshop/                   # existing local application evidence project
    .qualitylab/
      runs/<run-id>/
      benchmarks/baselines/<run-id>.json
      ontology/runs/<run-id>/snapshot-*/
  AcademyBugs/                # existing local application evidence project
    .qualitylab/
      runs/<run-id>/
      benchmarks/baselines/<run-id>.json
      ontology/runs/<run-id>/snapshot-*/
```

M2 will add a versioned `discovery-*` artifact directory alongside snapshots
in each app project (proposed). Framework vocabularies are reusable, but
application concept graphs and role data are not shared across projects. The
holdout lives outside all discovery accessible directories, including the
source checkout. Git pulls update the framework only; ignored app artifacts
remain local. Back them up independently; never discard them during a merge.

## Resume locally before M2

From the existing QualityLab checkout, inspect `git status` before pulling;
keep local changes safe. Use a normal fast-forward pull when possible. Do not
clone over the existing app evidence. Install or update dependencies with
`npm ci` and `npx playwright install chromium`, create the optional local
Python environment if not already present, and reproduce the M1.1 gates from
[AGENTS.md](../AGENTS.md). To inventory an existing project's historical runs:

```bash
node bin/qualitylab.js runs --project /path/to/existing/Toolshop
node bin/qualitylab.js baseline --project /path/to/existing/Toolshop --run <run-id>
node bin/qualitylab.js ontology --project /path/to/existing/Toolshop --run <run-id>
```

Repeat separately for AcademyBugs. The baseline command is read-only with
respect to the original ledger and writes a new snapshot record; the ontology
command uses only authorized registered discovery artifacts. Inspect provenance
and omissions before comparing runs. Do not rerun the public applications
simply to recover historical information. Do not implement M2 until the plan,
experimental isolation and evaluation design are agreed.
