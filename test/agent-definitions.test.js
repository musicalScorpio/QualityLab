import assert from "node:assert/strict";
import test from "node:test";
import { validateAgentAssets } from "../tools/validate-agent-definitions.mjs";
import { AGENT_DEFINITION_HASH, AGENT_RESOURCE_FILES, QUALITYLAB_AGENT } from "../src/reasoning.js";

test("complete agent system is structurally valid and implementation-backed", () => {
  const result = validateAgentAssets();
  assert.deepEqual({
    status: result.status,
    definitionVersion: result.definitionVersion,
    specialistRoles: result.specialistRoles,
    definitionFiles: result.definitionFiles,
    tools: result.tools,
    suites: result.suites,
  }, {
    status: "passed",
    definitionVersion: 8,
    specialistRoles: 9,
    definitionFiles: 10,
    tools: 25,
    suites: 31,
  });
  assert.equal(result.definitionHash, AGENT_DEFINITION_HASH);
  assert.ok(AGENT_RESOURCE_FILES.includes("orchestrator.agent.md"));
  assert.ok(AGENT_RESOURCE_FILES.includes("shared/agent-contract.md"));
  assert.ok(AGENT_RESOURCE_FILES.includes("tool-registry.json"));
  assert.ok(AGENT_RESOURCE_FILES.includes("schemas/handoff.schema.json"));
  assert.equal(QUALITYLAB_AGENT.roles.find((role) => role.id === "intake")?.runtime, "src/agents/intake-agent.js");
});
