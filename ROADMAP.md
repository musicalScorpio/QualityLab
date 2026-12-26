# QualityLab — Semantic Quality Intelligence roadmap

**Last updated:** 2026-12-26
**Current milestone:** M2.0 — ready for implementation; no M2 implementation has started.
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

### Architecture maturity progression

The engineering sequence is intentional: **automate verification first, establish
an experimental baseline second, add deterministic semantics third, verify the
semantic infrastructure before introducing an LLM, then turn validated knowledge
into extra tests and measure its value.** We did not begin by embedding an
ontology into the existing agents or by giving them unrestricted graph access.
Each increment adds a responsibility and an independently testable boundary.

The diagrams below show architectural evolution, not six competing pipelines.
**Blue** = original functionality retained; **green** = implemented addition;
**purple, dashed border** = scheduled addition (not yet implemented); **amber** = restricted evaluation
or private data. M0–M1.1 are in the repository. M2–M5 show the design of the remaining implementation phases.

#### Starting point — Autonomous Quality Verification (before M0)

```mermaid
flowchart TD
    INPUT[Application + clean requirements + API contract] --> INTAKE[Intake and role scoping] --> DISC[Discovery and application model]
    DISC --> PLAN[Strategy and test planning] --> GEN[Generation harness] --> EXEC[Existing test engines]
    EXEC --> FREEZE[Frozen run evidence] --> REPORT[Existing evaluation and reporting]
    classDef old fill:#E3EFFB,stroke:#3272B5,color:#16365D
    class INPUT,INTAKE,DISC,PLAN,GEN,EXEC,FREEZE,REPORT old
```

QualityLab could already discover UI/API surfaces, build an application model
and runtime state graph, reason about suite selection, generate scenarios,
execute checks and report evidence. This is real autonomous verification, not
merely a script generator. **There was no explicit RDF/OWL domain ontology or
SHACL semantic compiler.** The original model and deterministic reasoning are
valuable and remain intact. Existing evaluation already freezes execution
evidence before optional holdout scoring; it is not a knowledge source.
[Original detailed architecture](docs/ARCHITECTURE.md).

#### M0 — Establish the baseline, without changing testing

```mermaid
flowchart LR
    OLD[Original QualityLab workflow] --> F[Frozen run evidence] --> R[Existing reports]
    F --> B[Read-only baseline capture] --> S[Immutable baseline snapshot]
    classDef old fill:#E3EFFB,stroke:#3272B5,color:#16365D
    classDef done fill:#DDF4E5,stroke:#27824B,color:#164B2D
    class OLD,F,R old
    class B,S done
```

**Maturity gained:** reproducibility and experimental discipline. Preserve the
original source revision, run evidence identity and baseline metadata. Define
fair A/B/C comparisons before changing the verification engine. M0 does not
introduce the ontology or score new defects; historical local capture is pending.
The baseline command reads frozen evidence in read-only mode and writes a
separate snapshot. [Benchmark protocol](benchmarks/README.md).

#### M1 — Layer a deterministic semantic foundation beside the existing workflow

```mermaid
flowchart TD
    D[Approved requirements + registered discovery evidence] --> P[Existing planning, generation and execution] --> F[Frozen regular results]
    D --> E[Allowlisted evidence projection] --> C[Deterministic RDF compiler]
    V[Reusable ontology + schema + SHACL shapes] --> C
    C --> G[Validated per-app asserted graph] --> Q[OWL RL + fixed SPARQL queries]
    classDef old fill:#E3EFFB,stroke:#3272B5,color:#16365D
    classDef done fill:#DDF4E5,stroke:#27824B,color:#164B2D
    class D,P,F old
    class E,C,V,G,Q done
```

**Maturity gained:** explicit semantics, provenance, typed relationships,
scoped identity, structural validation and repeatable knowledge queries. M1
uses opt-in projection of pre-execution discovery artifacts. Its convenience
flag runs after the regular workflow but does not read findings to make the
graph; it can also run against discovery-only evidence. There is no LLM in this
new semantic path, no business-rule invention, and no change to existing test
verdicts. [Semantic architecture](docs/SEMANTIC_ARCHITECTURE.md).

