# M1.1 implementation verification — 2026-12-26

Scope: independent synthetic evaluations of the QualityLab M0/M1 semantic
infrastructure. No real target, public target bug list, hidden defect registry,
historical target findings or manually executed tests were used. M2 automatic
domain knowledge discovery is not implemented or evaluated here.

## Evaluation results

| Gate | Observed result |
| --- | --- |
| Default regression (normal code, Python deliberately unavailable) | 144/144 passed, 0 failed/cancelled/skipped |
| Existing agent definitions | 8 roles, 31 suites validated |
| Original M1 compiler unit methods | 5/5 passed |
| Original M1 cross-language Node suite | 6/6 passed (five overlap the default suite) |
| Golden evaluator's own unit methods | 4/4 passed |
| Independently authored positive/negative golden cases | 23/23 passed (4 positive, 19 negative) |
| Golden checks | 993/993 passed; individual checks include exact graph and required-triple assertions |
| Competency questions | 48/48 passed |
| Fixed production-query result sets | 12/12 matched |
| Asserted RDF collection | 556/556 expected triples matched, zero unexpected triples |
| Independent compiler adversarial/metamorphic test methods | 16/16 passed, including seeded and negative subcases |
| Independent JavaScript projection test methods | 7/7 passed |
| Curated compiler mutation matrix | 27/27 killed, zero survived/invalid/timed out |
| Curated JavaScript projection mutation matrix | 8/8 killed, zero survived/invalid/timed out |

The compiler matrix took 133.589s in its final run (4 workers, shared execution
environment); its original source SHA-256 was unchanged:
`19504df8f7b9f254731566a00c32e5e456b8327b7668b4351c7c2b849302baaf`.
Seven mutants were first killed by the original compiler tests and 20 by the
independent tests. Mutants stop at the first failing stage; the golden suite
passed fully on the clean baseline. This is a **combined curated mutation
score**, not a golden-only or exhaustive mutation score.

## Independent findings and corrective action

A separate golden author generated expected graphs from the public contract
without seeing the compiler's outputs. The independent test reviewer had
implementation access but did not use the target defect inventories or golden
answer keys. The mutation reviewer built a reproducible, auditable catalog.
All actual test execution was automatic.

Before fixes, 22/23 golden cases passed (990/993 checks). The out-of-category
manifest pointer negative case incorrectly produced a validated graph. The
independent Python suite also had three failing groups (28 negative subcases);
the independent JS suite failed 2/7 methods.

Corrections made in the semantic layer only:

- Validate exact provenance pointer categories at the compiler boundary.
  ApiProperty directions must match their originating schema pointer;
  direct property/identity relationship pointers must match their record.
- Reject dot-segment interface routes in the compiler, consistent with the
  original projector.
- Do not coerce an array or other non-string HTTP method into a valid verb.
- Do not interpret an array-valued schema property map as named API properties.

All initial independent negative expectations and goldens were retained.
The first compiler mutation matrix detected 26/27 (96.30%); removing the
property-direction validation survived because another validation could mask
the contradiction. The independent reviewer added one distinct automated
negative test that changes **both** the record and relationship pointer to a
request-schema location while leaving the declared direction as response.
The clean compiler rejects the contradiction; removing that validation now
fails. The full 27-mutant catalog was rerun, not reduced or waived.

## Reproduce

From this source checkout, with the optional semantic dependencies installed:

```bash
npm test
npm run test:semantic:eval
npm run validate:agents
```

Machine-readable results are emitted to `semantic-evals/reports/` (git-ignored).
Run any component individually through the commands in
[the eval guide](../semantic-evals/README.md). Golden exact triple scores
measure representation against synthetic oracles; they do not establish the
truth of LLM-discovered business concepts or bug discovery effectiveness.

The initial and final verification reports are intentionally preserved
separately. Default regression and opt-in integration were run using the
available compatible Chromium executable because the normal Playwright browser
download was blocked. A concurrent semantic integration run hit its 30-second
test timeout; the final standalone rerun passed all six. This limitation must
be disclosed, and users should repeat the full suite with the standard
Playwright browser installation.
