# M2 shadow discovery

## Decision and scope (M2.0)

Capture the first application model and pre-execution manifest during MODELING_APPLICATION. The attempt completes or blocks before planning or reporting. M1 remains independently addressable from finished runs. M2 has no execution authority, test handoff, change to the frozen test inputs, verdict or coverage. No agent may consult historical results or defect-derived patterns. No evaluation feedback enters discovery.

**Trust assumptions.** The local installation, Python compiler, approved broker, source approver and inference runtime are trusted. Keep the installation and external approval file under operator control. Run against a separately maintained, clean specification. A filename, a hash, a language model and a keyword screen cannot establish that a source has never been contaminated. Source approval is a product provenance decision. All verification, isolation and rule decisions run automatically.

## Evidence and isolation (M2.1)

Use Node 22.13+ on macOS with sandbox-exec, and the existing optional semantic Python environment. Other platforms block this feature. Use an absolute, canonical path outside the project to a regular approval JSON file. Never source this path from an application configuration or a model. A minimal policy looks like this.

```json
{
  "version": 1,
  "sources": [{
    "file": "docs/qualitylab-requirements/requirements.md",
    "origin": "product",
    "revision": "v1",
    "scope": "rental",
    "authority": "specification",
    "sha256": "<lowercase SHA-256 of approved file bytes>"
  }],
  "operations": [],
  "routes": ["/catalog", "/rentals"]
}
```

Use `shasum -a 256 docs/qualitylab-requirements/requirements.md` to obtain a source digest. Match the original requirement ID and text against the registered pre-planning model. A story or vocabulary-only document can name concepts. For an API declaration approve the SHA-256 of the UTF-8 JSON.stringify serialization of the entire reviewed operation in manifest.api.operations. Include only reviewed routes, without customer identifiers. Runtime paths must match exactly at both ends and retain a common pseudonymous identity. Unapproved sources are omitted. Changed approvals, unsafe links, empty packets and budget overruns block discovery.

Agents see short evidence IDs and typed fields. The broker retains artifact pointers, hashes, revisions and scopes. No generic repository search, target browsing, raw web text, answers, failures, generated tests, registries, snapshots, credentials, evaluation results or private provenance maps are supplied. Denial probes and a separate session per role precede extraction. A sandbox boundary cannot erase public training knowledge.

## Domain contract (M2.2)

A proposal cites one evidence ID and supplies type, subject, predicate, value, scope, condition, exception and unit. Empty qualifiers are explicit. The broker adds the application domain. Authority and source reconstruction govern promotion. Vocabulary, attributes, explicit relationships, count constraints, permissions, transitions, conditional requirements, compatible field comparisons and declared API bounds have bounded forms. Observed navigation carries no grant. Unrecognized interpretations stay unresolved. Overlapping conflicts are quarantined. Unknown terms and unmapped constraints remain gaps. SHACL checks graph shape. Domain claims never enter the M1 graph or an application verdict.

## Independent agents (M2.3)

Three fresh extractors receive role-specific evidence. The challenge pass sees proposals without agent identities. Deterministic validation retains veto power. The default provider runs lightweight local grammar-based workers, with no model, Ollama, cloud, GPU or network requirement. The project CLI permits offline inference only.

## Evaluation contract (M2.4)

Freeze public synthetic inputs and their answer digest separately. Send only inputs to the candidate. Close the workers and freeze outputs before loading answers. Require exact qualifiers, no unsupported promotions, no leaked canaries, complete rule recall on the controlled grammar corpus and detection of every curated mutation. Record model-assisted trials separately. Every mutation must reach a failing assertion after a passing baseline. Timeouts, broken imports and syntax errors fail the gate.

## CLI and handoff (M2.5)

```sh
node bin/qualitylab.js discover --runtime --project /absolute/project --non-interactive --semantic-discovery /absolute/approved.json --json
node bin/qualitylab.js run --project /absolute/project --non-interactive --semantic-discovery /absolute/approved.json --json
```

For offline, scoped discovery from a finished run, use a separate approval
policy. Include `context` with `project` (SHA-256 of the ledger project ID),
`tenant`, `role`, `revision` and the approved `identities` array at policy root.
The broker revalidates the selected run, registered model and manifest digests,
source approvals, and each excerpt before staging a packet. Only use clean
runs and sources approved for the current experiment.

```sh
node bin/qualitylab.js ontology-discover --project /absolute/project --run <run-id> --semantic-discovery /absolute/scoped-policy.json --json
```

The scoped path uses two local passes followed by a separate challenger.
The trusted broker validates each reply against the candidate contract and
checks grounding independently. Each application attempt has a private
directory under `.qualitylab/ontology/runs/<id>/discovery-*`. Retain the
returned digest independently. Verify the completion receipt and all five file
digests with `verifyAttempt` before graph consumption. A missing completion
receipt marks an incomplete graph. To replay verified pass receipts after a
safe interruption, add `--resume-checkpoint /absolute/checkpoint-...`. A lost
reservation, changed binding or closed attempt blocks replay. Each new attempt
uses a separate directory.