#### M1.1 — Independently verify the new semantic layer before trusting it

```mermaid
flowchart TD
    C[M1 deterministic projection + compiler] --> S[Disposable synthetic run]
    A[Independent golden author] --> O[Pre-frozen expected graph + query answers]
    S --> E[Independent exact automated evaluation]
    O --> E
    T[Independent adversarial and metamorphic tests] --> G[Combined semantic gate]
    M[Curated compiler and projector mutants] --> G
    E --> G
    R[Existing QualityLab regression suite] --> G
    G --> V[Verified semantic foundation]
    classDef old fill:#E3EFFB,stroke:#3272B5,color:#16365D
    classDef done fill:#DDF4E5,stroke:#27824B,color:#164B2D
    classDef restricted fill:#FFF0D6,stroke:#B7791F,color:#74430C
    class R old
    class C,S,E,T,M,G,V done
    class A,O restricted
```

**Maturity gained:** independently verified infrastructure, not simply a larger
ontology. Freeze synthetic oracles independently, test negative and metamorphic
cases, kill curated mutants in disposable copies, retain original regressions.
Four categories of semantic validation weakness were corrected; the golden
expectations were not changed. The final measured gate includes 144/144 regular
regressions, 993/993 golden checks and 35/35 curated mutations killed. These
are developer-side engine tests, **never runtime discovery input**. The
[verification report](docs/M1_1_VERIFICATION.md) records results and limitations.

#### M2 — Discover domain knowledge automatically

```mermaid
flowchart TD
    D[Clean, registered discovery evidence] --> OLD[Existing regular verification]
    D --> M1[M1 deterministic semantic foundation]
    D --> E[Scoped evidence packet]
    E --> A[Isolated LLM ontology discovery agent] --> J[Typed domain candidates]
    E --> CR[Optional independent critic]
    J --> V[Deterministic evidence and scope validation]
    J -. optional review .-> CR
    CR -. advisory candidates .-> V
    M1 --> V
    V --> G[Validated domain graph]
    V --> U[Unsupported, unknown or conflicting claims]
    G --> F[Frozen ontology snapshot]
    U --> F
    F --> EV[Independent semantic evaluation]
    H[Protected synthetic holdout] --> EV
    classDef old fill:#E3EFFB,stroke:#3272B5,color:#16365D
    classDef done fill:#DDF4E5,stroke:#27824B,color:#164B2D
    classDef future fill:#F1E8FB,stroke:#8052B5,color:#43265E,stroke-dasharray: 5 3
    classDef restricted fill:#FFF0D6,stroke:#B7791F,color:#74430C
    class D,OLD old
    class M1 done
    class E,A,J,CR,V,G,U,F,EV future
    class H restricted
```

**Maturity objective:** probabilistic interpretation on top of the
deterministic foundation. The discovery agent can propose new concepts,
attributes, relations, states, constraints and questions from clean evidence.
The compiler and policy, not the model, control accepted facts. The critic
uses the same isolated evidence; neither sees evaluation answers; no evaluation
feedback to discovery. M2 must prove the capability boundary and ontology
quality before producing any additional test obligations. [M2 detailed plan](docs/M2_IMPLEMENTATION_PLAN.md).

#### M3 — Use qualified semantic knowledge to add verification

```mermaid
flowchart TD
    D[Clean application discovery] --> R[Existing strategy and generation]
    D --> K[M1 + M2 validated domain knowledge] --> O[Additional semantic obligations]
    O --> S[Scoped executable scenarios and assertions]
    R --> X[Existing automated execution engines]
    S --> X
    X --> F[Frozen regular and semantic evidence] --> P[Existing reports + traceable semantic results]
    classDef old fill:#E3EFFB,stroke:#3272B5,color:#16365D
    classDef future fill:#F1E8FB,stroke:#8052B5,color:#43265E,stroke-dasharray: 5 3
    class D,R,X old
    class K,O,S,F,P future
```

**Maturity objective:** reason over validated relationships, constraints,
and transitions to create extra executable, source-backed assertions, rather
than relying only on discovered screens and conventional test strategy. Scope
and safety stay authoritative; unresolved or inferred rules are not automatic
failures. Existing Playwright/API and other appropriate engines are reused,
not replaced. Freeze both sources of execution evidence before independent
comparison.

