import assert from "node:assert/strict";
import test from "node:test";
import { buildCoverageSummary, evaluateCoverageGates } from "../src/coverage.js";

test("coverage counts only executed generated requirements and exposes uncovered surfaces", () => {
  const result = {
    execution: { browser: "chromium", authentication: { configured: true, browserAuthenticated: true, tokenEstablished: false } },
    suites: [
      { name: "generated", checks: [{ name: "one", testId: "QLG-1", status: "passed", executionMetrics: { assertionsPlanned: 2, assertionsExecuted: 2 } }] },
      { name: "compatibility", checks: [{ name: "compatibility chromium / desktop", status: "passed" }] },
    ],
  };
  const manifest = { web: { screens: [{ path: "/" }, { path: "/account" }], runtimeGraph: { pages: [{ path: "/" }], actions: [{}], coverage: { links: 2, buttons: 1 } } }, api: { operations: [] } };
  const model = { requirements: { acceptanceCriteria: [{ id: "AC-1" }, { id: "AC-2" }] } };
  const coverage = buildCoverageSummary({ result, manifest, model, config: { web: {}, compatibility: { browsers: ["chromium", "firefox"] }, authorization: { identities: [] }, auth: {} }, generatedTests: [{ id: "QLG-1", requirement_ids: ["AC-1"] }] });
  assert.equal(coverage.pages.ratio, 0.5);
  assert.equal(coverage.requirements.ratio, 0.5);
  assert.equal(coverage.assertions.ratio, 1);
  assert.equal(coverage.browsers.ratio, 0.5);
  const gate = evaluateCoverageGates(coverage, { enforce: true, minimumPageRatio: 0.8, minimumRequirementRatio: 0.8 });
  assert.equal(gate.status, "failed");
  assert.equal(gate.enforced, true);
});
