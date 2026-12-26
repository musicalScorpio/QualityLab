# QualityLab — Semantic Quality Intelligence roadmap

**Last updated:** 2026-12-26
**Current milestone:** M2.0 is next; no M2 implementation has started.
**Scope:** Add ontology-driven verification to the existing autonomous QualityLab
workflow, without replacing it. This is the single consolidated implementation
plan and milestone status index. Detailed contracts and evidence live in linked
engineering documents.

## 1. Research objective and architecture

**Hypothesis:** Automatically discovered, evidence-grounded domain knowledge
will yield more independently verified defects, or comparable quality at lower
resource use, than conventional QualityLab at an equivalent budget.

Two complementary layers run against the same clean product intent and scoped
application evidence:

- **Layer 1 — Autonomous Quality Verification (existing):** intake/interview,
  role-aware discovery, strategy, scenario generation, automated UI/API and
  other supported checks, execution, independent evaluation and reporting.
- **Layer 2 — Semantic Quality Intelligence (M0–M5):** preserve baseline evidence,
  construct a deterministic semantic graph, discover domain concepts/rules,
  derive additional verification obligations, run those obligations through
  existing engines, and measure incremental value.

```mermaid
flowchart TD
    A[Existing QualityLab and authorized app evidence] --> M0[M0: baseline and blind experiment]
    A --> M1[M1: deterministic semantic foundation]
    M1 --> M11[M1.1: independent evaluation and mutations]
    M11 --> M2[M2: automatic ontology discovery]
    M2 --> M3[M3: additional semantic verification]
    M0 --> M4[M4: independent budget-matched comparison]
    M3 --> M4
    M4 --> M5[M5: incremental semantic knowledge]
    A --> R[Existing regular verification]
    R --> F[Frozen run evidence]
    M3 --> F
    F --> M4
    H[Sealed evaluator-only defect inventory] --> M4
```

No manual test execution is required. Operator clarification of intent, scope,
roles, credentials and budget is not manual testing. Known defects, historical
findings and answer keys never guide discovery or planning. Evaluator outputs
must not become agent memory. The graph is local, opt-in, using Node.js/SQLite
and Python/RDFLib/Turtle, SHACL, OWL RL and SPARQL. No mandatory Neo4j or hosted
graph service. Use approved harnesses and explicit model budgets only.

## 2. Milestone dashboard

| Phase | Deliverable | Status | Exit condition |
| --- | --- | --- | --- |
| M0 | Baseline capture and experimental protocol | **Implemented**; real historical snapshots pending | Read-only baseline tooling, preserved original revision, blind comparison design |
| M1 | Deterministic evidence-to-ontology foundation | **Implemented and verified** | Validated, provenance-linked, queryable snapshot; ordinary workflow unchanged |
| M1.1 | Independent semantic evaluation and hardening | **Implemented and verified** | Original regressions, exact goldens, competency queries, adversarial and mutation gates pass |
| M2 | Automatic ontology discovery agent | **Planned** | Isolated, useful, grounded domain discovery passes independent gates and pilots |
| M3 | Semantic test obligations and execution | **Planned** | Additional executable, evidence-backed, safe tests; normal suite preserved |
| M4 | Comparative experiment and independent defect verification | **Planned** | Frozen, budget-matched results; reproducible evaluation with limitations |
| M5 | Incremental semantic knowledge and reuse | **Planned** | Versioned, scoped, justified reuse without erosion of blindness or correctness |

Status means implementation/evaluation of the stated deliverable, not an
assertion that the overall hypothesis has been proven. M0/M1/M1.1 subphase IDs
below are retrospective navigation labels for already delivered work; M2.0–M2.5
retain the existing detailed plan. M3–M5 subphase breakdowns are proposed and
must be reviewed before implementation, not previously agreed acceptance gates.

## 3. M0 — Baseline and experimental integrity

**Goal:** Establish a credible comparison before changing how QualityLab tests.
Keep historical evidence immutable and the independent defect inventory
unavailable to discovery. Reference original revision:
`b270c40bfa553d1db7c680554daf15a19e819767`.

