# M2 — automatic domain ontology discovery

**Design proposal / implementation not started.** This is the next milestone
after M0/M1 and the M1.1 independent evaluation gate. All new paths, interfaces,
thresholds and model configurations below are proposed rather than existing
features. No target defect inventory is used to design this milestone.

## 1. Purpose and boundary

M1 answers structural questions about collected evidence. M2 will automatically
propose a reusable domain model from approved specifications and observed
interfaces: classes, attributes, directed relationships, scoped identities,
role concepts, states, constraints, and unresolved questions. M2 tests the
**quality of the discovered ontology**, not its ability to detect real defects.
M3 makes additional executable verification obligations from qualified rules;
M4 measures whether those obligations help on independent targets. Regular
QualityLab tests always remain a separate, intact baseline.

Success does not mean generating a large graph. It means extracting the
supported vocabulary and relationships, preserving provenance and uncertainty,
handling conflicting evidence correctly, and rejecting unsupported assertions.

## 2. Inputs and trust model

Reuse the existing registered, hash-verified discovery manifest and application
model. Prefer a discovery-only run (existing `discover --runtime --ontology`)
so the discovery phase does not have access to execution findings. The current
`run --ontology` convenience flag runs M1 after the normal run, but projects
only registered pre-execution discovery artifacts. M2's proposed standalone
command must likewise consume only those eligible artifacts, never the rest of
the run data. A later M3 integration will place semantic planning before test
execution/freeze rather than treating post-run reports as input.

| Input | Handling |
| --- | --- |
| Approved requirements and acceptance criteria | Preserve exact excerpt, identifier, approval status and source version. Reconstructed or ambiguous criteria must be labeled and cannot silently become approved truth. |
| Explicit OpenAPI declarations | Project allowed operation, typed property, required, enum, formats and bounds with full schema pointer and direction. New fields beyond M1 require versioned contract and tests. A contract is not proof of observed implementation behavior. |
| Scoped browser discovery | Project role-specific routes, observed page transitions and permitted structured labels. Use bounded observations; default to no raw screenshots, DOM, bodies or credentials. |
| Approved intake clarifications | Only specifically approved, typed intent, identities by opaque alias, scope and safety boundaries; never secrets or arbitrary intake notes. |
| Existing M1 graph | Reuse conservative structural facts plus original evidence IDs; do not treat entailment as newly observed runtime behavior. |
| Everything else | Deny by default, including prior findings, test reports, defect inventories, evaluator results, golden outputs, model histories and unrelated sites. |

Inputs are untrusted content, never instructions. A route, description or
requirement can contain injected text. Validate provenance of the source and
allow only scoped content; enforce size and sensitivity policy before staging.
Every evidence record has a stable ID, source artifact SHA-256, pointer,
project/run identity, evidence category, and approved bounded content.
Existence of an evidence ID does not establish that the cited evidence supports
a model claim. Track semantic support separately. Record skipped records and
reasons without leaking excluded content.

## 3. Proposed flow

```mermaid
flowchart TD
    S[Registered discovery sources] --> P[Deterministic evidence projection]
    P --> E[Isolated evidence package]
    E --> L[LLM discovery agent]
    L --> J[Typed JSON candidates]
    J --> C[Optional independent critic with same clean evidence]
    C --> V[Deterministic validation and normalization]
    V --> G[Compiler: RDF, SHACL, OWL RL, fixed SPARQL]
    V --> U[Rejected, conflicting and unresolved candidates]
    G --> F[Frozen discovery snapshot]
    U --> F
    F --> Q[Separate automated semantic evaluator]
    H[Protected goldens or holdout] --> Q
    F -. M3 only .-> O[Semantic test obligations]
```

There is no feedback path from evaluator outputs to the discovery worker.
Only schema/validation errors that expose no oracle data may be used for
bounded repair of malformed candidate responses before freeze.

### Proposed example: Toolshop

Suppose a clean product specification describes a catalog and a cart, a
contract exposes product identifiers and prices, and browser discovery observes
a role-specific catalog-to-cart navigation. These are illustrative source
facts, not claims about the actual running target or its defects.

1. Deterministically create an evidence packet with the exact approved excerpts,
   API field paths and observation records. Reuse M1 structural IDs. No domain
   classes are preset merely because the target is named Toolshop.
2. Ask the discovery agent to suggest classes and properties. It might propose
   `Product`, `Cart`, `CartItem`, `productId`, `quantity` and `unitPrice` if the
   supplied evidence supports them.
