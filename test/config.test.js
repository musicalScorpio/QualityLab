import assert from "node:assert/strict";
import test from "node:test";
import { applyWebTarget, DEFAULT_CONFIG, deepMerge, loadConfig, resolveReportDir, writeConfig } from "../src/config.js";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PROFILE_SUITES } from "../src/plan.js";

test("deepMerge recursively merges objects", () => {
  const base = { a: 1, b: { c: 2, d: 3 }, list: [1] };
  const merged = deepMerge(base, { b: { c: 9 }, list: [2] });
  assert.equal(merged.a, 1);
  assert.equal(merged.b.c, 9);
  assert.equal(merged.b.d, 3);
  assert.deepEqual(merged.list, [2]);
  assert.equal(base.b.c, 2, "base must not be mutated");
});

test("writeConfig and loadConfig round-trip", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-config-"));
  try {
    await writeConfig(dir, { ...DEFAULT_CONFIG, name: "demo", web: { ...DEFAULT_CONFIG.web, baseURL: "http://127.0.0.1:5173" } });
    const raw = JSON.parse(await readFile(path.join(dir, ".qualitylab.json"), "utf8"));
    assert.equal(raw.name, "demo");
    const loaded = await loadConfig(dir);
    assert.equal(loaded.name, "demo");
    assert.equal(loaded.web.baseURL, "http://127.0.0.1:5173");
    assert.equal(loaded.suites, null);
    assert.ok(PROFILE_SUITES.standard.includes("adversarial"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveReportDir is project-relative", () => {
  assert.equal(
    resolveReportDir("/tmp/app", { report: { dir: "reports" } }),
    path.resolve("/tmp/app/reports"),
  );
});

test("applyWebTarget preserves a supplied page as the crawl seed", () => {
  const config = structuredClone(DEFAULT_CONFIG);
  applyWebTarget(config, "https://example.test/workspace/featured?mode=quick");
  assert.equal(config.web.baseURL, "https://example.test");
  assert.deepEqual(config.web.screens, ["/workspace/featured?mode=quick"]);
  assert.deepEqual(config.e2e.startPaths, ["/workspace/featured?mode=quick"]);
});

test("global authentication environment tokens are never copied into persisted config", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-config-token-"));
  process.env.QUALITYLAB_AUTH_TOKEN = "runtime-only-token";
  try {
    await writeConfig(dir, structuredClone(DEFAULT_CONFIG));
    const loaded = await loadConfig(dir);
    await writeConfig(dir, loaded);
    assert.doesNotMatch(await readFile(path.join(dir, ".qualitylab.json"), "utf8"), /runtime-only-token/);
  } finally {
    delete process.env.QUALITYLAB_AUTH_TOKEN;
    await rm(dir, { recursive: true, force: true });
  }
});
