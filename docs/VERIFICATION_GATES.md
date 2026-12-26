# QualityLab engineering verification gates

This is the automated quality gate for **QualityLab itself**, before M2 and all
future implementation. Application testing suites in `src/suites/` are not
replaced. All current verification uses existing local/synthetic test fixtures,
not AcademyBugs or Toolshop runs, credentials, real defect lists or protected
holdout evidence. No paid model call is required.

## Single kickoff

Prerequisites: a source checkout, Node.js 22.13+ (including npm), Python 3.10+
with its standard `venv` module, and package/browser download access on initial
setup. On a supported Mac, no other manual test installation or action is
required. Run from the repository root:

```bash
npm run verify
```

The script runs `npm ci`, creates `.venv-semantic` if absent, installs the pinned
semantic dependencies, checks installed versions and dependency consistency,
launches Chromium, and installs the pinned Playwright browser when necessary.
Linux CI enables installation of missing OS browser dependencies. No setup
script writes into another application project. An explicit
`QUALITYLAB_SEMANTIC_PYTHON` interpreter override is checked for exact pins but
not modified; normally leave it unset. `QUALITYLAB_BOOTSTRAP_PYTHON` can select
the Python executable used to create the isolated venv. Browser or dependency
download errors are failures, not reasons to skip browser tests or use an
unapproved substitute. The workflow does not auto-install Node or Python on
local machines. Do not run multiple setup commands concurrently in the same
checkout, because `npm ci` rebuilds `node_modules`.

## Gate order

| Stage | Existing implementation exercised | Enforcement |
| --- | --- | --- |
| Setup | npm lockfile, isolated Python, pinned dependencies, Playwright Chromium | All commands and smoke launch must succeed |
| 1 — agents | `tools/validate-agent-definitions.mjs` | Validate role, tool, schema and registered-suite parity |
| 2 — regression | `node --test --test-concurrency=1` | All discovered Node tests pass; nonempty TAP summary; zero skipped, cancelled, todo or failed tests. Python deliberately unavailable. |
| 3 — semantic | Python compiler unit tests plus opt-in `test/semantic.test.js` | Python and Node tests pass, no skips; valid provenance and immutable snapshot behavior |
| 4 — golden | `semantic-evals/test_harness.py` and `run_golden.py` | Oracle self-tests, exact positive/negative graphs, fixed and independent competency queries |
| 5 — independent | `semantic-evals/independent/` | Separate Python adversarial/metamorphic and JS projection suites; nonempty suites without skips |
| 6 — mutation | Curated JS projection and Python compiler matrices | Clean baseline; every configured mutant killed; surviving, invalid, or timed-out mutants fail |
| 7 — Discovery infrastructure | Scoped CLI integration in the semantic stage, independent discovery contract tests, evaluator controls, 39 validator mutations and on macOS the isolated replay and worker mutations | Engineering verification. Run the separate synthetic quality check below for release. |

The gates run in serial to avoid inter-stage contention for browser or fixture
resources. Mutation engines retain their own defined bounded parallelism and
per-mutant timeouts. Tests are not weakened, skipped or reclassified to satisfy
the new runner. Unit tests for the runner itself verify fail-closed behavior,
all-stage order, explicit nonempty test summaries, failure recovery, independent
report directories and credential environment filtering. The developer test
children receive a limited environment without inherited model, GitHub or app
credentials. This is environmental hygiene, not an OS sandbox; M2 still must
implement and actually evaluate its discovery permission boundary.

## Reports and recovery

Each kickoff creates a fresh directory under `verification-reports/`, ignored
by Git, containing `summary.json`, `setup-*`, `agents-*`, `regression-*`,
`semantic-*`, `golden-*`, `independent-*`, `mutation-*` logs and the fresh
`golden.json`, `projection-mutations.json`, `mutations.json` when reached. The
summary records source revision and whether the checkout was dirty, Node version,
platform, per-command exit status, timing, and test counts for TAP/unittest
summaries. Setup issues, timeouts, missing results and test failures block later
stages and return nonzero. An interrupted kickoff retains `running` status,
not a passed verdict. On a failure, preserve the old report, correct the cause,
and rerun the same single command; it creates new evidence rather than replacing
prior results. Do not treat a partial run as a pass.