#### M4 — Test the hypothesis, not the agent's confidence

```mermaid
flowchart TD
    I[Pinned target or unseen variant, clean inputs, roles and reset policy] --> A[A: regular QualityLab baseline]
    I --> B[B: regular QualityLab + equivalent extra budget]
    I --> C[C: regular QualityLab + semantic verification]
    A --> FA[Frozen A results]
    B --> FB[Frozen B results]
    C --> FC[Frozen C results]
    FA --> E[Isolated automated scoring under one fixed policy]
    FB --> E
    FC --> E
    H[Protected defect inventory and labels] --> E
    E --> R[Verified detections, recall, cost, uncertainty and comparison]
    classDef old fill:#E3EFFB,stroke:#3272B5,color:#16365D
    classDef future fill:#F1E8FB,stroke:#8052B5,color:#43265E,stroke-dasharray: 5 3
    classDef restricted fill:#FFF0D6,stroke:#B7791F,color:#74430C
    class I,A old
    class B,C,FA,FB,FC,E,R future
    class H restricted
```

**Maturity objective:** an independently scored comparative experiment.
C vs B is the crucial matched-budget comparison; C vs A is also reported.
Both existing and semantic checks are automated, and no known-defect inventory,
matching details or scoring feedback enters any arm. A null or negative result
is informative. No measured defect lift is claimed now.

#### M5 — Evolve semantic knowledge over application versions

```mermaid
flowchart LR
    V1[Prior validated graph] --> DELTA[Evidence change and invalidation policy]
    V2[New approved evidence] --> DELTA
    DELTA --> G[New immutable scoped graph version]
    G --> U[Authorized semantic retrieval if justified]
    G --> T[Independent full rebuild equivalence and drift tests]
    U --> P[Future semantic planning]
    classDef future fill:#F1E8FB,stroke:#8052B5,color:#43265E,stroke-dasharray: 5 3
    class V1,V2,DELTA,G,U,T,P future
```

**Maturity objective:** knowledge can evolve and be reused safely
without preserving stale or unsupported rules. Compare incremental results
against full rebuilds; measure whether retrieval and storage changes pay off.
MCP, GraphRAG or a graph database are optional decisions only after actual
need, not required dependencies. Do not recycle evaluator results as memory.

**Design maturity in one sentence:** from automated checks and evidence, to
reproducibility, to structured knowledge, to independent knowledge quality, to
isolated automatic ontology discovery, to evidence-backed semantic action, to
measured comparative outcomes and governed reuse.

## 2. Milestone dashboard

| Phase | Deliverable | Status | Exit condition |
| --- | --- | --- | --- |
| M0 | Baseline capture and experimental protocol | **Implemented**; real historical snapshots pending | Read-only baseline tooling, preserved original revision, blind comparison design |
| M1 | Deterministic evidence-to-ontology foundation | **Implemented and verified** | Validated, provenance-linked, queryable snapshot; ordinary workflow unchanged |
| M1.1 | Independent semantic evaluation and hardening | **Implemented and verified** | Original regressions, exact goldens, competency queries, adversarial and mutation gates pass |
| M2 | Automatic ontology discovery agent | **Not started** | Isolated, useful, grounded domain discovery passes independent gates and pilots |
| M3 | Semantic test obligations and execution | **Not started** | Additional executable, evidence-backed, safe tests; normal suite preserved |
| M4 | Comparative experiment and independent defect verification | **Not started** | Frozen, budget-matched results; reproducible evaluation with limitations |
| M5 | Incremental semantic knowledge and reuse | **Not started** | Versioned, scoped, justified reuse without erosion of blindness or correctness |

Status means implementation/evaluation of the stated deliverable, not an
assertion that the overall hypothesis has been proven. M0/M1/M1.1 subphase IDs
below are retrospective navigation labels for already delivered work; M2.0–M2.5
retain the existing detailed plan. M3–M5 are included in the implementation roadmap; finalize detailed contracts
and quantitative gates at the start of each phase, before executing it.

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
| M1.1.6 | Unified local kickoff, automatic setup, fail-closed sequential verification, immutable per-run engineering results, and GitHub verification workflow using the same command. | Done; 7/7 local stages passed |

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

