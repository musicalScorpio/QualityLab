import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startApiServer } from "../src/api-server.js";
import { QualityStore, defaultDatabasePath } from "../src/store.js";

test("REST API exposes persisted run data", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-api-"));
  const store = new QualityStore(defaultDatabasePath(dir));
  const projectId = store.ensureProject({ name: "demo", root: dir });
  const runId = store.createRun({ projectId, profile: "standard", sourceRoot: dir, seed: 7, version: "test", config: {} });
  store.saveTestPlan(runId, { version: 1, suites: ["ui"], cases: [], reasoning: { agent: { id: "qualitylab-orchestrator", version: 1, definitionHash: "abc" }, signals: { surfaces: ["web_ui"] }, decisions: [{ suite: "ui", disposition: "selected" }], gaps: [] } });
  store.appendEvent(runId, { event: "run_created", message: "created" });
  store.close();
  const service = await startApiServer({ projectDir: dir, port: 0 });
  try {
    const health = await fetch(`${service.address}/health`).then((response) => response.json());
    assert.equal(health.status, "ok");
    const page = await fetch(`${service.address}/api/v1/runs`).then((response) => response.json());
    assert.equal(page.items[0].run_id, runId);
    const run = await fetch(`${service.address}/api/v1/runs/${runId}`).then((response) => response.json());
    assert.equal(run.seed, 7);
    const events = await fetch(`${service.address}/api/v1/runs/${runId}/events`).then((response) => response.json());
    assert.equal(events.items[0].event, "run_created");
    const reasoning = await fetch(`${service.address}/api/v1/runs/${runId}/reasoning`).then((response) => response.json());
    assert.equal(reasoning.agent.id, "qualitylab-orchestrator");
    assert.equal(reasoning.decisions[0].disposition, "selected");

    const started = await fetch(`${service.address}/api/v1/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        api_url: service.address,
        suites: ["api"],
        generation_provider: "none",
        intake_answers: {
          environment: "local test server owned by the QualityLab test",
          sourceAccess: "black-box",
          authorizationScope: "loopback host, safe read-only requests",
        },
      }),
    });
    assert.equal(started.status, 202);
    const accepted = await started.json();
    assert.match(accepted.run_id, /^[0-9A-HJKMNP-TV-Z]{26}$/);
    let terminal = null;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      terminal = await fetch(`${service.address}/api/v1/runs/${accepted.run_id}`).then((response) => response.json());
      if (!["created", "running"].includes(terminal.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(["passed", "failed", "skipped"].includes(terminal.status));
    const intake = await fetch(`${service.address}/api/v1/runs/${accepted.run_id}/intake`).then((response) => response.json());
    assert.equal(intake.intake.sourceMode, "black-box");
    assert.equal(intake.preliminary_recommendation.recommendationType, "preliminary");
  } finally {
    await service.close();
    await rm(dir, { recursive: true, force: true });
  }
});