| Subphase | Deliverable / acceptance evidence | Status |
| --- | --- | --- |
| M0.0 | Freeze original QualityLab source revision and document hypothesis; preserve default workflow. | Done |
| M0.1 | Read-only SQLite run census and baseline snapshot, including available run/config identity, status counts and artifact integrity. No mutation of original ledger or inferred missing usage. | Done |
| M0.2 | Design A/B/C matched-budget experiment, frozen scoring policy, independent holdout rules and reproducibility methodology. | Done (protocol) |
| M0.3 | Verify original regressions and synthetic artifact/leakage checks. Reject changed or incomplete evidence as a controlled baseline. | Done (infrastructure) |
| M0.4 | Inventory actual historical Toolshop and AcademyBugs runs on owner's Mac and capture their valid baseline snapshots. Record unknown revisions, input versions or budgets; do not invent missing facts. | **Pending local execution** |

**Acceptance:** original regular verification remains reproducible; baseline
capture cannot change run evidence; known bugs are never ingested. M0.4 is
needed for retrospective comparison, but missing historical metadata does not
block M2 synthetic engineering. Fresh matched trials in M4 are required to
make a causal improvement claim.

**Implementation:** [baseline.js](src/semantic/baseline.js),
[artifacts.js](src/semantic/artifacts.js), [semantic integration tests](test/semantic.test.js),
[benchmark protocol](benchmarks/README.md).

## 4. M1 — Deterministic semantic foundation

**Goal:** Build stable, conservative semantic knowledge from clean pre-execution
sources, independently of an LLM. Do not invent domain-level business facts.

| Subphase | Deliverable / acceptance evidence | Status |
| --- | --- | --- |
| M1.0.1 | Define reusable OWL vocabulary, evidence JSON Schema, controlled predicates and project-scoped identities; explicit and observed knowledge remain distinct. | Done |
| M1.0.2 | Read only hash-verified registered application-model and manifest artifacts; project approved requirement records, explicit API inventory and typed top-level properties, scoped screens and observed navigation. Reject unsafe/ineligible inputs. | Done |
| M1.0.3 | Compile typed evidence to deterministic asserted RDF; preserve exact provenance, reject dangling links or invalid directions, validate with SHACL. | Done |
| M1.0.4 | OWL RL entailment in a separate graph; run fixed SPARQL competency queries for inventory, navigation and missing semantic assertion links. No arbitrary generated queries. | Done |
| M1.0.5 | Optional Node-to-Python bridge, CLI `ontology` / `--ontology`, immutable snapshot and independent error handling. Default commands need neither Python nor semantic processing. | Done |
| M1.0.6 | Unit, integration and regression gates for provenance, scoping, input validation and backward compatibility. | Done |

**Acceptance:** valid snapshots contain supported asserted facts and exact
source references; deterministic compiler passes schema/SHACL and fixed query
checks. No new test execution, coverage gate changes, arbitrary LLM assertions
or alteration of original run verdicts. SHACL validity is structural, not proof
of business truth.

**Implementation:** [ontology resources](ontology/README.md),
[evidence projection](src/semantic/project.js), [bridge](src/semantic/bridge.js),
[compiler](semantic-engine/compiler.py), [engine guide](semantic-engine/README.md),
[semantic architecture](docs/SEMANTIC_ARCHITECTURE.md).

## 5. M1.1 — Independent goldens and mutation testing

**Goal:** Evaluate the semantic foundation independently before allowing any
LLM to propose domain knowledge. All checks use synthetic evidence and automated
verdicts; no real target defect data.

| Subphase | Deliverable / acceptance evidence | Status |
| --- | --- | --- |
| M1.1.1 | Independent golden author freezes expected graphs, evidence contracts, negative cases and competency questions without seeing compiler output. | Done |
| M1.1.2 | Exact graph/query evaluator, oracle self-tests and test orchestration; require no missing or unexpected triples in positive cases. | Done |
| M1.1.3 | Independent adversarial and metamorphic tests for compiler and Node projector. Correct demonstrated implementation problems, never edit expected answers to pass. | Done |
| M1.1.4 | Curated Python and JavaScript mutation catalogs and automated isolated execution; clean baseline, every mutant killed, no timeout/invalid mutant counted as a kill. | Done |
| M1.1.5 | Full independent semantic gate, default regression without Python, agent-definition validation, documented initial failures/fixes/limitations. | Done |

