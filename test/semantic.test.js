import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { QualityStore, defaultDatabasePath } from "../src/store.js";
import { RunContext } from "../src/run-context.js";
import { projectDiscovery } from "../src/semantic/project.js";
import { snapshotBaseline } from "../src/semantic/baseline.js";
import { buildSemanticSnapshot } from "../src/semantic/bridge.js";
import { openFrozenRun, readRegisteredArtifact } from "../src/semantic/artifacts.js";
import { sha256 } from "../src/tools/hash.js";

const CANARY = "HOLDOUT_PRIVATE_CANARY_1842";
function discovery() {
  // Neutral synthetic inventory: no benchmark application, report or answer key.
  return {
    model: {
      requirements: { userStories: [{ id: "US-101", title: "Maintain a document", file: "docs/qualitylab-requirements/spec.md" }],
        acceptanceCriteria: [
          { id: "AC-101", description: "A saved document has a title.", file: "docs/qualitylab-requirements/spec.md" },
          { id: "AC-999", description: CANARY, file: ".qualitylab/registries/hidden.md" },
        ] },
      entities: [{ name: CANARY }],
      clarifications: { answers: { confidential: CANARY } },
      web: { runtimeGraph: { pages: [{ path: "/" + CANARY }] } },
    },
    manifest: {
      api: { operations: [{ method: "GET", path: "/documents", responseSchema: { properties: { title: { type: "string", example: CANARY } } }, summary: CANARY }] },
      web: {
        screens: [{ path: "/documents" }],
        runtimeGraph: {
          pages: [{ path: "/documents", identity: "reader", text: CANARY }, { path: "/document", identity: "reader" }, { path: "/document", identity: "editor" }],
          edges: [{ from: "/documents", to: "/document", identity: "reader", label: CANARY },
            { from: "/documents", to: "/document", identity: "editor" }],
          actions: [{ data: CANARY }],
        },
      },
      authentication: { token: CANARY },
    },
  };
}
async function fixture(t, { finished = true } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-semantic-fixture-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new QualityStore(defaultDatabasePath(root));
  const projectId = store.ensureProject({ name: "fixture", root });
  const runId = store.createRun({ projectId, profile: "standard", seed: 18, version: "test", sourceRoot: root });
  const context = new RunContext({ projectDir: root, runId, store });
  const { model, manifest } = discovery();
  context.writeJson("application-model.json", model, "application-model");
  context.writeJson("application-manifest.json", manifest, "application-manifest");
  context.writeJson("test-plan.json", {}, "test-plan");
  context.writeJson("coverage/coverage-summary.json", {}, "coverage-summary");
  context.writeJson("reports/report.json", { evaluation: CANARY }, "report-json");
  context.writeJson("summary.json", { passed: 1 }, "run-summary");
  context.writeJson("evaluations/evaluation-summary.json", { secret: CANARY }, "evaluation");
  store.saveTestResult(runId, "fixture", { name: "read", status: "passed" }, 10);
  if (finished) store.updateRun(runId, { status: "passed", finished: true, summary: { passed: 1, evaluation: CANARY } });
  store.close();
  await mkdir(path.join(root, ".qualitylab/registries"), { recursive: true });
  await writeFile(path.join(root, ".qualitylab/registries/hidden.md"), CANARY);
  return { root, runId, context };
}

