import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { cp, mkdtemp, mkdir, readFile, realpath, writeFile, rm } from "node:fs/promises";
import { sha256 } from "../src/tools/hash.js";

test("shadow discovery preserves verdict and reports, and freezes before evaluation", { timeout: 45000 }, async t => {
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
  const args = ["run", "--project", root, "--generator", "none", "--suites", "api", "--non-interactive", "--json"];

  const invoke = async command => JSON.parse((await run(process.execPath, [cli, ...command],
    { env: { ...process.env, QUALITYLAB_SEMANTIC_PYTHON: process.env.QUALITYLAB_SEMANTIC_PYTHON || path.resolve(".venv-semantic/bin/python") } })).stdout);
  const execute = (options = []) => invoke([...args, ...options]);
  const spec = "docs/qualitylab-requirements/requirements.md";
  const statement = "AC-100: A reader may have at most 4 active loans. Tutors are exempt.";
  await mkdir(path.join(root, path.dirname(spec)), { recursive: true });
  await writeFile(path.join(root, spec), statement);
  const policyDir = await realpath(await mkdtemp(path.join(os.tmpdir(), "ql-source-approval-")));
  t.after(() => rm(policyDir, { recursive: true, force: true }));
  const policy = path.join(policyDir, "sources.json");
  await writeFile(policy, JSON.stringify({ version: 1, routes: [], operations: [], sources: [
    { file: spec, sha256: sha256(statement), origin: "product", revision: "v1", scope: "reading", authority: "specification" },
  ] }));
  const baseline = await execute();
  assert.equal(baseline.status, "passed");
  assert.equal(baseline.semanticDiscovery, undefined);
  const denied = await execute(["--semantic-discovery", policy + ".missing"]);
  assert.equal(denied.status, baseline.status);
  assert.deepEqual(denied.summary, baseline.summary);
  assert.equal(denied.semanticDiscovery.status, "blocked");
  assert.equal(denied.semanticDiscovery.stage, "approval");
  if (process.env.QUALITYLAB_TEST_SEMANTIC === "1" && process.platform === "darwin") {
    const layered = await execute(["--semantic-discovery", policy, "--ontology"]);
    assert.equal(layered.status, baseline.status);
    assert.deepEqual(layered.summary, baseline.summary);
    assert.equal(layered.semanticDiscovery.status, "completed", JSON.stringify(layered.semanticDiscovery));
    assert.equal(layered.semanticDiscovery.provider, "local");
    assert.equal(layered.semanticSnapshot.status, "validated");
    const evidence = JSON.parse(await readFile(path.join(layered.semanticDiscovery.directory, "packet.json")));
    assert.deepEqual(evidence.evidence.map(r => r.text), [statement.slice(8)]);
    assert.ok(evidence.registered.model && evidence.registered.manifest);
    const reportFile = path.join(layered.runDir, "reports/report.json");
    const report = await readFile(reportFile, "utf8");
    assert.equal(JSON.parse(report).semanticDiscovery, undefined);

    await t.test("ontology-discover binds a finished run to immutable, verifiable attempts", async () => {
      const { openFrozenRun } = await import("../src/semantic/artifacts.js");
      const { verifyAttempt } = await import("../src/semantic/discovery/index.js");
      const { db, run } = await openFrozenRun(root, layered.runId);
      db.close();
      const context = { project: sha256(run.project_id), tenant: "synthetic", role: "reader", revision: "v1" };
      const approval = JSON.parse(await readFile(policy, "utf8"));
      const scoped = path.join(policyDir, "scoped.json");
      await writeFile(scoped, JSON.stringify({ ...approval, context, identities: ["reader"] }));
      const discover = () => invoke(["ontology-discover", "--project", root, "--run", layered.runId,
        "--semantic-discovery", scoped, "--json"]);
      const first = await discover();
      assert.equal(first.status, "completed", JSON.stringify(first));
      assert.ok(first.accepted >= 1);
      assert.equal(first.missingRules, 0);
      assert.match(first.digest, /^[0-9a-f]{64}$/);
      assert.ok(path.isAbsolute(first.directory));
      const frozen = await verifyAttempt(first.directory, first.digest);
      const packet = JSON.parse(await readFile(path.join(first.directory, "packet.json")));
      assert.equal(packet.runId, layered.runId);
      for (const [key, value] of Object.entries(context)) assert.equal(packet[key], value);
      assert.deepEqual(packet.registered, evidence.registered);

      const second = await discover();
      assert.equal(second.status, "completed", JSON.stringify(second));
      assert.notEqual(second.directory, first.directory);
      assert.deepEqual(await verifyAttempt(first.directory, first.digest), frozen);
      assert.equal(await readFile(reportFile, "utf8"), report);

      // Exercise tamper detection on a disposable copy. Both receipts stay valid.
      const copy = path.join(policyDir, "copy");
      await cp(first.directory, copy, { recursive: true });
      await verifyAttempt(copy, first.digest);
      await writeFile(path.join(copy, "decisions.json"), "[]");
      await assert.rejects(verifyAttempt(copy, first.digest), /Changed discovery output/);
    });
  }
});