| Observed gate | Result |
| --- | --- |
| Default regression tests | 144/144 passed |
| Golden cases / checks | 23/23; 993/993 passed |
| Competency questions / production query sets | 48/48; 12/12 matched |
| Exact asserted triples | 556/556 expected, zero extra |
| Independent adversarial/metamorphic methods | 16 Python and 7 JavaScript passed |
| Curated mutation gate | 27/27 compiler + 8/8 projector killed |

These are the measured implementation results from the M1.1 run, not a new
roadmap test run or evidence of application defect lift. The verification record
includes initial failures, corrected provenance and input handling, the first
surviving mutant and the final rerun, plus browser substitution and retry
limitations. 100% applies to the curated mutation catalogs only.

**Implementation:** [evaluation guide](semantic-evals/README.md),
[goldens](semantic-evals/fixtures/), [golden runner](semantic-evals/run_golden.py),
[independent tests](semantic-evals/independent/), [mutation runner](semantic-evals/mutations.py),
[projector mutations](semantic-evals/projection-mutations.mjs),
[agent protocol](semantic-evals/agents/README.md), [verification report](docs/M1_1_VERIFICATION.md).

## 6. M2 — Automatic ontology discovery (next)

**Goal:** Automatically derive supported concepts, attributes, relationships,
role/tenant scope, states, constraints and unknowns from clean approved
requirements, explicit interface contracts and safe discovery evidence.
The LLM proposes typed JSON; the deterministic engine validates, normalizes,
compiles and queries it. No direct arbitrary RDF, rules or executable code
from the model. Inferred hypotheses cannot become authoritative expectations
without evidence. M2 measures ontology quality, not actual defect lift.

| Subphase | Deliverable / gate | Status |
| --- | --- | --- |
| **M2.0** | Freeze candidate JSON contract, evidence eligibility, scoped identities, competency questions, uncertainty policy, independent golden protocol, and a separately permissioned novel holdout. | **Next** |
| M2.1 | Extend versioned evidence projection and build an isolated model adapter, fake-harness tests, bounded passes/spend, checkpoints and fail-closed recovery. Prove forbidden data cannot be accessed by a discovery worker. | Planned |
| M2.2 | Implement structured ontology discovery specialist; compare deterministic/no-LLM extraction and single-pass vs bounded multi-pass LLM; stable IDs, typed candidates, evidence citations. | Planned |
| M2.3 | Optional independent critic with the same clean input; deterministic evidence checks, conflict disposition, scoped RDF compilation, SHACL/OWL RL, query outputs and immutable snapshots. | Planned |
| M2.4 | Independent synthetic semantic goldens, adversarial/metamorphic tests, validator/harness mutations, repeated matched-budget real-model evaluations; include rejected proposals and abstention. | Planned |
| M2.5 | Pilot blind automatic discovery on existing local AcademyBugs and Toolshop projects (not their bug lists or historical findings). Freeze each ontology, coverage/uncertainty and costs; stop if isolation or source intent is insufficient. | Planned |

**Proposed gates, to pre-register before M2 evaluation:** all prior automated
regressions pass; 100% valid accepted schema/references/SHACL; zero leakage,
cross-tenant contamination or unsupported authoritative rules; concept and
relation precision ≥90%, recall ≥80%; competency answers ≥90%; all curated
mutants killed; no unauthorized spend or overwritten evidence. Report per
fixture, actual counts, macro/micro metrics, uncertainty, failures, model/version
and budget. An accepted empty graph cannot pass useful-recall gates. Compare
single and multi-pass strategies including an independent critic versus a
matched-budget no-critic run; no tuning with holdout results. See the detailed
[M2 implementation plan](docs/M2_IMPLEMENTATION_PLAN.md) for the contract,
workflow, acceptance design, security and proposed commands/files.

**Isolation is a hard prerequisite:** a read-only filesystem or prompt policy
alone cannot stop a harness from reading excluded data. Use an actual capability
boundary (isolated execution with permitted mounts/egress or a tool-free
text-only model adapter) and verify it with synthetic canaries. Never enable
provider fallback or paid inference without consent. No M2 repository code exists yet.

**Proposed locations:** `agents/ontology-discovery.agent.md`, optional
`agents/ontology-critic.agent.md`, `src/semantic/discovery/`, versioned schemas
and shapes in `ontology/`, compiler under `semantic-engine/`, developer
fixtures/gates under `semantic-evals/m2/`. These are planned paths, not links to
implemented files. Keep all application artifacts in their local project.