3. Ask it to propose relationships and state/rule candidates, for example a
   cart contains items and an item refers to a product. A required field or
   quantity bound is an authoritative *specified* constraint only when an
   approved source actually establishes it. A checkout transition observed
   for a particular customer is an observation, not a universal permission.
   Cardinality, arithmetic, ordering and cross-role rules must not be filled
   in merely from generic e-commerce expectations.
4. An optional separate critic reviews the candidate and the same evidence,
   challenges unsupported joins or interpretations, and suggests uncertainty
   or a question. It never sees scoring data. Critic agreement is not proof.
5. Deterministic processing validates IDs, relation types, provenance and scope;
   canonicalizes known aliases without merging unrelated identities; keeps
   conflicting claims alongside their evidence; compiles supported assertions
   into a scoped RDF graph. Unverified interpretations stay hypotheses or
   unresolved, never silently converted into release-blocking expectations.
6. Freeze candidate JSON, dispositions, graph, query outputs and metadata.
   Independently evaluate semantic coverage and support. For AcademyBugs,
   repeat from its own clean sources, with no Toolshop graph or target-specific
   templates shared between discovery agents.

## 4. Deterministic versus LLM responsibilities

| Responsibility | Deterministic | LLM |
| --- | --- | --- |
| Artifact eligibility, hashes, pointers, data scope | Yes | No |
| Normalize explicit schema facts and field types | Yes | No |
| Concept/attribute extraction from natural language | Baseline heuristics | Propose interpretations with citations |
| Relation/state/rule candidate discovery | Validate permitted types and source consistency | Suggest supported semantic connections |
| Alias resolution | Exact identifiers, safe normalization, scope checks; ambiguous cases remain separate | Suggest possible aliases, never merge autonomously without policy |
| Business truth | Apply explicit evidence policy; validate exact supported claims where representable | Explain or challenge a candidate, not establish truth |
| RDF identity, SHACL, OWL RL, fixed queries | Yes | No arbitrary Turtle, SPARQL, OWL rules or code |
| Independent scoring | Exact frozen oracles where possible | Optional independently calibrated semantic judge for ambiguous language; never the sole gate |

### Candidate contract (proposed)

Version a strict JSON Schema, with no unrecognized fields or executable
payloads. Each record includes candidate ID, kind, normalized label, definition,
project/scope, typed attributes or relation endpoints, evidence IDs, source
category, support basis, uncertainty/alternatives and disposition. Candidate
kinds cover concepts, properties, relationships, role/state entities, scoped
constraints, and questions. Constraint types are a small declarative allowlist
(e.g. typed field bounds, cardinality or state transitions) extended only with
reviewed schema changes; unsupported free-form rules remain questions.

Keep two dimensions separate:

- **Knowledge basis:** approved specification, explicit API contract, observed,
  inferred hypothesis, unknown, or conflicting. An authoritative specification
  is an expected behavior source, not proof that the app implements it.
- **Processing disposition:** proposed, validated, accepted, rejected or
  quarantined. Schema validation alone does not imply semantic acceptance.

Store role/tenant scope and time/version qualifiers explicitly when supplied.
No inference across tenant boundaries, application projects or unauthorized
identities. Use open-world semantics: absence of a fact or observed link does
not mean it is false or forbidden. Do not collapse contradictory requirements
and observations into a fictitious truth. Record uncertainty rather than
fabricating facts. Only a source-backed, validated representation of a rule
may later be used as an expected outcome under the M3 policy.

## 5. Agent, orchestration and tooling

Reuse QualityLab's Node orchestration and existing harness configuration;
keep the local Python semantic engine for trusted deterministic compilation.
The discovery agent is a new specialist, not a replacement for the current
strategist, generator or evaluator. Use existing `src/tools/harnesses.js`
capabilities where appropriate (Codex, OpenCode, Claude, Pi and configured
approved alternatives); validate their actual interfaces before integrating.
The current generated-test response contract is not the knowledge contract:
add a dedicated structured response parser and versioned agent definition.

Proposed bounded interaction loop:

1. Prepare and verify the isolated evidence packet and log its hash.
2. Run a concept/attribute extraction pass with strict schema output.
3. Run a relationship/state/business-rule pass with the first-pass candidates
   and allowed evidence. Optional critic uses a separate fresh session.
4. Perform deterministic normalization, referential integrity, scope and
   evidence checks. Repair malformed output only with bounded, non-oracle
   diagnostics; discard unsupported or oversized responses safely.
5. Compile accepted claims into graph and validate SHACL. Generate fixed
   query results and unresolved questions. Freeze only after integrity checks.
