# Independent golden fixture corpus (M1.1)

These are **synthetic evidence contracts**, not real applications, historical
runs, prior findings, or defect inventories. They were authored independently
from the published ontology, JSON Schema, SHACL constraints, architecture
and identifier contract. The author did not read the semantic compiler or its
tests and did not generate or tune any expected values from compiler output.

| Positive case | Records | Links | Exact asserted triples | Competency questions |
| --- | ---: | ---: | ---: | ---: |
| `library-roles` | 14 | 9 | 218 | 12 |
| `observatory-booking-api` | 12 | 7 | 186 | 12 |
| `support-scopes` | 10 | 6 | 152 | 12 |
| `empty-snapshot` | 0 | 0 | 0 | 12 |
| Total | 36 | 22 | 556 | 48 |

The three nonempty projects deliberately represent different application shapes:

- A library with patron and staff journeys that share a catalogue path, separate
  observed transitions, aliases, requirements and API operations.
- An API-only observatory booking service with multiple HTTP verbs on the same
  endpoint and all seven explicit schema property data types. No invented UI.
- A support portal with discovered versus observed routes, multiple roles,
  Unicode and quoted requirement text, provenance and nonzero omission counts.
- An empty but contract-valid evidence package (unknown is not false).

Every positive case includes:

- `evidence.json`: a self-contained schema-v1 input. Its hashes and source
  pointers represent invented discovery artifacts; no actual application's
  evidence directories are used.
- `expected.nt`: the exact set of asserted RDF triples, written independently
  according to the published identifier, literal and provenance contract.
  Entailed classes and ontology declarations are not asserted application facts.
- `expected.json`: explicit required and prohibited N-Triples terms; twelve
  competency questions, with declared asserted or inferred query scope and
  precise binding multisets; expected rows for all three production queries.

The independent expected graph files define the oracle, rather than accepting
the compiler's actual graph as a snapshot. Questions test class entailment,
provenance, requirement identity, API property types and directions, role scope,
navigation, edge reification, and the absence of invented assertions, findings
or rules. There are 12 additional expected production-query result sets across
the four cases. An omitted expected row means that particular query should
return no such binding; it does not mean absence is proof of a negative
business fact.

## Negative corpus

The 19 negative cases each independently mutate one aspect of a synthetic input
or the evidence contract:

- Unexpected fields, malformed run identifiers, unapproved requirement
  paths, status mismatches, unsupported HTTP method, absolute API path,
  malformed hashes, missing pointers, unexpected property attributes.
- Duplicate record/link identifiers, dangling links, wrong artifact categories,
  out-of-category pointers, wrong navigation endpoint types, cross-role
  navigation, navigation based on a static route, and invalid API property
  relationship endpoints.

Their `expected.json` specifies the expected exception class, not an exact
implementation-specific wording. This distinguishes schema-level rejection
from semantic/link rejection. They do not encode exploits or actual defects.

## Golden governance

Expected data is checked in and versioned. Do not generate, rewrite, accept,
or update an expected graph or answer set from an observed compiler result.
If a change to the published ontology contract requires an update, an
independent reviewer should author the changed expectations from the new
contract, explain the reason, and review the fixture diff separately from
the implementation. Evaluation is automated; golden authoring is not manual
execution of tests.

This corpus evaluates the **deterministic M1 projection contract / semantic
compiler**, not the correctness of future LLM-derived business concepts or
the quality of any real application. Input fixture hashes are synthetic;
the existing evidence adapter tests cover verification of registered bytes.
The golden author separately verified the evidence against the public JSON
Schema, the expected RDF against the public SHACL constraints, and the expected
question results against the independently authored RDF and ontology. No
product compiler or defect answer key was consulted for that check.
