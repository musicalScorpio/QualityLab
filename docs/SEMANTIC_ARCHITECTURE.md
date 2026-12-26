# Semantic Quality Intelligence

## Scope

QualityLab retains its existing autonomous verification lifecycle. The new
semantic layer is opt-in. M0 captures baseline metadata and evidence identity.
M1 compiles a conservative graph from the finished run's pre-execution
discovery manifest and extracted approved requirements. It does not generate
tests, run another browser, call a model, change coverage, alter existing
reports or update a historical SQLite ledger. The next milestones introduce
LLM ontology engineering and additional testing.

```mermaid
flowchart TD
    Input[Approved requirements and application] --> Discovery[Existing discovery and application model]
    Discovery --> Regular[Existing strategist and generation]
    Regular --> Tests[Existing test engines]
    Tests --> Freeze[Frozen run evidence]
    Discovery --> Projection[Allowlisted M1 evidence projection]
    Projection --> JSON[Versioned semantic JSON]
    JSON --> Compiler[Local deterministic compiler]
    Compiler --> Validate[JSON Schema and SHACL]
    Validate --> Graph[Project-specific RDF snapshot]
    Graph --> Query[OWL RL and fixed SPARQL queries]
    Freeze --> Baseline[M0 read-only baseline metadata]
    Freeze --> Evaluation[Independent evaluation]
    Hidden[Separate hidden defect registry] --> Evaluation
```

The implementation of the convenience `run --ontology` flag invokes the M1
projection **after** the regular run returns. It only reads the two registered
discovery artifacts, not the just-produced evaluation result. A failed projection
is reported separately and never changes the original run's status or evidence.
The standalone `ontology --run <id>` exits nonzero on projection failure.
M2/M3 will design a separate pre-evaluation discovery/planning stage for
semantic test generation and freeze combined evidence before any answer key is
opened. No LLM is used by M1.

### Opt-in M2 discovery

The [discovery broker](M2_DISCOVERY.md) projects registered model and manifest
records under an external source policy. The scoped path starts a new local
worker for each pass. A separate critic can object. The validator makes the
support decision and the Python domain compiler checks scoped IDs, RDF
endpoints, SHACL shapes, entailments and queries. A completion digest binds
the evidence packet, outputs, and broker identity to a single attempt.
The operator can use the original finished-run M1 command independently.
M2.4 release evaluation and M2.5 pilots are pending.

## Data flow and tooling

1. The CLI opens a finished run in read-only SQLite mode, identifies only the
   registered `application-model.json` and `application-manifest.json`, checks
   bytes against registered SHA-256 hashes, and rejects symlinks, invalid run
   identifiers, oversized files, and changes to artifacts.
2. `src/semantic/project.js` copies only explicitly allowed fields. Imported
   requirement records must originate from `docs/qualitylab-requirements/`.
   OpenAPI operations and top-level typed schema properties are projected from
   the pre-execution manifest. Static routes, observed role-specific pages and
   observed navigation edges are distinct. Missing, unapproved or unsupported
   records are counted. No unvalidated implicit relationship is inferred.
3. The adapter sends structured JSON to a trusted Python child in a temporary
   directory using stdin. The child receives a minimal environment, no
   credential configuration or project directory, no arbitrary SPARQL or source
   file paths. It reads version-controlled ontology resources only.
4. The compiler validates JSON Schema and link types, creates deterministic
   project-scoped URIs, captures provenance, validates via SHACL, and runs OWL
   RL on a separate graph for fixed SPARQL queries. The generated Turtle contains
   asserted facts, not the entire inferred closure. The graph hash is computed
   from sorted N-Triples, independent of serialization order.
5. The adapter writes a new private snapshot:
   `.qualitylab/ontology/runs/<run-id>/snapshot-*/evidence.json`,
   `application.ttl`, and `summary.json` (completion marker, hash, omissions,
   validation status, query output). It never overwrites prior snapshots or
   modifies original run evidence.

## Competency questions implemented

- Which explicit requirements, interface operations, properties, screens and
  identities were represented? OWL RL class entailments support broader
  inventory questions as well as exact classes.
- Which navigable pages were observed for an identity? Links are only accepted
  when both endpoints were observed in that same identity.
- Which acceptance criteria have no **semantic assertion link** in this graph?
  M1 contains no assertion observations, so this query intentionally returns all
  projected criteria. It is not a traditional coverage score.

## Governance

The semantic JSON contract has a strict, versioned shape and controlled
predicate vocabulary. Stable record identity is scoped to project and source
concept, while run provenance is snapshot-specific. Evidence references point
to exact artifact bytes and a JSON pointer. A source can specify a requirement
without establishing its truth, completeness or correctness. SHACL establishes
structural consistency only. An observed identity never grants authorization.
Unknown relationships or requirements remain unknown, not implicitly forbidden.

M1 is deliberately conservative: it excludes model-wide heuristic entities,
unapproved requirement files, free-form clarifications, DOM labels, network
bodies, schema defaults/examples, arbitrary runtime actions, raw auth data,
finding reports, generated tests, and evaluation data. It only projects
top-level explicitly typed API properties. Route paths can still carry
application-specific identifiers; protect snapshots as private evidence.
Source documents themselves must be clean and independently selected: an
allowlist cannot detect a known defect deliberately inserted into a requirement.
No full OS sandbox is asserted for the trusted compiler. M2 will require
separate least-privilege execution and verified retrieval boundaries before
allowing any LLM to inspect application knowledge.

## M1.1: semantic evaluation gate

M1.1 evaluates the compiler separately from applications and known defects.
An independent agent creates a golden corpus from the public vocabulary,
schema and graph contract, a second agent authors adverse and metamorphic
scenarios, and a third creates a curated mutation catalog. The golden runner
passes only synthetic evidence to a staged copy of the compiler, freezes the
output, then compares it against expected graphs and competency question
answers. The mutation runner applies single semantic violations to disposable
copies and requires every one to be detected by automated tests, with a clean
baseline and original source integrity check.

The contract now also matches source JSON pointer categories at the compiler
boundary (requirement indexes, explicit API operation/property pointers and
runtime/static screen/edge pointers). Property direction and direct
relationship origin must agree with evidence, and routes containing dot
segments are invalid. The projector also rejects malformed HTTP method types
and array-valued schema property maps rather than inventing valid facts. These defense-in-depth checks were motivated by
independent synthetic negative tests, not target application defects.

See [M1.1 semantic evaluation](../semantic-evals/README.md) for evidence
governance, actual command usage and limitations. Evaluation of business truth
and LLM-generated domain discovery remains an M2 objective.

## Later milestones

- M2: LLM proposes new domain classes, properties, relationships, business rules
  and questions using strict structured knowledge contracts, validated evidence,
  deliberate approval and deterministic compilation. No pre-populated benchmark
  concepts. Evaluate ontology quality separately.
- M3: derive generic testing obligations, use existing execution infrastructure
  and capture assertion-level evidence.
- M4: independent equal-budget comparisons and reports.
- M5: incremental, version-aware knowledge, scoped MCP and retrieval if justified.

See [benchmark methodology](../benchmarks/README.md). Neither Neo4j nor a
cloud knowledge service is required.

For the detailed next-milestone proposal, see [M2 automatic domain ontology
discovery](M2_IMPLEMENTATION_PLAN.md). See [project context](PROJECT_CONTEXT.md)
for the local application evidence layout, research decisions and handoff.