## 6. M2 — Automatic ontology discovery

**Goal:** Automatically derive supported concepts, attributes, relationships,
role/tenant scope, states, constraints and unknowns from clean approved
requirements, explicit interface contracts and safe discovery evidence.
The LLM proposes typed JSON; the deterministic engine validates, normalizes,
compiles and queries it. No direct arbitrary RDF, rules or executable code
from the model. Inferred hypotheses cannot become authoritative expectations
without evidence. M2 measures ontology quality, not actual defect lift.

| Subphase | Deliverable / gate | Status |
| --- | --- | --- |
| **M2.0** | Freeze candidate JSON contract, evidence eligibility, scoped identities, competency questions, uncertainty policy, independent golden protocol, and a separately permissioned novel holdout. | **Ready to begin** |
| M2.1 | Extend versioned evidence projection and build an isolated model adapter, fake-harness tests, bounded passes/spend, checkpoints and fail-closed recovery. Prove forbidden data cannot be accessed by a discovery worker. | Not started |
| M2.2 | Implement structured ontology discovery specialist; compare deterministic/no-LLM extraction and single-pass vs bounded multi-pass LLM; stable IDs, typed candidates, evidence citations. | Not started |
| M2.3 | Optional independent critic with the same clean input; deterministic evidence checks, conflict disposition, scoped RDF compilation, SHACL/OWL RL, query outputs and immutable snapshots. | Not started |
| M2.4 | Independent synthetic semantic goldens, adversarial/metamorphic tests, validator/harness mutations, repeated matched-budget real-model evaluations; include rejected proposals and abstention. | Not started |
| M2.5 | Pilot blind automatic discovery on existing local AcademyBugs and Toolshop projects (not their bug lists or historical findings). Freeze each ontology, coverage/uncertainty and costs; stop if isolation or source intent is insufficient. | Not started |

**Acceptance targets, to pre-register before M2 evaluation:** all prior automated
regressions pass; 100% valid accepted schema/references/SHACL; zero leakage,
cross-tenant contamination or unsupported authoritative rules; concept and
relation precision ≥90%, recall ≥80%; competency answers ≥90%; all curated
mutants killed; no unauthorized spend or overwritten evidence. Report per
fixture, actual counts, macro/micro metrics, uncertainty, failures, model/version
and budget. An accepted empty graph cannot pass useful-recall gates. Compare
single and multi-pass strategies including an independent critic versus a
matched-budget no-critic run; no tuning with holdout results. See the detailed
[M2 implementation plan](docs/M2_IMPLEMENTATION_PLAN.md) for the contract,
workflow, acceptance design, security and implementation commands/files.

**Isolation is a hard prerequisite:** a read-only filesystem or prompt policy
alone cannot stop a harness from reading excluded data. Use an actual capability
boundary (isolated execution with permitted mounts/egress or a tool-free
text-only model adapter) and verify it with synthetic canaries. Never enable
provider fallback or paid inference without consent. No M2 repository code exists yet.

**Implementation locations:** `agents/ontology-discovery.agent.md`, optional
`agents/ontology-critic.agent.md`, `src/semantic/discovery/`, versioned schemas
and shapes in `ontology/`, compiler under `semantic-engine/`, developer
fixtures/gates under `semantic-evals/m2/`. These paths will be created during M2; they do not exist yet. Keep all application artifacts in their local project.

## 7. M3 — Semantic test obligations and autonomous execution

**Goal:** Layer additional tests onto the regular QualityLab workflow using
validated domain knowledge, without making hypotheses or missing observations
into product requirements. Reuse existing test engines and providers.

