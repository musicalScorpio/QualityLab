import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { statusOf, summarize, writeReport } from "../src/report.js";

const RESULTS = [
  {
    name: "api",
    status: "failed",
    checks: [
      { name: "GET /health", status: "passed", detail: "HTTP 200" },
      { name: "GET /users", status: "failed", detail: "HTTP 500" },
    ],
  },
  {
    name: "ui",
    status: "passed",
    checks: [{ name: "screen /", status: "passed", detail: "HTTP 200" }],
  },
  {
    name: "fuzzing",
    status: "skipped",
    checks: [{ name: "fuzz", status: "skipped", detail: "no operations" }],
  },
];

test("summarize counts check statuses", () => {
  assert.deepEqual(summarize(RESULTS), { passed: 2, failed: 1, skipped: 1 });
});

test("statusOf fails when any check fails", () => {
  assert.equal(statusOf(RESULTS), "failed");
  assert.equal(statusOf([{ checks: [{ status: "passed" }] }]), "passed");
  assert.equal(statusOf([{ checks: [{ status: "skipped" }] }]), "skipped");
});

test("writeReport writes json and markdown", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-report-"));
  try {
    const result = {
      name: "demo",
      project: "/tmp/demo",
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 12,
      status: "failed",
      summary: summarize(RESULTS),
      manifest: { surfaces: ["rest_api"], screens: 0, operations: 2, warnings: [] },
      suites: RESULTS,
    };
    const files = await writeReport(dir, result);
    const json = JSON.parse(await readFile(files.jsonFile, "utf8"));
    assert.equal(json.status, "failed");
    const md = await readFile(files.mdFile, "utf8");
    assert.match(md, /# QualityLab report: demo/);
    assert.match(md, /GET \/users/);
    const apiSuite = JSON.parse(await readFile(path.join(dir, "suite-api.json"), "utf8"));
    assert.deepEqual(apiSuite.suites.map((suite) => suite.name), ["api"]);
    assert.equal(apiSuite.suites[0].checks.length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
