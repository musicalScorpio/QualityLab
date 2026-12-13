import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { evaluateGoldenSets, loadEvaluationDatasets } from "../src/evaluation.js";

function runContext(projectDir, runId = "RUN-TEST") {
  const runDir = path.join(projectDir, ".qualitylab", "runs", runId);
  return {
    runId,
    runDir,
    events: [],
    writeJson(relative, value) {
      const file = path.join(runDir, relative);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    },
    writeText(relative, value) {
      const file = path.join(runDir, relative);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, value);
    },
    event(value) { this.events.push(value); },
  };
}

test("holdout evaluation runs after execution and classifies golden cases deterministically", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-evaluation-"));
  const registry = path.join(dir, ".qualitylab", "registries");
  await mkdirSync(registry, { recursive: true });
  await writeFile(path.join(registry, "workflow.json"), JSON.stringify({
    version: 1,
    id: "workflow-golden",
    name: "Workflow golden defects",
    cases: [
      { id: "BUG-001", title: "Approval state is incorrect", match: { suites: ["e2e"], routes: ["/reviews"], all: ["approval state"], any: ["incorrect", "pending"] } },
      { id: "BUG-002", title: "Publish action is blocked", match: { suites: ["e2e"], routes: ["/publish"] } },
      { id: "BUG-003", title: "Dashboard list issue", match: { suites: ["e2e"], routes: ["/dashboard"] } },
      { id: "BUG-004", title: "Settings problem", match: { suites: ["e2e"], routes: ["/settings"] } },
    ],
  }));
  const context = runContext(dir);
  const result = {
    suites: [
      { name: "e2e", checks: [
        { status: "failed", name: "Review approval state", detail: "Approval state is incorrect and remains pending", route: "/reviews" },
        { status: "skipped", name: "Publish action", detail: "Authentication unavailable", route: "/publish" },
        { status: "passed", name: "Dashboard list", detail: "Rendered", route: "/dashboard" },
      ] },
    ],
  };
  try {
    const evaluation = await evaluateGoldenSets({ projectDir: dir, config: { evaluation: {} }, result, runContext: context });
    assert.equal(evaluation.enabled, true);
    assert.equal(evaluation.summary.exact, 1);
    assert.equal(evaluation.summary.total, 4);
    assert.deepEqual(evaluation.datasets[0].cases.map((item) => item.classification), ["exact", "blocked", "exercised-not-observed", "not-covered"]);
    assert.ok(context.events.some((item) => item.event === "holdout_evaluation_finished"));
    const reusable = JSON.parse(await readFile(path.join(dir, ".qualitylab", "evaluations", "RUN-TEST", "evaluation-summary.json"), "utf8"));
    assert.equal(reusable.executionEvidenceHash, evaluation.executionEvidenceHash);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("evaluation datasets are restricted to the generation-excluded registry", async () => {
  await assert.rejects(
    loadEvaluationDatasets("/tmp/example", { evaluation: { directory: "docs/golden" } }),
    /must remain inside \.qualitylab\/registries/,
  );
});