| Subphase | Deliverable / acceptance gate | Status |
| --- | --- | --- |
| M3.0 | Specify a typed semantic obligation contract (rule, source, role/tenant scope, preconditions, actions, expected outcome, safe boundary and evidence). Independent synthetic oracles distinguish authoritative rules from hypotheses. | Not started |
| M3.1 | Deterministic planning from validated constraints, allowed state transitions and relationship invariants; prioritize coverage gaps, deduplicate against existing scenarios and quantify additional obligation coverage. | Not started |
| M3.2 | Specialist scenario/generation integration: produce scoped executable Playwright/UI or API checks, and other supported checks when intent/access warrants. Treat executable plans as untrusted; validate actions and approved data/reset policy. | Not started |
| M3.3 | Execute through existing approved harnesses; record assertion-level evidence, traceability, blocked/unknown outcomes, reproducible reruns and snapshots. Preserve default mode, ledger and regular findings. | Not started |
| M3.4 | Independent golden obligation/expectation tests, metamorphic and mutation gates, negative boundary tests and recovery. Require reproducible checks and zero unsupported release-blocking assertions or unauthorized actions. | Not started |
| M3.5 | Run the additive semantic flow on scoped local app projects; freeze regular plus semantic evidence before scoring; no bug inventories enter either path. | Not started |

**Exit condition:** regular tests still pass and semantic mode is
opt-in; each accepted expected outcome traces to a qualified rule/approved
source; uncertain claims are deferred rather than failures; generated tests
are runnable, safe, and evaluated independently. Measure scenario overlap and
new assertions, not number of generated scripts alone. All actual test verdicts
are automated. Detailed thresholds, CLI and integration contracts must be
agreed at M3.0 after M2 exit. No M3 code currently exists.

## 8. M4 — Controlled comparative evaluation

**Goal:** Test the research hypothesis without bias from known defects. M2
ontology correctness and M3 test validity are necessary but are not evidence
that the overall method discovers more defects.

| Subphase | Deliverable / acceptance gate | Status |
| --- | --- | --- |
| M4.0 | Pre-register hypotheses, pin target revisions/data/clean requirements, role identities, safety and reset rules, repeat count, budgets and evaluator matching policy. Prepare protected ground truth and unseen variants separately. | Not started |
| M4.1 | Capture an original QualityLab baseline (A), plus conventional QualityLab with equivalent extra generation/execution budget (B). Capture model/harness versions, actual spend, run hashes and incomplete checks. | Not started |
| M4.2 | Run ontology-enhanced QualityLab (C) on matched conditions and B-equivalent total budget; repeat and freeze all output before scoring. Avoid cross-arm memory or feedback. | Not started |
| M4.3 | Automated isolated evaluator independently reproduces/deduplicates findings, matches to protected inventory, separates unmatched, unknown and false positives. Test matching itself with independent synthetic goldens and mutations. | Not started |
| M4.4 | Compute unique verified defects, recall against independently established truth, precision where labels warrant, novel verified findings, assertion coverage, cost, tokens, wall time and repeated-run variability. Compare C vs B and C vs A; report failures as well as successes. | Not started |
| M4.5 | Publish reproducible methodology, aggregate results/limitations and whether hypothesis is supported; keep sensitive evidence and hidden answers out of prompts/repository. Do not feed scoring back to discovery. | Not started |

**Exit condition:** fixed scoring after freeze, reproducible automated
results with integrity and budgets verified, fair resource comparison, no
biased defect input. A negative result is a legitimate completed experiment,
not a reason to change the scoring policy. Historical runs may be descriptive;
only controlled runs support stronger causal conclusions. Public benchmark
answers may already be represented in model training; use unseen variants and
label this limitation. [M0 benchmark protocol](benchmarks/README.md) remains
the detailed comparison methodology.

## 9. M5 — Incremental semantic knowledge, reuse and governance

**Goal:** Make validated semantic knowledge reusable over application versions
where measured outcomes justify the additional complexity. Do not introduce a
managed graph database simply because we have an ontology.

| Subphase | Deliverable / acceptance gate | Status |
| --- | --- | --- |
| M5.0 | Define versioning and change semantics: compare evidence fingerprints, detect added/removed/changed specifications and observations, establish identity and invalidation policy. | Not started |
| M5.1 | Implement incremental snapshot/diff and provenance-aware dependency invalidation; obsolete/stale facts excluded from authoritative decisions. Version history remains immutable. | Not started |
| M5.2 | If M4 justifies it, reuse generic semantic patterns and scoped retrieval across agents within authorized project/version/tenant boundaries. Never import evaluator outcomes or protected test answers. | Not started |
| M5.3 | Benchmark local graph storage/query performance; evaluate scoped MCP or GraphRAG only if retrieval workload and security requirements warrant. No mandatory Neo4j. | Not started |
| M5.4 | Independent version-drift, stale-knowledge, access-boundary, corruption/recovery, golden and mutation tests; compare incremental vs full rebuild correctness and cost. | Not started |

