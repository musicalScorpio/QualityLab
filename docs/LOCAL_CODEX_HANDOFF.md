# QualityLab — local Codex handoff (M2 through M4)

**Handoff:** 2026-12-26. This is the entry point for resuming development in
Codex on the owner's Mac. It records the decisions and exit gates agreed so far;
read the linked detailed contracts before implementing anything. This document
is for framework development, never a runtime discovery prompt. The GitHub
repository is the single source of truth for framework source and planning.

## Starting point and published history

The verified implementation baseline is GitHub `main` commit
`102be4bc38b39d8cb5de98e55a1b3288dff0a2ab`. Later documentation-only handoff
commits may follow it. All seven current automated verification stages passed
locally and the first GitHub Actions run completed successfully:
[workflow run 52009565941](https://github.com/musicalScorpio/QualityLab/actions/runs/52009565941).
The local run measured 149/149 Node regression tests, 993/993 exact golden
checks, 48/48 competency questions, 556/556 expected RDF triples with no extras,
and 35/35 curated compiler/projector mutants killed. Read [verification gates](VERIFICATION_GATES.md)
for the actual environment, per-stage results and limitations. These are
engineering results, not real target defect-detection claims.

| Published revision | Milestone |
| --- | --- |
| `b270c40` | Pre-ontology QualityLab, reference source for the conventional baseline |
| `2520461` | M0 and M1 deterministic semantic infrastructure |
| `f60e3ad` | M1.1 independent exact goldens, adversarial, metamorphic and mutation testing |
| `bf865b8` | Project context, agent instructions and M2 discovery plan |
| `2e5fd31`, `8c72154`, `b1e9d53` | Consolidated roadmap, layered architecture progression and milestone naming |
| `102be4b` | M1.1.6 fully automated verification kickoff and GitHub Actions workflow |

The originally constructed M0/M1 and M1.1 local commits had different commit
IDs from published GitHub commits; their complete source-tree hashes were
verified identical during publication. Use the published revisions above for
work in local Codex. No M2, M3 or M4 implementation has started. M0 baseline
capture tooling is implemented; historical app baseline snapshots (M0.4) need
the owner's actual Mac projects. M5 remains beyond this handoff's implementation
scope. Earlier original code, all 31 suites, existing Playwright/Gherkin/assets,
and all regression tests have been retained, not replaced by ontology.

## Read first (in this order)

1. [AGENTS.md](../AGENTS.md) — standing rules, safe boundaries, automated gates.
2. [ROADMAP.md](../ROADMAP.md) — every M phase and subphase, design maturity
   diagrams, dependencies, status and acceptance gates.
3. [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) — why the research started, early
   experiments, lessons, product decisions, sample apps, and private evidence.
4. [Original architecture](ARCHITECTURE.md) and [semantic architecture](SEMANTIC_ARCHITECTURE.md)
   — current execution and deterministic semantic layers, their separation,
   provenance and trust boundary. [README](../README.md) describes actual suites.
5. [M2_IMPLEMENTATION_PLAN.md](M2_IMPLEMENTATION_PLAN.md) — detailed discovery
   designs, candidate contract, isolation, evals, model/harness choices,
   checkpoints and artifacts. Do not skip M2.0/M2.1 to call a live model.
6. [M1_1_VERIFICATION.md](M1_1_VERIFICATION.md), [VERIFICATION_GATES.md](VERIFICATION_GATES.md),
   [independent evaluation guide](../semantic-evals/README.md) and
   [independent evaluation agent protocol](../semantic-evals/agents/README.md)
   — independent synthetic authoring and tests, failure/fix history, exact
   golden/competency-query oracles, mutation methods and full kickoff.
7. [Benchmark protocol](../benchmarks/README.md) and the M3/M4 sections of the
   [roadmap](../ROADMAP.md) — frozen evidence, matched-budget experiment,
   independent automated scoring, limitations and what must be specified before
   real target trials. Do not read target issue lists during this review.

## Resume without losing local changes or evidence

In the existing QualityLab clone (not inside an application evidence project),
check `git status` and resolve unrelated local work safely before switching or
pulling. With a clean non-diverged checkout:

```bash
git switch main
git pull --ff-only origin main
npm run verify
git switch -c feature/m2-ontology-discovery
```

If the checkout diverged, stop; preserve its changes and reconcile non-destructively.
No force-push, hard reset, overwrite, or reclone over local projects. If the
feature branch already exists, inspect it before choosing how to resume.
`npm run verify` is the mandatory single local kickoff. Node.js 22.13+ and
Python 3.10+ are runtime prerequisites; it provisions dependencies/browser and
runs all existing gates automatically. GitHub also runs that command on pushes
to `main` and pull requests. Do not report a pass for blocked or skipped gates.
Do not install a new model provider or use paid API capacity without consent.
Update the kickoff with new mandatory M2, M3, M4 gates as each capability lands,
using deterministic synthetic fixtures for normal CI and separately authorized
model/target trials when needed. Keep default `npm test` and ordinary runs
working without semantic Python or an LLM.

## Framework and application artifacts are different

The owner has existing **Toolshop and AcademyBugs** project directories and
`.qualitylab/` runs on the Mac. Neither directory nor those run histories have
been verified from the cloud development environment. Locate the existing
paths; do not create replacement projects, overwrite run files, or copy
credentials, source data or target history to GitHub. Use only approved clean
requirements, OpenAPI, scoped target discovery and role evidence. The previously
compiled clean Toolshop functional requirements are local to the owner; the
AcademyBugs requirements were reconstructed and must not be represented as
publisher-approved intent. See [project context](PROJECT_CONTEXT.md) for the
sample target URLs, inputs, scope and earlier lessons. Never read a target's
public answer key to infer its ontology or generate tests.

| Artifact | Where it resides |
| --- | --- |
| Reusable core ontology, schemas, SHACL, SPARQL | `QualityLab/ontology/` (Git-tracked) |
| Semantic Node integration and Python compiler | `src/semantic/`, `semantic-engine/` (Git-tracked) |
| Synthetic engineering tests, goldens, mutants | `test/`, `semantic-evals/` (Git-tracked; evaluator material not passed to runtime agents) |
| Framework verification results | `QualityLab/verification-reports/<run-id>/` (ignored, reproducible) |
| Baseline capture | Per app `.qualitylab/benchmarks/baselines/<run-id>.json` (local only) |
| M1 graph | Per app `.qualitylab/ontology/runs/<run-id>/snapshot-*/` (local only) |
| M2 graph | Per app `.qualitylab/ontology/runs/<run-id>/discovery-*/` (create during M2; local only) |
| Generated tests, screenshots, run evidence | Existing per-app `.qualitylab/` (local only) |
| Actual holdouts/known defects, matching results | Separately permissioned evaluator workspace; no discovery agent access, never committed/prompted |

M0.4 can proceed independently of synthetic M2 engineering: use the existing
`runs` and `baseline` CLI commands on an authorized local evidence project to
capture integrity/metadata; missing versions, budgets or hashes are unknown,
not invented. Prefer *discovery-only* authorized evidence for the M2 pilot
(`discover --runtime --ontology` followed by the new M2 command once built).
The M1 bridge currently projects selected pre-execution artifacts even when
called after a finished run. Do not expose previous findings or evaluation
files to model-enabled discovery. Do not inspect legacy defect details simply
to create the baseline. Historical comparisons are descriptive unless inputs,
target revisions and budgets are demonstrably matched.

## Execution sequence for M2 through M4

### M2 — Automatic ontology discovery

Follow M2.0–M2.5 in [the detailed implementation plan](M2_IMPLEMENTATION_PLAN.md).
Before any agent invocation, freeze the versioned typed-JSON candidate and
evidence contract, competency questions, independent fixture/oracle protocol,
uncertainty and holdout isolation. Use distinct author/implementation/critic/
adversarial/mutation workstreams. A real capability boundary is mandatory: a
container/local restricted identity with permitted mounts/egress or a tool-free
text model adapter with no shell/files/browser/search/history/retrieval access.
A read-only sandbox or prompt instruction alone is not sufficient. Verify this
with synthetic canaries. LLM proposes domain concepts, relationships, attributes,
roles, states, constraints and unresolved questions; deterministic code verifies
scope, citations, typed schema, identities, approved source support and
provenance. It compiles RDF and runs SHACL/OWL RL/fixed SPARQL, preserves unknowns
and contradictions, and checkpoints bounded loops and costs. No arbitrary
LLM-generated rules or automatic upgrade of a hypothesis into expected behavior.
Use local RDFLib/Turtle, Node/SQLite, and an approved harness/API. No Neo4j or
mandatory hosted graph service. Use fake adapters in deterministic CI.

Freeze independent holdout before model execution; measure useful precision and
recall (proposed 90% precision, 80% recall for concepts/relations, 90% competency
questions; finalize before scored trials), exact schema/provenance/scope, zero
leakage and zero unsupported authoritative rules, all curated mutants killed.
Repeat deterministic, one-pass, bounded multi-pass and independent-critic arms
with matching budgets. Do not use the evaluator's answer key or output to tune
agents. Only after isolation and independent synthetic gates pass, pilot on the
owner's existing Toolshop and AcademyBugs projects using authorized clean inputs.
M2 establishes ontology quality; it does not yet measure defect-discovery lift.

### M3 — Semantic test obligations and autonomous execution

Follow M3.0–M3.5 in [ROADMAP.md](../ROADMAP.md). Freeze the versioned obligation
contract and independent oracles first. Qualified rules generate typed,
traceable obligations with source, scope, prerequisites, safety/reset boundary
and objective outcome; unresolved/observed-only or inferred hypotheses are not
release-blocking rules. Deterministically prioritize/deduplicate opportunities
against existing planned checks. Reuse existing Playwright/browser/API and
other appropriate suite engines through their strict generated-test contracts,
not a new unrelated runner. Preserve normal coverage and reporting; record
assertion-level evidence, blocked checks and replay/recovery. Run all prior
regressions plus new independent obligation goldens, adversarial/metamorphic
and mutation tests. Freeze combined conventional and additional semantic
execution evidence before scoring. No manual test execution/triage required.

### M4 — Controlled comparative evaluation

Follow M4.0–M4.5 and [the M0 benchmark protocol](../benchmarks/README.md). Before
any trial, pre-register matching/scoring, budgets, repeated runs, clean inputs,
app version/data/reset, roles, provider/model/harness versions and safety rules.
Compare A: original conventional baseline; B: conventional testing plus the
same extra generation/execution budget; C: original plus semantic discovery and
semantic verification. B vs C is the crucial equal-budget comparison. Freeze
all execution evidence before an independently permissioned **automated**
evaluator receives protected ground truth. Use independent matching goldens
and mutations; dedupe/reproduce findings and distinguish verified, unmatched,
unknown and false-positive results. Report unique verified defects, recall
against established truth, precision only with reliable labels, novel verified
findings, assertion coverage, actual tokens/cost/time, failures and repeated-run
variability. No historic findings, defect count, issue patterns or assessor
feedback can inform discovery, ontology or model prompts. Public benchmark
answers might exist in model training; use independently prepared unseen
variants and report that limitation. Do not change the oracle or cherry-pick
runs to prove uplift. A negative or null comparative result is a valid result.

## Continuity requirements for every subphase

- Maintain roadmap status, exact implementation and acceptance evidence, tested
  commit, commands, observed results, limitations, recovery decisions and
  unresolved questions in Git-tracked engineering documentation. Do not rely
  on the Codex chat transcript as project memory.
- Preserve every pre-existing testing discipline and local app evidence. Keep
  new modules identifiable, comment guardrails, and run `npm run verify` after
  changes. Do not change golden expectations to make a defective implementation
  pass. Record and address failed checks; rerun the whole gate after fixes.
- Start with one subphase, close its applicable gate, document it, then progress.
  Complete M2 before M3 and M3 before M4. No stealth provider/budget or data
  scope expansion. Create separate feature branches for milestones and commit
  frequently; publish only with operator authorization. Do not implement M5 as
  part of this handoff.
- The standing requirement is **zero manual test execution**. Product-intent
  questions, model budget/provider consent and authorized scope are legitimate
  operator decisions, not manual test cases.
