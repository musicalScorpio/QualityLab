import assert from "node:assert/strict";
import test from "node:test";
import { buildTestPlan } from "../src/plan.js";
import { AGENT_DEFINITION_HASH, AGENT_RESOURCE_FILES, QUALITYLAB_AGENT, reasonAboutTesting, validateAgentDefinition } from "../src/reasoning.js";
import { SUITES } from "../src/suites/index.js";

function model(overrides = {}) {
  return {
    surfaces: [],
    sourceInventory: { sourceFiles: 0, migrationFiles: [] },
    requirements: { userStories: [], acceptanceCriteria: [] },
    roles: [],
    ai: { detected: false, markers: [] },
    web: { screens: [] },
    api: { operations: [] },
    risks: [],
    ...overrides,
  };
}

test("reasoning selects web suites and excludes REST and source-only suites", () => {
  const plan = buildTestPlan(model({
    surfaces: ["web_ui"],
    web: { screens: [{ path: "/" }, { path: "/review" }] },
  }), { profile: "standard", config: { generation: { provider: "codex" } } });

  assert.ok(plan.suites.includes("ui"));
  assert.ok(plan.suites.includes("e2e"));
  assert.ok(plan.suites.includes("accessibility"));
  assert.ok(plan.suites.includes("security"));
  assert.ok(!plan.suites.includes("api"));
  assert.ok(!plan.suites.includes("api-boundary"));
  assert.ok(plan.notApplicableSuites.includes("contract"));
  assert.ok(plan.reasoning.gaps.some((gap) => gap.id === "GAP-SOURCE"));
});

test("reasoning selects source, REST, role and AI suites when evidence supports them", () => {
  const plan = buildTestPlan(model({
    surfaces: ["rest_api"],
    sourceInventory: { sourceFiles: 42, migrationFiles: ["db/001.sql"] },
    roles: ["admin", "member"],
    ai: { detected: true, markers: ["chat completion"] },
    api: { operations: [{ method: "GET", path: "/v1/items" }] },
  }), { profile: "deep", config: { generation: { provider: "codex" } } });

  for (const suite of ["static", "unit", "integration", "api", "api-boundary", "contract", "mutation", "data", "evals"]) {
    assert.ok(plan.suites.includes(suite), `${suite} should be selected`);
  }
  for (const suite of ["ui", "e2e", "accessibility", "visual"]) {
    assert.ok(!plan.suites.includes(suite), `${suite} should not be selected`);
  }
});

test("explicit unavailable suites remain selected but produce a prerequisite gap", () => {
  const reasoning = reasonAboutTesting(model({ surfaces: ["web_ui"] }), {
    suites: ["mutation"],
    config: { generation: { provider: "codex" } },
  });

  assert.deepEqual(reasoning.selectedSuites, ["mutation"]);
  assert.equal(reasoning.decisions[0].disposition, "selected-explicit");
  assert.match(reasoning.decisions[0].unmet.join(" "), /source code/);
  assert.ok(reasoning.gaps.some((gap) => gap.id === "GAP-FORCED-MUTATION"));
});

test("agent definition is versioned and content-addressed", () => {
  assert.equal(QUALITYLAB_AGENT.id, "qualitylab-orchestrator");
  assert.equal(QUALITYLAB_AGENT.version, 7);
  assert.match(AGENT_DEFINITION_HASH, /^[a-f0-9]{64}$/);
  assert.ok(AGENT_RESOURCE_FILES.includes("orchestrator.agent.md"));
  assert.equal(new Set(AGENT_RESOURCE_FILES).size, AGENT_RESOURCE_FILES.length);
});

test("agent definition validation rejects an undeclared profile suite", () => {
  const invalid = structuredClone(QUALITYLAB_AGENT);
  invalid.profiles.standard.push("imaginary-suite");
  assert.throws(() => validateAgentDefinition(invalid), /without policy: imaginary-suite/);
});

test("every executable suite has exactly one agent applicability policy", () => {
  const executable = SUITES.map((suite) => suite.name).sort();
  const policies = Object.keys(QUALITYLAB_AGENT.suitePolicies).sort();
  assert.deepEqual(policies, executable);
});
