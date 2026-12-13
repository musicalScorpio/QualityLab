import assert from "node:assert/strict";
import test from "node:test";
import { runFixtureHook } from "../src/fixtures.js";

test("request-backed test-data hooks resolve environment references without persisting secrets", async () => {
  process.env.QL_FIXTURE_TOKEN = "fixture-secret";
  const requests = [];
  try {
    const result = await runFixtureHook({
      config: { testData: { setup: { request: { method: "POST", path: "/fixtures", headers: { authorization: { env: "QL_FIXTURE_TOKEN" } }, body: { size: 20 } } } } },
      manifest: { root: "/tmp" },
      http: { request: async (method, path, options) => { requests.push({ method, path, options }); return { status: 201 }; } },
    }, "setup");
    assert.equal(result.status, "passed");
    assert.equal(requests[0].options.headers.authorization, "fixture-secret");
  } finally {
    delete process.env.QL_FIXTURE_TOKEN;
  }
});

test("command-backed test-data hooks redact resolved environment secrets", async () => {
  process.env.QL_FIXTURE_TOKEN = "fixture-secret";
  let log = "";
  try {
    const result = await runFixtureHook({
      config: { testData: { cleanup: {
        command: [process.execPath, "-e", "process.stdout.write(process.env.TOOL_TOKEN)"],
        env: { TOOL_TOKEN: { env: "QL_FIXTURE_TOKEN" } },
      } } },
      manifest: { root: "/tmp" },
      runContext: { writeText(_name, value) { log = value; } },
    }, "cleanup");
    assert.equal(result.status, "passed");
    assert.doesNotMatch(log, /fixture-secret/);
    assert.match(log, /\[REDACTED\]/);
  } finally { delete process.env.QL_FIXTURE_TOKEN; }
});
