# Curated semantic mutation testing (M1.1)

The mutation runner deliberately modifies the M1 compiler in **disposable** local copies and measures whether the automated test layers detect the changes. It never edits the real compiler, executes a real application target, or consults a known-bug registry. Its curated mutations represent contract violations, not hints from any benchmark's known bugs.

Run using the existing optional semantic environment:

```bash
.venv-semantic/bin/python semantic-evals/mutations.py \
  --workers 4 --timeout 180 --report semantic-evals/reports/mutations.json
```

The runner always emits JSON to stdout and optionally to a separate report file. Progress for the baseline and individual completed mutations goes to stderr. It exits 0 only if the unmodified baseline passes and **all** curated mutants are killed, 1 for surviving mutants, or 2 for a failed baseline/infrastructure problem (including an invalid mutation or timeout). The score includes all configured mutants in the denominator; invalid or timed-out mutations therefore cannot inflate it.

Each mutant is a single auditable source change, covering validation, record identity, status, provenance, relationship identity/typing and role scoping, relationship direction, SHACL, inference, or query output. Source snippets must match exactly once and pass Python AST parsing. If the code changes, update the stale mutation explicitly; do not let it silently turn into an unmodified test.

The runner freezes a content-hashed allowlisted snapshot of `semantic-engine/`, `ontology/` and `semantic-evals/` (excluding reports, caches, local environment files; symlinks are rejected), then each trial gets its own temporary copy of the frozen snapshot. It applies one mutation and runs three automated test stages:

1. existing M1 compiler tests;
2. independent adversarial/metamorphic tests;
3. independent golden evaluation.

It stops after the first failing stage and records test output and runtime for each stage exercised. Explicit test failures are kills; collection errors, missing reports, invalid source changes and process timeouts are not. An unmodified baseline must pass all three stages before any mutation is run. Each worker uses the current local Python interpreter with a scrubbed environment and a temporary working directory; the original source digest is checked before and after. This is test-copy isolation, **not** a security sandbox for future untrusted LLM agents.

A 100% score means every mutant in this deliberately scoped catalog was detected; it does not establish exhaustive mutation coverage, domain truth, unseen-defect detection, or production safety. Expand the catalog with independently motivated operators as the architecture changes; do not derive operators from the hidden defect inventory.