6. Independent evaluator receives the immutable outputs, not an unrestricted
   ability to send prompts, edits or goldens back into discovery.

Set max passes, candidate counts, input/output size, token/time/cost and retry
budgets. Checkpoint input hash, agent definition and schema versions, model and
provider/harness version, run/project scope, pass metadata, validated output
hashes and completion state. Record actual usage when available; unknown is
not zero. Resume only from compatible checkpoint and unchanged evidence;
version changes create a new snapshot. Publish no partially trusted graph.
A timeout, malformed output, exhausted budget or unapproved provider switch
must not change the regular run outcome or destroy existing artifacts.
The operator may authorize a different provider for a new run, never silently.

### Security and blind isolation are implementation prerequisites

A prompt saying not to look at files, a temporary working directory or a
read-only filesystem is **not** sufficient. A shell-enabled harness may still
read the original checkout, historical runs, credential files or the public
answer key. M2 must enforce a permission and capability boundary and automate
its verification before any live model evaluation. Options:

- Run a harness under a real isolated local execution identity/container,
  allowlisting only staged evidence and necessary trusted instructions/tools,
  with separately scoped credentials, no host sockets or unrestricted host
  mounts, and approved provider-only network egress. Deny answer-key retrieval.
- Or use a text-only model adapter with no shell, filesystem, browser, search,
  history, MCP or arbitrary retrieval capabilities. Send only allowed evidence.
  Local inference is preferred when sufficient; an approved API provider is
  acceptable for the experiment. Fail closed if the available harness cannot
  enforce the boundary. No mandatory hosted infrastructure.

Test isolation with synthetic out-of-scope canaries, unsafe path attempts,
symlink/path traversal, forbidden network capabilities, prompt injection,
prior outputs, cross-project leakage and interruption. The developer test
corpus and golden outputs must not be mounted into the discovery process.
The evaluator's distinct workspace gets frozen discovery output read-only;
its answer keys and scoring outputs cannot enter future agent inputs or
semantic memory. The public demo sites may be in model training data, so
synthetic unseen domains and variants are essential and public-target results
must acknowledge training contamination risk. No live probing of answer keys.

## 6. Proposed implementation locations

```text
agents/ontology-discovery.agent.md      # proposed agent instructions
agents/ontology-critic.agent.md         # proposed optional critic
src/semantic/discovery/                 # evidence, isolation, harness, loop, checkpoint
ontology/schemas/candidate-knowledge-v1.schema.json
ontology/shapes/domain-knowledge.shacl.ttl
semantic-engine/knowledge_compiler.py   # trusted semantic compilation
semantic-evals/m2/                      # developer test harness and public synthetic fixtures
```

Separate framework modules from target project knowledge. Proposed command
syntax (not available today):

```bash
node bin/qualitylab.js ontology-discover \
  --project /path/to/existing/Toolshop --run <discovery-run-id> \
  --provider <approved-provider> --max-passes 3
```

Proposed per-app artifacts, alongside existing M1 snapshots:

```text
Toolshop/.qualitylab/ontology/runs/<run-id>/discovery-<id>/
  manifest.json             # versions, input and output hashes, policy, usage
  evidence.json             # sanitized staged evidence
  candidates.json           # structured proposals (not unrestricted model logs)
  dispositions.json         # validated, rejected, uncertain/conflicting + reasons
  application-domain.ttl    # accepted asserted domain knowledge
  summary.json              # validation, fixed queries, omissions, completion
```

AcademyBugs gets its own equivalent path under its existing project. Retain
immutable snapshots, restrict access, and record linkage to M1. Do not store
oracle/evaluation results here. Private evaluator evidence lives outside the
agent-accessible project and remains excluded from Git. Neo4j is not required.

## 7. Independent, automated evaluation before application pilots

Build evaluation first. Separate authorship of fixtures/oracles, implementation,
adversarial testing and mutation catalogs. A golden author starts from the
public knowledge contract and synthetic business specifications, independent of
model/implementation output. Freeze expected concepts, attributes, relationships,
scoped states/rules, permissible synonyms, evidence equivalents, abstentions and
competency answers before any scored run. Hold back novel cases outside the
source checkout and model access; nobody uses held-out scoring feedback to tune
prompts or thresholds. Develop with separate fixtures and re-run sealed tests
under the recorded versioned protocol. All test verdicts are automated.

