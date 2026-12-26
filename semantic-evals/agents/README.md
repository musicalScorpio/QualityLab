# Independent testing agent work protocol

M1.1 separates authorship and review. Three independent coding-agent workstreams
were used for the initial corpus, independent tests, and mutation harness.
These repeatable role instructions are harness-agnostic: run them with an
approved coding harness in isolated workspaces during development, then check
in the reviewed automated test assets. Everyday regression execution is fully
deterministic and makes no model calls.

| Role | Allowed input | Output | Must not access |
| --- | --- | --- | --- |
| Golden author | Published ontology, schema, SHACL, query/identifier contract | Synthetic input, exact expected graph and query answers | Compiler implementation, actual compiler outputs, other test authors' work, target defects |
| Adversarial test reviewer | Public contract, implementation under test | Independent reproducible negative, generative and metamorphic tests | Golden answer keys, known target defects, evaluation leakage |
| Mutation reviewer | Compiler source, public contract, fixed automated test commands | Auditable mutant catalog and runner | Known target defects, historical application findings |
| Independent evaluator | Frozen candidate output and committed expected outputs | Machine-readable pass/fail metrics | Ability to tune discovery prompts or change candidate behavior |

For repeat authoring, give each role only its authorized files in a separately
permissioned workspace. Merely telling a harness not to inspect a shared
filesystem is not an enforced access-control boundary. Freeze expected
answers and their hashes before executing candidates. Do not give evaluation
results back to an application discovery agent or tune it to an answer key.
Infrastructure regression fixes must be motivated by public contracts, not
by patterns in known application defects. Record disagreements without
silently editing expectations.

No human is required to execute test cases or decide whether the gate passes.
A human may review changes to the public contract and authorize new golden
fixtures, without executing manual tests.