The project CLI blocks `--semantic-codex` before provider contact. The
synthetic-only subscription authority excludes paid overage and retries.
The current broker has no enforceable guarantee for those conditions.
A blocked layered attempt preserves the original run result.

M3 owns additional test obligations. M4 owns matched-budget comparisons. M5 owns incremental memory. No attempts are reused across runs.

### Automated usage and isolation details


Run `npm run validate:agents`, `npm test` and `npm run test:semantic:eval` after changes. The CLI integration fixture exercises disabled, blocked, success and layered operation. Curated checks cover source tampering, authority, conflict scope, exceptions, observed navigation, schema direction, oversized responses, citations, leakage, snapshot integrity and reconstruction. The synthetic corpus and permission-limited candidate are in semantic-evals/discovery/. An independent evaluator process owns the expected tuples. The default gate tests the optional model response contract with a synthetic replay. It never charges a provider or issues a model request.

## Supported examples and evaluation limits

Use one acceptance criterion per line. These are synthetic examples of the controlled grammar.

- `AC-101: A member may have at most 3 active rentals. Staff are exempt.`
- `AC-102: A visitor must not export records.`
- `AC-103: Ticket may transition from Draft to Submitted.`
- `AC-104: Parcel requires address when delivery is express.`
- `AC-105: Invoice.total must be greater than credit in USD.`
- `AC-106: Rental belongs to Member.`

The scope in the approval file is a domain namespace. A qualifier in a proposal has a different function, for example the actor on a numeric bound. A vocabulary entry cannot confer a privilege. Extractors recognize controlled English. A model can suggest interpretations outside the grammar. These remain in the decision log for automated gap accounting. A live run alone cannot establish permission, truth of requirements, or conformance.


Use `npm run test:semantic:discovery` for the M2 contract tests, sealed replay and curated mutations. The checks run on synthetic inputs. The evaluator compares full non-concept tuples and selected concept checks in a different process after the candidate has exited. The role workers are separate contexts. The public synthetic fixtures support automated reproducibility. Their hashes detect changes relative to the supplied seal, and the corpus is visible to developers. A separately authored, previously unseen corpus is needed for independent model generalization measurements. A local pass provides no measurement of a hosted model's recall or application defect discovery.


## Qualification and pilot status

Run `npm run verify` for regression and infrastructure checks. The separate
release check `npm run test:semantic:m2` evaluates the sealed public synthetic
corpus. The full `npm run test:semantic:eval` includes this release decision.
The 19-packet run scored 113/114 exact competency sets. One unsupported
acceptance violates the zero-tolerance criterion. The private holdout remains
sealed. Keep the original seal and scores and use independently frozen novel
cases for subsequent qualification.

The evaluation harness rehearses three rounds of deterministic, one-pass,
two-pass and reviewed extraction. The matched live schedule would require
18 provider calls with zero retries. Rehearsal consumes zero provider calls.
The evaluation-only pilot preflight requires all release gates plus explicit
project, source policy, tenant, role, revision and offline scope. No application
pilot or change in defect recall has been measured.


## Local verification record

The first three checkpoints passed ordinary regression with 153, 158 and
161 tests respectively. The freeze and critic checkpoint also passed 161
regressions and eight Node semantic integration checks. The expanded verification
plan exposed a missing schema read grant in the public producer. After narrowing
that grant to the two public files, the synthetic broker still lacked permission
to create a canary symlink. The trusted evaluator now stages the disposable
link before launch. The worker still has to prove it cannot read through it.
One replay detected a concurrent source edit and was discarded. The fixed-source rerun completed successfully.

Trial-schedule regression passed 162 tests and the offline pilot boundary
passed 163. The M2 synthetic release evaluation accepted 18 of 19 cases in
full. Its 16 independent adversarial contracts passed and assertions killed
39 of 39 curated mutations. The release decision is blocked. All inputs used
for these framework checks were synthetic. No verified application recall
comparison, paid trial, hosted extraction or blind pilot is included.

### Final engineering check

The local M2.5 verification rerun passed all eight stages with 163 default
regressions, 13 Python compiler tests, eight semantic integration checks,
four evaluator controls, 993 exact assertions across 23 synthetic cases,
16 independent Python and seven independent projection checks, 16 M2
adversarial contracts and 16 macOS worker contract tests. The smoke corpus
replayed identically with 25 matched and zero unexpected supported tuples.
Mutation testing killed all 35 existing projection/compiler mutants, 15 worker
mutants and 39 discovery contract mutants. Check counts use different units
and overlap across commands.

The subsequent full semantic evaluation reached the independent public
scorer and exited 1 on the grounding gate. The private evaluation and matched
live trials remain pending. The attempted schedule in
`semantic-evals/m2/trials.mjs` runs deterministic synthetic rehearsal only.
`semantic-evals/m2/pilot.mjs` checks scope before staging and cannot issue
network requests. The frozen-run command is an offline engineering entry point.