## 7. M3 — Semantic test obligations and autonomous execution (proposed)

**Goal:** Layer additional tests onto the regular QualityLab workflow using
validated domain knowledge, without making hypotheses or missing observations
into product requirements. Reuse existing test engines and providers.

| Subphase | Deliverable / proposed gate | Status |
| --- | --- | --- |
| M3.0 | Specify a typed semantic obligation contract (rule, source, role/tenant scope, preconditions, actions, expected outcome, safe boundary and evidence). Independent synthetic oracles distinguish authoritative rules from hypotheses. | Planned |
| M3.1 | Deterministic planning from validated constraints, allowed state transitions and relationship invariants; prioritize coverage gaps, deduplicate against existing scenarios and quantify additional obligation coverage. | Planned |
| M3.2 | Specialist scenario/generation integration: produce scoped executable Playwright/UI or API checks, and other supported checks when intent/access warrants. Treat executable plans as untrusted; validate actions and approved data/reset policy. | Planned |
| M3.3 | Execute through existing approved harnesses; record assertion-level evidence, traceability, blocked/unknown outcomes, reproducible reruns and snapshots. Preserve default mode, ledger and regular findings. | Planned |
| M3.4 | Independent golden obligation/expectation tests, metamorphic and mutation gates, negative boundary tests and recovery. Require reproducible checks and zero unsupported release-blocking assertions or unauthorized actions. | Planned |
| M3.5 | Run the additive semantic flow on scoped local app projects; freeze regular plus semantic evidence before scoring; no bug inventories enter either path. | Planned |

**Proposed exit condition:** regular tests still pass and semantic mode is
opt-in; each accepted expected outcome traces to a qualified rule/approved
source; uncertain claims are deferred rather than failures; generated tests
are runnable, safe, and evaluated independently. Measure scenario overlap and
new assertions, not number of generated scripts alone. All actual test verdicts
are automated. Detailed thresholds, CLI and integration contracts must be
agreed at M3.0 after M2 exit. No M3 code currently exists.

## 8. M4 — Controlled comparative evaluation (proposed)

**Goal:** Test the research hypothesis without bias from known defects. M2
ontology correctness and M3 test validity are necessary but are not evidence
that the overall method discovers more defects.

| Subphase | Deliverable / proposed gate | Status |
| --- | --- | --- |
| M4.0 | Pre-register hypotheses, pin target revisions/data/clean requirements, role identities, safety and reset rules, repeat count, budgets and evaluator matching policy. Prepare protected ground truth and unseen variants separately. | Planned |
| M4.1 | Capture an original QualityLab baseline (A), plus conventional QualityLab with equivalent extra generation/execution budget (B). Capture model/harness versions, actual spend, run hashes and incomplete checks. | Planned |
| M4.2 | Run ontology-enhanced QualityLab (C) on matched conditions and B-equivalent total budget; repeat and freeze all output before scoring. Avoid cross-arm memory or feedback. | Planned |
| M4.3 | Automated isolated evaluator independently reproduces/deduplicates findings, matches to protected inventory, separates unmatched, unknown and false positives. Test matching itself with independent synthetic goldens and mutations. | Planned |
| M4.4 | Compute unique verified defects, recall against independently established truth, precision where labels warrant, novel verified findings, assertion coverage, cost, tokens, wall time and repeated-run variability. Compare C vs B and C vs A; report failures as well as successes. | Planned |
| M4.5 | Publish reproducible methodology, aggregate results/limitations and whether hypothesis is supported; keep sensitive evidence and hidden answers out of prompts/repository. Do not feed scoring back to discovery. | Planned |

**Proposed exit condition:** fixed scoring after freeze, reproducible automated
results with integrity and budgets verified, fair resource comparison, no
biased defect input. A negative result is a legitimate completed experiment,
not a reason to change the scoring policy. Historical runs may be descriptive;
only controlled runs support stronger causal conclusions. Public benchmark
answers may already be represented in model training; use unseen variants and
label this limitation. [M0 benchmark protocol](benchmarks/README.md) remains
the detailed comparison methodology.

## 9. M5 — Incremental semantic knowledge, reuse and governance (proposed)

