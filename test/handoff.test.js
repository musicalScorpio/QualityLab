import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { artifactReferences, validateHandoff, writeHandoff } from "../src/handoff.js";

function handoff(overrides = {}) {
  return {
    protocol: "qualitylab-agent-handoff-v1",
    run_id: "RUN-1",
    phase: "PLANNING_TESTS",
    from_role: "strategist",
    to_role: "generator",
    status: "ready",
    artifacts: [{ type: "test-plan", path: "test-plan.json", sha256: "a".repeat(64) }],
    assumptions: [],
    blockers: [],
    gaps: [],
    quality_gates: [{ name: "plan validated", status: "passed", detail: null }],
    ...overrides,
  };
}

test("handoff validator rejects unsafe paths and contradictory gates", () => {
  assert.throws(() => validateHandoff(handoff({ artifacts: [{ type: "x", path: "../secret", sha256: "a".repeat(64) }] })), /run-relative|canonical/);
  assert.throws(() => validateHandoff(handoff({ quality_gates: [{ name: "plan", status: "failed" }] })), /ready.*failed/i);
  assert.throws(() => validateHandoff(handoff({ from_role: "unknown" })), /from_role is invalid/);
});

test("handoff writer hashes upstream artifacts and records immutable evidence", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-handoff-"));
  const runDir = path.join(dir, ".qualitylab", "runs", "RUN-1");
  await mkdir(runDir, { recursive: true });
  await writeFile(path.join(runDir, "test-plan.json"), "{\"suites\":[]}");
  const writes = [];
  const events = [];
  const runContext = {
    runId: "RUN-1",
    runDir,
    nextSequence: () => 1,
    writeJson(relativePath, value, type) {
      writes.push({ relativePath, value, type });
      return "ART-1";
    },
    event(value) { events.push(value); },
  };
  try {
    const artifacts = artifactReferences(runContext, [{ type: "test-plan", path: "test-plan.json" }]);
    const result = writeHandoff(runContext, handoff({ artifacts }));
    assert.equal(result.relativePath, "handoffs/001-strategist-to-generator.json");
    assert.match(artifacts[0].sha256, /^[a-f0-9]{64}$/);
    assert.equal(writes[0].type, "agent-handoff");
    assert.equal(events[0].event, "agent_handoff_recorded");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
