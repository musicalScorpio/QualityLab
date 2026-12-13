import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { QualityStore } from "../src/store.js";

test("QualityStore persists a complete run record", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-store-"));
  const store = new QualityStore(path.join(dir, "qualitylab.db"));
  try {
    const projectId = store.ensureProject({ name: "demo", root: dir });
    const targetId = store.ensureTarget(projectId, "http://127.0.0.1:9999");
    const runId = store.createRun({ projectId, targetId, profile: "deep", sourceRoot: dir, seed: 42, version: "test", config: { profile: "deep" } });
    const phaseId = store.beginPhase(runId, "DISCOVERING_RUNTIME");
    store.appendEvent(runId, { phase: "DISCOVERING_RUNTIME", event: "route_found", message: "/" });
    store.finishPhase(phaseId, "passed", { routes: 1 });
    store.saveApplicationModel(runId, { surfaces: ["web_ui"] });
    store.saveTestPlan(runId, { suites: ["ui"] });
    const testId = store.saveTestResult(runId, "ui", { name: "screen /", status: "failed", detail: "boom" }, 12);
    const findingId = store.upsertFinding(runId, { fingerprint: "abc", severity: "high", confidence: "high", status: "confirmed", suite: "ui", testId, title: "screen /", points: 600 });
    store.updateRun(runId, { status: "failed", summary: { failed: 1 }, finished: true });

    assert.equal(store.getRun(runId).status, "failed");
    assert.equal(store.getPhases(runId)[0].status, "passed");
    assert.equal(store.getEvents(runId).length, 1);
    assert.deepEqual(store.getApplicationModel(runId).surfaces, ["web_ui"]);
    assert.deepEqual(store.getTestPlan(runId).suites, ["ui"]);
    assert.equal(store.getTests(runId)[0].test_id, testId);
    assert.equal(store.getFindings(runId)[0].finding_id, findingId);
    assert.equal(store.listRuns()[0].run_id, runId);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("test identifiers are scoped to a run", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-test-scope-"));
  const store = new QualityStore(path.join(dir, "qualitylab.db"));
  try {
    const projectId = store.ensureProject({ name: "demo", root: dir });
    const first = store.createRun({ projectId, profile: "standard", sourceRoot: dir, seed: 1, version: "test", config: {} });
    const second = store.createRun({ projectId, profile: "standard", sourceRoot: dir, seed: 2, version: "test", config: {} });
    store.saveTestResult(first, "generated", { testId: "QLG-SAME", name: "first", status: "passed" });
    store.saveTestResult(second, "generated", { testId: "QLG-SAME", name: "second", status: "failed" });
    assert.equal(store.getTest(first, "QLG-SAME").title, "first");
    assert.equal(store.getTest(second, "QLG-SAME").title, "second");
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});