The direct per-suite commands remain available for development diagnosis, but
only the full kickoff produces a pre-M2 pass. Ordinary `npm test` and `qualitylab
run` need no semantic Python or extra verification behavior.

## GitHub automation

The workflow in `.github/workflows/verify.yml` runs the same `npm run verify`
command on pushes to `main`, pull requests and explicit workflow dispatch.
It provisions Node and Python, relies on the kickoff for dependency/browser
setup, and uploads the synthetic per-run reports even on a failed check.
It requires no application or model credentials; workflow permissions are
read-only. GitHub Actions supplies a separate CI signal; the local kickoff
remains the primary workflow on the owner's Mac. The workflow does not configure
branch protection or GitHub repository rules. No production app is deployed.

## Verification record

Initial full kickoff completed on 2026-12-26 with exit code 0. This is the
actual result from the single local kickoff, not a collection of selected reruns.
Run ID: `2026-12-26T21-08-21-617Z-19511f16` (private developer report directory).
The run was performed against the implementation candidate on a dirty feature
branch based on `b1e9d53`; only documentation/status updates followed that run.
Node v24.24.0, Python 3.12.16, Linux x64. Total 254.183 seconds.

| Stage | Actual result | Duration (s) |
| --- | --- | ---: |
| Setup | Passed: npm ci, pinned Python dependencies, pip check, browser launch | 15.19 |
| Agent validation | Passed: 8 specialist roles, 31 suites | 2.13 |
| Default regression | 149/149 passed, 0 skipped/cancelled/todo/failures; includes five new runner tests | 122.95 |
| Semantic | 5/5 Python methods; 6/6 Node integration tests | 17.83 |
| Goldens | 4/4 evaluator self-tests, 23/23 cases, 993/993 checks, 48/48 competency questions, 556/556 expected asserted triples and no extras | 16.77 |
| Independent | 16/16 Python methods; 7/7 JS tests | 6.53 |
| Mutation | 8/8 projector + 27/27 compiler mutants killed; 0 invalid/survived/timeouts; original source hashes unchanged | 72.75 |

The existing compatible Chromium 158.0.8127.0 was made available through
`PLAYWRIGHT_BROWSERS_PATH` in this restricted development workspace, because
standard Playwright downloads previously failed here. The browser probe actually
launched it and browser tests ran. The pre-existing Python venv was reused,
with automatic pip installation/checks and version verification; cold first-run
browser/venv provisioning on a clean Mac has not been exercised here. The GitHub
workflow YAML was parsed and its shared entry point checked; this local run does
not establish that hosted CI has completed. The kickoff itself never silently
substitutes a browser or skips any mandatory gate. The workflow is not a branch
protection rule. None of these results were obtained using target app defects,
secret answer keys or paid-model calls.

Follow-up: the first GitHub-hosted workflow for published commit `102be4b`
completed with conclusion `success` (verified through the GitHub API). See
[workflow run 52009565941](https://github.com/musicalScorpio/QualityLab/actions/runs/52009565941).
This separately confirms the hosted workflow, not a clean Mac setup or M2.

See [independent M1.1 verification](M1_1_VERIFICATION.md)
for earlier compiler and mutation results. Do not confuse the engineering gate
with a successful M2 or a claim of real target defect-detection uplift.

## M2 discovery release decision

\`npm run verify\` checks the application regression and engineering gates.
The macOS integration fixture uses a synthetic loopback service and an
OS-constrained worker. The frozen producer can read its two public JSON
schemas. Its parent stages the symlink probe inside a disposable directory.
Other platforms run the portable checks. They cannot attest macOS containment.

Run \`npm run test:semantic:eval\` for the full semantic suite including
extraction quality, or \`npm run test:semantic:m2\` for the independent
synthetic contracts, mutations, scoring controls and public qualification.
A nonzero score exit blocks qualification. Preserve the original fixture
digests and evaluator order. The independently permissioned private holdout,
model trials and blind pilots each require their own verified results.

See [the frozen evaluation contract](M2_PROTOCOL_V1.md) and
[implementation status](M2_DISCOVERY.md) for the decision and limitations.
