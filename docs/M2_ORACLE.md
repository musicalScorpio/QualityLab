# M2 v1 synthetic ontology evaluation

The [public protocol](M2_PROTOCOL_V1.md) defines the controlled grammar and
thresholds. An independent author prepared 19 synthetic packets, 78 expected
claims and 114 exact answer sets from that contract before candidate execution.
The author did not read discovery source or producer outputs to set expectations.
The [seal](../semantic-evals/m2/oracle/seal.json) commits to the exact bytes of
the public packets and answers. Keep it under review with the protocol. A hash
cannot prevent a writer replacing both files and the manifest.

## Public engineering gate

From the framework root run `node semantic-evals/m2/oracle/score.mjs`. The
evaluator checks input integrity and sends only the input array to a fresh
`node semantic-evals/m2/candidate.mjs` over stdin. The trusted synthetic
producer writes one JSON array on stdout in the same order. A timeout, oversized
response, crash or malformed submission fails closed. After process exit the
evaluator freezes the response bytes and records their SHA-256 before opening
the answer file. It runs evaluator self-checks and prints a single JSON report
with per-case and aggregate scores. A failing verdict exits nonzero. Run
`node semantic-evals/m2/oracle/check.mjs` to exercise just the scorer against
corrupted copies of frozen expectations without invoking discovery.

The public corpus exercises scoped requirements, navigation, directed relations,
roles, counts, exceptions, prohibitions, state transitions, field comparisons,
contradictions, weak evidence, evidence removal, order changes and abstention.
Coverage is limited to a controlled synthetic subset. A deterministic replay
has no paid usage and provides no estimate of real-model quality. Public CI
runs as the checkout owner and provides process ordering only. Its answer files
are public. Restrict actual model workers through an independently verified
capability boundary.

## Exact contract and thresholds

* Align each answer by packet index. Scope includes project, tenant, role and
  revision by packet and domain by evidence. Each entry has only `claims` and
  `questions`. Claim fields are the nine protocol strings plus `domain` and
  `disposition`. Empty qualifiers are empty strings. No fuzzy matching,
  inferred synonyms, transposed endpoints or equivalent citations.
* Count only supported and observed claims in accepted metrics. Compare
  unique typed tuples within each packet, ignoring citation only in the entity
  counts. Independently match **every** accepted tuple including its citation
  and domain. Any unsupported acceptance, missing rule or attribute, changed
  dispute set or incorrect abstention set fails this synthetic gate.
* For each case report true positives, false positives, false negatives,
  precision and recall separately for concepts, relationships, attributes,
  rules, workflows, cited acceptances and disputes. Sum counts for micro
  rates. Macro rates average cases with a defined denominator for each rate.
  Undefined rates are null. Require both micro and macro precision ≥90% and
  recall ≥80% for concepts and relationships independently. Empty predictions
  cannot pass. Structural and SHACL validation are separate mandatory gates.
* Each packet has six set-valued answers. `concepts` contains labels,
  `relationships`, `exceptions` and `observations` contain ordered pairs, and
  `disputed` and `gaps` contain citation IDs. A gap is a specification
  requirement with no supported rule. The frozen answers are separately
  authored. Each set requires exact equality including empty answers, with
  duplicate entries invalid. At least 90% of the full sets must match.

## Separately administered synthetic trials

An independent evaluator prepares novel synthetic packets and answers outside
application projects and the checkout. Keep evaluator code pinned in a trusted
copy. Use an evaluator-only identity with an external canonical 0700 directory,
single-link private files, no inherited ACLs granting access, and an independent
broker. The following commands are for that identity only.

```sh
node semantic-evals/m2/oracle/holdout.mjs register "$VAULT"
node semantic-evals/m2/oracle/holdout.mjs score "$VAULT" "$SEAL_SHA256" "$OUTPUT_SHA256"
```

1. Before execution, supply private `inputs.json` and `answers.json` in the
   public format. Registration creates an exclusive `seal.json`. Escrow its
   printed SHA-256 in an independent immutable trial register alongside the
   runtime version, source digest, protocol, budgets and run schedule.
2. The broker verifies the registered input hash and releases only input
   bytes. Stage allowlisted dependencies under a restricted identity or a
   deny-by-default OS sandbox. Prove a private canary cannot be read, the
   worker cannot spawn processes, write or reach the network, and the approved
   input channel works. Stop on failure. The evaluator CLI checks file owner,
   permissions and integrity. It relies on the external broker for enforcement
   of worker isolation and freeze order.
3. Terminate the producer and freeze its exact stdout as private `frozen.json`
   using exclusive creation. The broker registers the SHA-256 before scoring.
   For repeated experiments freeze all attempts before releasing any scores.
   The score command checks the registered output and seal before opening
   answers. Restrict reports, errors and trial artifacts to evaluators. Treat
   any failed attempt as part of the trial record. Never use a score to tune
   production prompts or to edit a frozen case.

This interface requires independent provisioning and verified worker isolation.
It does not certify either condition. Public CI cannot qualify a holdout, an
application pilot, real-model repeats, or an improvement in defect detection.