**Goal:** Make validated semantic knowledge reusable over application versions
where measured outcomes justify the additional complexity. Do not introduce a
managed graph database simply because we have an ontology.

| Subphase | Deliverable / proposed gate | Status |
| --- | --- | --- |
| M5.0 | Define versioning and change semantics: compare evidence fingerprints, detect added/removed/changed specifications and observations, establish identity and invalidation policy. | Planned |
| M5.1 | Implement incremental snapshot/diff and provenance-aware dependency invalidation; obsolete/stale facts excluded from authoritative decisions. Version history remains immutable. | Planned |
| M5.2 | If M4 justifies it, reuse generic semantic patterns and scoped retrieval across agents within authorized project/version/tenant boundaries. Never import evaluator outcomes or protected test answers. | Planned |
| M5.3 | Benchmark local graph storage/query performance; evaluate scoped MCP or GraphRAG only if retrieval workload and security requirements warrant. No mandatory Neo4j. | Planned |
| M5.4 | Independent version-drift, stale-knowledge, access-boundary, corruption/recovery, golden and mutation tests; compare incremental vs full rebuild correctness and cost. | Planned |

**Proposed exit condition:** persisted knowledge is version-aware, scoped,
reproducible, and no stale or unauthorized facts influence verdicts; measurable
benefit over rebuilding justifies continued investment. Defer new technologies
if there is no demonstrated need. No M5 implementation has begun.

## 10. Gates applicable to every implementation phase

- Preserve existing default QualityLab behavior and automated regression gates.
- Keep developer test goldens independent of model/implementation output; use
  separate implementation, golden-author and adversarial/mutation workstreams
  as appropriate. Holdout answers must remain inaccessible to discovery. No
  manual test execution or manual triage as a mandatory gate.
- Separate expected specification, explicit contract, observed behavior,
  inference/hypothesis and unresolved conflict. No automatic rule promotion
  simply because an LLM or critic agrees; no inference across roles or tenants.
- Use versioned schemas, immutable evidence, hashes, reproducible test commands,
  budget/checkpoint records and failure recovery. All target actions must be
  authorized and scoped; do not silently enable a paid model/provider.
- Keep original application evidence and credentials local and excluded from Git.
  Report actual results, negative findings, limitations and unimplemented work.
  Fix implementation weaknesses without changing the oracle to fit the output.

Existing reproducible developer gates (from a source checkout, after installing
Node dependencies, Playwright Chromium and optional semantic Python environment):

```bash
npm run validate:agents
npm test
npm run test:semantic:eval
```

See [project instructions](AGENTS.md) and [M1.1 verification](docs/M1_1_VERIFICATION.md).

## 11. Where evidence and planning live

| Location | Responsibility |
| --- | --- |
| `QualityLab/` | Framework, reusable schema/vocabulary, engine, developer fixtures and roadmap (Git-tracked) |
| `Toolshop/.qualitylab/` | Existing private application run history, local baseline and semantic snapshots |
| `AcademyBugs/.qualitylab/` | Separate private application run history, baseline and semantic snapshots |
| `.qualitylab/benchmarks/baselines/<run-id>.json` | M0 capture, per application project |
| `.qualitylab/ontology/runs/<run-id>/snapshot-*/` | Existing M1 evidence, asserted RDF graph and summary |
| `.qualitylab/ontology/runs/<run-id>/discovery-*/` | Proposed M2 domain discovery artifacts, separate per app |
| Separately permissioned evaluator workspace | Frozen scoring, holdouts and private defect inventories; never accessible to discovery |

Local application projects already exist on the owner's Mac. Their run histories
were not available for verification in this workspace. Do not recreate or
publish those directories. See [project context](docs/PROJECT_CONTEXT.md) for
handoff and safe historic baseline capture commands.

## 12. Decision record and next action

The current code baseline is the published M0/M1 and M1.1 implementation plus
planning documentation. No full defect-lift result has been measured. **Next:
start M2.0 only after agreement on the structured discovery and independent
holdout/evaluation contract.** Keep all of the regular verification functionality
in parallel. M0.4 can be captured on the Mac independently of M2 synthetic work.

Update this roadmap as each subphase is actually delivered: status, source
links, tested commit, reproducible command/gate results, limitations and any
approved change to plan. Update the detailed engineering docs for contracts and
verification, but keep this file the single entry point for phase-level progress.
