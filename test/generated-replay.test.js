import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DEFAULT_CONFIG } from "../src/config.js";
import { executeGeneratedReplay, prepareGeneratedReplay } from "../src/generated-replay.js";
import { createUlid } from "../src/ids.js";
import { QualityStore } from "../src/store.js";

function httpCase(id, route, method = "GET") {
  return {
    id, suite: "api", title: "Check the fixture", objective: "Verify the documented response", kind: "http",
    identity: null, risk_ids: [], requirement_ids: [], preconditions: [],
    mutates_state: method === "POST", destructive: false,
    request: { method, path: route, headers: [], query: [], body: null },
    path: null, actions: [], assertions: [{ type: "status", value: 200, selector: null, path: null }],
  };
}

test("saved replay skips generation and discovery, excludes selected cases, and writes a new run", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-saved-replay-"));
  const requested = [];
  const server = createServer((req, res) => {
    requested.push(`${req.method} ${req.url}`);
    res.setHeader("content-type", "text/html");
    res.end("<h1>Fixture</h1>");
  });
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const baseURL = `http://127.0.0.1:${server.address().port}`;
    const sourceRunId = createUlid();
    const directory = path.join(root, ".qualitylab", "runs", sourceRunId);
    const output = path.join(directory, "generated-tests", "codex-output.json");
    await mkdir(path.dirname(output), { recursive: true });
    const manifest = { root, name: "fixture", surfaces: ["web_ui", "rest_api"], web: { baseURL }, api: { baseURL } };
    const browserCase = {
      ...httpCase("QLG-UI", "/"), suite: "ui", kind: "browser", path: "/", request: null,
      assertions: [{ type: "visible", selector: "h1", value: null, path: null }],
    };
    await writeFile(path.join(directory, "application-manifest.json"), JSON.stringify(manifest));
    await writeFile(path.join(directory, "test-plan.json"), JSON.stringify({ suites: ["ui", "api"], profile: "standard" }));
    await writeFile(output, JSON.stringify({
      notes: [],
      tests: [httpCase("QLG-OLD", "/already-run"), httpCase("QLG-GET", "/health"), httpCase("QLG-WRITE", "/create", "POST"), browserCase],
    }));
    const config = structuredClone(DEFAULT_CONFIG);
    config.web.baseURL = baseURL;
    config.api.baseURL = baseURL;
    config.auth = null;
    config.generation.required = true;
    config.generation.codex.executable = "/missing-codex";
    const prepare = (excludedIds) => prepareGeneratedReplay({ projectDir: root, sourceRunId, config, excludedIds });
    await assert.rejects(prepare(["QLG-OLD"]), /not read-only/);
    await assert.rejects(prepare(["QLG-TYPO"]), /Unknown excluded test/);
    const prepared = await prepare(["QLG-OLD", "QLG-WRITE"]);
    assert.equal(prepared.preview.selected, 2);
    assert.deepEqual(requested, []);

    const result = await executeGeneratedReplay({ prepared, config });
    assert.notEqual(result.runId, sourceRunId);
    assert.equal(result.status, "passed");
    assert.deepEqual(result.summary, { passed: 2, failed: 0, skipped: 0 });
    assert.ok(requested.includes("GET /health"));
    assert.ok(requested.includes("GET /"));
    assert.ok(requested.every((entry) => ["GET /health", "GET /", "GET /favicon.ico"].includes(entry)));
    assert.ok(await readFile(result.files.summaryFile, "utf8"));
    const store = new QualityStore(result.database);
    try {
      assert.deepEqual(store.getPhases(result.runId).map(({ name }) => name), ["EXECUTING"]);
      assert.equal(store.getTests(result.runId).length, 2);
    } finally { store.close(); }
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
