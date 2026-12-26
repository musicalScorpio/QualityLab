# M2.0 — Frozen discovery protocol v1

Freeze before authoring cases or running inference. Contract changes require a
new version, oracle seal and unseen holdout. No app histories, findings, or
evaluator outputs enter discovery. Only approved input crosses the boundary.

## Evidence and candidates

A trial packet carries version 1, project, tenant, role, revision (opaque safe
identifiers) and evidence. Each requirement carries id E1 etc., kind requirement,
text, authority specification or vocabulary, and scope (domain namespace).
Limit packets to 128 records and 24 KB. The broker retains SHA-256, exact
source pointer, revision and approval. Only reviewed requirement excerpts,
hash-approved directional API declarations and two-ended scoped navigation
or explicitly approved typed intent qualify. No comments, examples or defaults.

The model response is a strict object with version 1 and candidates. Each
candidate has exactly nine strings: evidence, type, subject, predicate, value,
scope, condition, exception, unit. Qualifiers use empty strings if absent.
Only typed concept, attribute, relationship, workflow, rule, role, state and
question proposals with reviewed declarative predicates. No other fields,
RDF, SPARQL, code or arbitrary executable constraints. Scope also includes
project, tenant, role, version and domain. Normalize NFC and whitespace only.
Stable identity hashes bind the scoped tuple and citation. Preserve citations
separately from stable entity IDs. Broker adds definitions, endpoints, authority,
confidence category, alternatives, disposition and reasons. Specification,
contract, observation, inference, unknown and conflict are distinct from
accepted, rejected and quarantined. No cross-scope joins. Vocabulary names
entities only. A visit never proves permission. Missing evidence stays unknown.
Only reconstructed authoritative claims may become supported rules.

## Public controlled grammar and questions

An article followed by a noun names a concept. X means Y defines X. X belongs
to Y gives a directed relationship. A Reader may have at most 3 active items.
Staff are exempt. Preserve count, resource, actor, condition and exception.
Also recognize at least, exactly, explicit permissions/prohibitions, transitions
from state to state, requires clauses, typed field comparisons and API bounds.
Uninterpretable rules require abstention. Conflicting rules are disputed.

Freeze questions about named concepts, relation direction, field direction,
bounds and actors, exceptions, observed transitions, disputed claims, supported
citations and rules with missing evidence. Compare exact scope-preserving tuples
with pre-frozen expectations. Disallow invented authorizations and weak matches.

## Evaluation and release

Independent author freezes synthetic inputs and answers separately before
execution. Public synthetic CI and a novel separately permissioned holdout
are distinct. Only evaluator can open holdout after result freeze. No tuning
on returned scores. Discovery workers have no code, search, model history,
filesystem, network or evaluation tools. Stop on failed canaries.

All prior automated gates must pass. 100% of accepted schema, SHACL, scope
and citations valid. No leakage, cross-tenant contamination, invented
authoritative rules or overwrite. Concept and relation precision ≥90%,
recall ≥80% separately; ≥90% competency answers, 100% curated mutants killed.
Report per case, micro/macro counts, abstentions, uncertainty, failures,
versions and usage. Empty predictions cannot meet recall. Invalid mutants,
timeouts and unapproved spending fail the gate.

Repeat identical packets at least three times across A deterministic,
B single pass, C two passes without critic, D two passes plus fresh critic.
C and D have matching total token, cost and wall-time ceilings. No fallback.
Record actual usage or explicitly unknown. Synthetic replays cannot substitute
for repeated real-model trials. Pilot only after independent isolation,
quality and matched model checks pass. Local pilots use separate approved
projects and immutable private attempts. Stop on insufficient clean intent.
M3 alone can plan tests from qualified claims.
