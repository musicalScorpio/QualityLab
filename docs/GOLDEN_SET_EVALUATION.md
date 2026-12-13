# Golden-set evaluation without test leakage

QualityLab treats existing-bug lists as post-run evaluation data, never as test-generation context.

```mermaid
flowchart LR
  A[Application + acceptance criteria] --> M[Application model]
  M --> G[Deterministic and LLM test generation]
  G --> R[Immutable QualityLab run evidence]
  K[Evaluation-only existing-bugs registry] --> E[Post-run evaluator/reviewer]
  R --> E
  E --> C[Side-by-side coverage and detection report]
  K -. forbidden .-> M
  K -. forbidden .-> G
```

## Storage contract

- Registry links belong in `.qualitylab/registries/`.
- Golden-set normalization and comparison output belong in `.qualitylab/evaluations/`.
- Human-facing copies may be exposed through symlinks under `QualityLab-Artifacts/`.
- These locations are excluded from application modeling and are explicitly forbidden in the LLM generator prompt.

## Evaluation protocol

1. Complete the test run and freeze its run ID before reading the golden set.
2. Record the golden-set URL, retrieval date, item count, and matching policy.
3. Compare only against immutable run checks, evidence, screenshots, and findings.
4. Use strict labels: `exact`, `adjacent-oracle-gap`, `blocked`, `exercised-not-observed`, or `not-covered`.
5. Do not award an exact match merely because both findings mention the same page or feature.
6. Keep newly discovered issues separate from golden-set recall.
7. Improve only reusable capabilities—state-transition oracles, arithmetic invariants, geometry checks, content consistency, async completion, authentication fixtures, and safety-controlled side effects. Never copy a golden reproduction path, selector, defect string, or target-specific expected failure into tests.

## Required end-of-run artifacts

Every QualityLab run writes:

- `run-summary.md`
- `issues-human-readable.md`
- `passing-checks.log`
- `failing-checks.log`
- JSON, HTML, JUnit, and SARIF reports

Golden-set comparison is intentionally separate and occurs automatically after execution when a structured `.json` or `.jsonl` registry is present under `.qualitylab/registries/`.

## Executable registry format

```json
{
  "version": 1,
  "id": "application-golden",
  "name": "Application holdout defects",
  "cases": [{
    "id": "BUG-001",
    "title": "Approval state is not persisted",
    "severity": "high",
    "match": {
      "suites": ["e2e"],
      "routes": ["/reviews"],
      "all": ["approval state"],
      "any": ["pending", "not persisted"]
    }
  }]
}
```

The evaluator performs deterministic, case-insensitive matching against frozen failed, skipped, and passed checks. It never calls a generation provider. Every output records the dataset SHA-256 and the frozen execution-evidence SHA-256.

## Physical isolation

Before invoking Codex or a command harness, QualityLab copies the permissible project material into a temporary workspace. The complete `.qualitylab` tree, `QualityLab-Artifacts`, `.env*`, private keys, and symlinks are excluded, and absolute project-root strings are removed from the application model passed in the prompt. The temporary workspace is deleted after each generation iteration. Only after all generation and execution has ended does the orchestrator load `.qualitylab/registries/`.