**Exit condition:** persisted knowledge is version-aware, scoped,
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

**Required pre-M2 kickoff:** from a source checkout with Node.js 22.13+ and
Python 3.10+ installed, execute all gates using one command:

```bash
npm run verify
```

| Gate | Automated responsibility |
| --- | --- |
| Setup | Install lockfile-pinned Node dependencies, provision semantic Python environment and dependency pins, install/launch Chromium |
| 1 | Agent definitions, tool contracts and suite registry |
| 2 | Full default regression with semantic Python deliberately unavailable; no skipped/cancelled/todo Node tests |
| 3 | Semantic compiler units and Node/Python integration |
| 4 | Independent exact golden graphs and competency queries |
| 5 | Independent adversarial/metamorphic compiler and projector tests |
| 6 | All curated compiler and projector mutations |
| 7 | M2 discovery evaluation — add to the mandatory kickoff when M2 is implemented; no fake passing gate today |

A failed setup or gate blocks downstream stages. Every kickoff writes a new
`verification-reports/<run-id>/summary.json`, detailed logs and golden/mutation
reports. The GitHub workflow runs the same entry point for main pushes and pull
requests; no external target, paid model or protected holdout is needed.
The first complete kickoff passed all seven currently implemented stages in
254.183 seconds, including 149/149 default regression tests, 993/993 golden
checks and 35/35 curated mutants. See the verification record for the existing
compatible Chromium used in the restricted development environment; the
standard browser download and GitHub-hosted execution have not been verified
by that local run. The separate first GitHub Actions run for `102be4b`
subsequently completed successfully: [workflow run 52009565941](https://github.com/musicalScorpio/QualityLab/actions/runs/52009565941).
See [verification gates](docs/VERIFICATION_GATES.md) for exact commands,
conditions, failure recovery and validation evidence. Previous individual
commands remain available for diagnosing a failure, but do not replace the
complete mandatory gate.

## 11. Where evidence and planning live

| Location | Responsibility |
| --- | --- |
| `QualityLab/` | Framework, reusable schema/vocabulary, engine, developer fixtures and roadmap (Git-tracked) |
| `Toolshop/.qualitylab/` | Existing private application run history, local baseline and semantic snapshots |
| `AcademyBugs/.qualitylab/` | Separate private application run history, baseline and semantic snapshots |
| `.qualitylab/benchmarks/baselines/<run-id>.json` | M0 capture, per application project |
| `.qualitylab/ontology/runs/<run-id>/snapshot-*/` | Existing M1 evidence, asserted RDF graph and summary |
| `.qualitylab/ontology/runs/<run-id>/discovery-*/` | M2 domain discovery artifacts (created during M2), separate per app |
| Separately permissioned evaluator workspace | Frozen scoring, holdouts and private defect inventories; never accessible to discovery |

Local application projects already exist on the owner's Mac. Their run histories
were not available for verification in this workspace. Do not recreate or
publish those directories. See [project context](docs/PROJECT_CONTEXT.md) for
handoff and safe historic baseline capture commands.

## 12. Decision record and next action

**Local Codex continuation:** read the [M2–M4 handoff](docs/LOCAL_CODEX_HANDOFF.md)
for the verified published baseline, reading order, local evidence boundaries
and precise development sequence.

The current code baseline is the published M0/M1 and M1.1 implementation plus
planning documentation. No full defect-lift result has been measured. **Start M2.0 by finalizing the structured discovery and independent
holdout/evaluation contract.** Keep all of the regular verification functionality
in parallel. M0.4 can be captured on the Mac independently of M2 synthetic work.

Update this roadmap as each subphase is actually delivered: status, source
links, tested commit, reproducible command/gate results, limitations and any
approved change to plan. Update the detailed engineering docs for contracts and
verification, but keep this file the single entry point for phase-level progress.
