# QualityLab engineering tools

This directory contains executable maintenance and CI tools for engineers working on QualityLab. These scripts are not part of a target application's generated tests.

- `validate-agent-definitions.mjs` validates the complete agent system: master definition, shared contract, role contracts, tool authorization, handoff schema, implementation paths, and suite-policy parity.
- `src/tools/` contains small reusable runtime utilities imported by production modules. It is not a script dumping ground.
- `bin/` contains supported product CLI entry points.
- `test/` contains automated verification and fixtures.

Run all agent-definition checks with `npm run validate:agents`.

- `verify.mjs` — single fail-closed developer kickoff: automatic environment
  setup and all mandatory regression, semantic, independent evaluation and
  mutation gates; creates a per-run report. Run `npm run verify`.
- `verify-browser.mjs` — probe the existing Playwright Chromium installation,
  provision the pinned browser if missing and verify launch.

See [verification gates](../docs/VERIFICATION_GATES.md).