test("ontology projection uses only explicit requirement, API and role-scoped discovery fields", () => {
  const { model, manifest } = discovery();
  const run = { run_id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", project_id: "PRJ-fixture" };
  const input = { run, model, manifest, modelHash: sha256(model), manifestHash: sha256(manifest) };
  const doc = projectDiscovery(input);
  assert.equal(doc.records.filter(x => x.kind === "AcceptanceCriterion").length, 1);
  assert.equal(doc.records.filter(x => x.kind === "ApiProperty").length, 1);
  assert.equal(doc.links.filter(x => x.kind === "navigatesTo").length, 1);
  assert.equal(doc.omissions.unapprovedRequirement, 1);
  assert.equal(doc.omissions.unresolvedNavigation, 1);
  assert.ok(!JSON.stringify(doc).includes(CANARY));
  assert.deepEqual(projectDiscovery(input), doc);
  assert.deepEqual(projectDiscovery({ ...input, run: { ...run, run_id: "01ARZ3NDEKTSV4RRFFQ69G5FAW" } }).records.map(x => x.id), doc.records.map(x => x.id));
});

test("historical baseline hashes registered evidence without copying findings, configs or registry data", async t => {
  const { root, runId, context } = await fixture(t);
  const before = await readFile(path.join(context.runDir, "summary.json"));
  const baseline = await snapshotBaseline(root, runId);
  assert.equal(baseline.evidenceComplete, true);
  assert.deepEqual(baseline.checkExecutionsByStatus, [{ status: "passed", count: 1 }]);
  assert.ok(!JSON.stringify(baseline).includes(CANARY));
  assert.deepEqual(await readFile(path.join(context.runDir, "summary.json")), before);
  await assert.rejects(snapshotBaseline(root, runId), /EEXIST/);
  assert.equal((await readFile(baseline.file, "utf8")).includes(CANARY), false);
});

test("semantic inputs reject unfinished runs, invalid IDs, changed artifacts and registry symlinks", async t => {
  const unfinished = await fixture(t, { finished: false });
  await assert.rejects(openFrozenRun(unfinished.root, unfinished.runId), /finished/);
  await assert.rejects(openFrozenRun(unfinished.root, "../registries"), /ULID/);
  const { root, runId, context } = await fixture(t);
  const target = path.join(context.runDir, "application-model.json");
  await writeFile(target, "changed");
  const frozen = await openFrozenRun(root, runId);
  try {
    await assert.rejects(readRegisteredArtifact(frozen, "application-model.json", "application-model"), /unregistered or changed/);
    await unlink(target);
    await symlink(path.join(root, ".qualitylab/registries/hidden.md"), target);
    await assert.rejects(readRegisteredArtifact(frozen, "application-model.json", "application-model"), /regular file/);
  } finally { frozen.db.close(); }
});

test("opt-in semantic snapshot failure does not change the original frozen run", async t => {
  const { root, runId, context } = await fixture(t);
  const before = await readFile(path.join(context.runDir, "application-model.json"));
  const old = process.env.QUALITYLAB_SEMANTIC_PYTHON;
  process.env.QUALITYLAB_SEMANTIC_PYTHON = path.join(root, "missing-interpreter");
  try { await assert.rejects(buildSemanticSnapshot(root, runId), /optional semantic Python/); }
  finally { if (old === undefined) delete process.env.QUALITYLAB_SEMANTIC_PYTHON; else process.env.QUALITYLAB_SEMANTIC_PYTHON = old; }
  assert.deepEqual(await readFile(path.join(context.runDir, "application-model.json")), before);
  const frozen = await openFrozenRun(root, runId);
  try { assert.equal(frozen.run.status, "passed"); } finally { frozen.db.close(); }
});

// Full Python integration is opt-in. The default Node regression suite never needs
// Python or installed ontology libraries.
if (process.env.QUALITYLAB_TEST_SEMANTIC === "1") {
  test("Node-to-Python compiler produces SHACL-validated RDF and queries without leaking holdout data", async t => {
    const { root, runId } = await fixture(t);
    const snapshot = await buildSemanticSnapshot(root, runId);
    assert.equal(snapshot.status, "validated");
    assert.ok(snapshot.recordCount > 4);
    const turtle = await readFile(path.join(snapshot.directory, "application.ttl"), "utf8");
    const evidence = await readFile(path.join(snapshot.directory, "evidence.json"), "utf8");
    const summary = await readFile(path.join(snapshot.directory, "summary.json"), "utf8");
    assert.match(turtle, /AcceptanceCriterion/);
    assert.ok(![turtle, evidence, summary].some(x => x.includes(CANARY)));
    assert.equal(snapshot.queries.navigation.length, 1);
    assert.equal(snapshot.queries["requirements-without-semantic-assertions"].length, 1);
    assert.ok(snapshot.queries.inventory.some(x => x.kind.endsWith("#DiscoveryRecord")));
    const second = await buildSemanticSnapshot(root, runId);
    assert.equal(second.graphDigest, snapshot.graphDigest);
    assert.notEqual(second.directory, snapshot.directory);
  });
}

test("CLI opt-in failure leaves regular execution status and reports unchanged, and baseline is usable", { timeout: 30000 }, async t => {
  const { createServer } = await import("node:http");
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { DEFAULT_CONFIG } = await import("../src/config.js");
  const { fileURLToPath } = await import("node:url");
  const run = promisify(execFile);
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-semantic-cli-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const specification = { openapi: "3.0.0", info: { title: "Records API", version: "1.0" }, paths: {
    "/records": { get: { operationId: "listRecords", responses: { 200: { description: "OK" } } } },
  } };
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(request.url === "/records" ? [] : specification));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const config = structuredClone(DEFAULT_CONFIG);
  config.name = "Independent fixture";
  config.generation.provider = "none";
  config.generation.required = false;
  config.agentic.enabled = false;
  config.intake.interactive = false;
  config.web.baseURL = null;
  config.api.baseURL = `http://127.0.0.1:${server.address().port}`;
  config.api.openapi = "/openapi.json";
  await writeFile(path.join(root, ".qualitylab.json"), JSON.stringify(config));
  const cli = fileURLToPath(new URL("../bin/qualitylab.js", import.meta.url));
  const env = { ...process.env, QUALITYLAB_SEMANTIC_PYTHON: path.join(root, "missing-interpreter") };
  const args = ["run", "--project", root, "--generator", "none", "--suites", "api", "--non-interactive", "--json"];
  const plain = JSON.parse((await run(process.execPath, [cli, ...args], { env })).stdout);
  assert.equal(plain.status, "passed");
  assert.equal(plain.semanticSnapshot, undefined);
  const layered = JSON.parse((await run(process.execPath, [cli, ...args, "--ontology"], { env })).stdout);
  assert.equal(layered.status, plain.status);
  assert.deepEqual(layered.summary, plain.summary);
  assert.equal(layered.semanticSnapshot.status, "failed");
  const baseline = JSON.parse((await run(process.execPath, [cli, "baseline", "--project", root, "--run", plain.runId, "--json"])).stdout);
  assert.equal(baseline.evidenceComplete, true);
  assert.equal(baseline.run.run_id, plain.runId);
  const persisted = JSON.parse(await readFile(path.join(layered.runDir, "reports/report.json"), "utf8"));
  assert.equal(persisted.semanticSnapshot, undefined);
  if (process.env.QUALITYLAB_TEST_SEMANTIC === "1") {
    const snapshot = JSON.parse((await run(process.execPath, [cli, "ontology", "--project", root, "--run", plain.runId, "--json"])).stdout);
    assert.equal(snapshot.status, "validated");
    assert.equal(snapshot.recordCount, 1);
    const successful = JSON.parse((await run(process.execPath, [cli, ...args, "--ontology"])).stdout);
    assert.equal(successful.semanticSnapshot.status, "validated");
    assert.deepEqual(successful.summary, plain.summary);
    assert.equal(successful.status, plain.status);
    assert.ok(successful.semanticSnapshot.directory.includes(path.join(".qualitylab", "ontology")));
  }
});
