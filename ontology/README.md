# Ontology resources (M1)

The semantic foundation extends the existing QualityLab discovery model; it does
not replace any existing test suite, generator, report, or SQLite table.

| Folder | Purpose |
| --- | --- |
| `core/` | Versioned, domain-neutral OWL vocabulary (TBox) |
| `schemas/` | Strict JSON contract for evidence passed to the compiler |
| `shapes/` | SHACL integrity constraints, not assertions of business truth |
| `queries/` | Fixed, version-controlled SPARQL competency questions |
| `domains/` | Future reusable domain vocabulary; empty of application-specific claims in M1 |
| `patterns/` | Future verification obligations; no benchmark-specific patterns |

Application-specific RDF (ABox) is stored in the evidence project, outside this
repository. Node projects the recorded model and pre-execution manifest into
schema-constrained JSON; Python compiles it deterministically. Each record has
an evidence reference (artifact name, hash, JSON pointer) and a knowledge status:
specified, discovered, or observed. Inferred class memberships are computed for
queries but never represented as new observed facts.

A requirement identified in an imported document is **specified**, not
independently proven or automatically an authoritative executable business
rule. Absence of a fact means unknown. Assertions and rule validation arrive
later. M1 does not invent a domain model from names.

See [SEMANTIC_ARCHITECTURE.md](../docs/SEMANTIC_ARCHITECTURE.md) for the full
protocol and limitations.
