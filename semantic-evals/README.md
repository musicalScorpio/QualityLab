# M1.1 — Independent semantic evaluation

This is a source-checkout-only developer quality gate for M0/M1, not a new
application testing suite or an LLM-dependent part of the QualityLab runtime.
No manual test execution, live target, model subscription, or defect registry
is required. The production semantic compiler still receives only an
allowlisted synthetic evidence document.

## Run it

Install the usual Node dependencies and optional M1 Python environment:

```bash
npm ci
python3 -m venv .venv-semantic
.venv-semantic/bin/python -m pip install -r semantic-engine/requirements.txt
npm run test:semantic:eval
```

Individual automated gates:

| Command | Gate |
| --- | --- |
| `npm test` | Existing regression suite (no Python dependency) |
| `npm run test:semantic` | M1 compiler and Node integration tests |
| `npm run test:semantic:golden` | Oracle self-tests, exact golden graph, negative cases, query and competency checks |
| `npm run test:semantic:independent` | Independent adversarial/metamorphic compiler and projection tests |
| `npm run test:semantic:mutation` | Baseline and disposable compiler/projector mutations |
| `npm run test:semantic:eval` | All optional M1/M1.1 gates above (except default regression; run it separately) |

The Python matrix tests 27 carefully selected compiler mutations; the JavaScript
runner tests eight evidence-projection mutations using independent projection
assertions. The mutation matrix is intentionally slower than the normal test suite; use
`semantic-evals/mutations.py --workers 2 --timeout 180 --report ...`
with the selected interpreter to tune concurrency on a laptop. Reports live in
`semantic-evals/reports/` (git-ignored). A failed gate returns nonzero.

## Evaluation architecture

```mermaid
flowchart LR
    Contract[Public ontology contract] --> Candidate[Compiler implementation]
    Contract --> GoldenAgent[Independent golden author]
    Contract --> TestAgent[Independent adversarial reviewer]
    GoldenAgent --> Corpus[Versioned synthetic input and locked expectations]
    TestAgent --> Tests[Automated negative and metamorphic tests]
    Corpus --> Input[Input only]
    Input --> Worker[Staged production compiler subprocess]
    Candidate --> Worker
    Worker --> Output[Frozen RDF and query outputs]
    Corpus --> Oracle[Independent evaluator]
    Output --> Oracle
    Candidate --> Mutator[Disposable mutation copies]
    Mutator --> Tests
    Mutator --> Oracle
    Oracle --> Report[Machine-readable verdict]
    Tests --> Report
```

- Goldens compare exact asserted triple sets, including absence of unsupported
  facts, and exact multiset query answers. Graph precision and recall measure
  RDF representation, **not** target defect precision or recall.
- Each expected output is independently authored from the versioned public
  contract before the compiler executes. Never regenerate it from the
  candidate's output or change the expectation to rescue a failing compiler.
- Negative cases distinguish a sanitized typed rejection from a successful
  partial graph or an unrelated execution error.
- Metamorphic tests verify invariants such as input key order, permutation of
  records and links, project scope and stable provenance.
- Mutations are fixed, auditable contract violations against a fresh copy of
  the implementation. Require every curated mutant to be detected; timeouts,
  syntax errors and skipped mutants cannot count as kills.

See [initial and final verification evidence](../docs/M1_1_VERIFICATION.md),
[fixture governance](README-fixtures.md), [mutation methodology](README-mutations.md)
and [independent agent roles](agents/README.md).

## Limits and blind boundary

The M1.1 agents and evaluator were assigned **invented synthetic** examples only.
They do not use Toolshop, AcademyBugs, historical runs, published target defect
inventories, answer keys or patterns derived from those answers. All goldens
evaluate semantic infrastructure, not application behavior or new LLM-discovered
business rules. No target bug recall is measured.

The golden runner stages only compiler code and ontology assets into a separate
temporary directory, sends only the fixture input via stdin, hashes outputs
before reading expected answers, and compares results in its own process. It
uses a scrubbed environment. The mutation runner restricts its copied trees and
checks that the original compiler digest is unchanged. The JS runner stages
only the projector, two dependency modules and the independent projection test,
checks syntax, requires a real assertion failure for a kill, and checks its
original source digest.

These are practical data/process boundaries for **trusted local code**, not an
OS sandbox. M2 must provide a separately permissioned execution workspace
with no access to goldens, reports, holdouts, other agent files, or any real
answer key. Never load these developer fixtures into application discovery.
Published npm runtime packaging excludes the golden corpus and independent
test sources; use the repository checkout for these developer commands.