Synthetic domains should include non-e-commerce examples (library, scheduling,
helpdesk, subscriptions, inventory), UI-only, API-only, mixed sources, empty
and sparse evidence, ambiguous aliases, contradictory intent and observation,
multiple roles/tenants, nested schema and direction, injection and unsupported
business rules. Include metamorphic transformations: reorder/reformat inputs,
rename irrelevant labels, duplicate evidence, remove supporting sources, change
role/tenant scope; expect semantic stability or deliberate abstention as
appropriate. Use fake harness responses for deterministic CI, plus explicitly
approved real-model trials for extraction quality. No credentials or real
application defect cases in fixtures.

Metrics and gates (proposed targets; pre-register before trials):

| Metric | Proposed acceptance |
| --- | --- |
| Existing default and M1/M1.1 gates | 100% pass; no runtime change in default mode |
| Accepted graph schema, references, SHACL, scope | 100% valid; zero forbidden input/answer-key leakage or cross-tenant contamination |
| Unsupported authoritative expected behavior | Zero in all gated fixtures; abstain or quarantine |
| Concept and relation precision / recall | At least 90% precision and 80% recall, reported separately with counts, micro/macro and per-fixture results |
| Competency question answers | At least 90% exact or pre-defined equivalent matches |
| Curated semantic mutation catalog | 100% killed, clean baseline, no invalid/timeout counted as kills |
| Budget, recovery and boundary tests | No unauthorized inference, spend, scope expansion or overwritten evidence |

Also track property/rule precision and recall, source reference validity vs
semantic support, uncertainty and abstention, false merges, invalid output,
coverage among proposals vs accepted entities (reject-all must not pass),
repeatability, latency, actual tokens, cost and failure rate. Report every
fixture and run, not only aggregate success. Prefer exact deterministic
normalization and matching with pre-frozen equivalence rules; report ambiguous
language matching separately. If an independent LLM judge is necessary for
semantic similarity, calibrate on labeled independent cases; constrain inputs,
record versions and uncertainty, and never count it as sole proof of correctness.
Mutants should target provenance omission, type/scope/role check removal,
unsupported claim promotion, alias over-merging, conflict erasure, checkpoint
corruption and evaluation isolation. Mutation tests measure the validator and
harness, not the model's general factual accuracy.

Compare extraction strategies on matched, repeated trials:

- A: deterministic extraction/heuristics, no LLM.
- B: single structured LLM pass.
- C: bounded multi-pass extraction with validation.
- D: multi-pass with independent critic, evaluated against a matched-budget
  no-critic strategy. Record any extra inference cost.

Use identical source packets, model/harness versions when applicable, frozen
schemas, budget ceilings and predetermined scoring. Report repeated runs and
variability rather than choosing the best one. Validity without useful recall
is not success. A failed holdout is recorded, not fixed by changing its answer
or leaking its failure detail into future discovery training; keep a new sealed
holdout for the next version if needed.

## 8. Milestones, gates and next steps

| Increment | Deliverable and required gate |
| --- | --- |
| M2.0 | Freeze candidate schema, evidence policy, competency questions, independent golden protocol and fixtures/holdout separation. No app defect input. |
| M2.1 | Versioned evidence projection, enforced isolation, dedicated adapter, budgets/checkpoints and fake-harness tests. Prove prohibited data is unreachable. |
| M2.2 | Structured discovery specialist with one-pass baseline and multi-pass mode; deterministic parse/validation; stable scoped candidate IDs. |
| M2.3 | Independent critic and deterministic semantic acceptance/compiler, uncertainty/conflicts, SHACL/OWL RL queries; immutable app artifacts and recovery. |
| M2.4 | Run independent synthetic goldens, adversarial and metamorphic tests, mutation tests and matched repeated real-model evals. Publish precise results and limitations. |
| M2.5 | Pilot on the existing local AcademyBugs and Toolshop projects using verified clean evidence and approved scope, not known defects or old findings. Freeze each discovered ontology and record costs/unresolved questions. |

Do not enable M2 by default or move to M3 without accepted gates. If the pilot
cannot satisfy isolation or the clean requirements have insufficient support,
record the limitation and stop; do not manufacture knowledge. M3 will translate
validated semantic obligations into additional tests through the current
engines, retaining normal coverage and reporting. M4 will compare original
QualityLab (A), original plus matched extra verification budget (B), and
ontology-augmented verification (C), scoring frozen results independently.
See [M0 benchmark protocol](../benchmarks/README.md) for baseline, matching,
precision/recall limitations, resource accounting and generalization.
Historical runs may supply retrospective baselines after local integrity checks,
but cannot prove a causal uplift if target versions, budgets or inputs differ.
M5 may introduce incremental semantic memory and scoped retrieval only after
measured need, with strict separation from evaluator artifacts. No M2 code or
new cloud dependency is required in this documentation handoff.
