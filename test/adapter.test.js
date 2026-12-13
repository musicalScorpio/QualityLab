import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runConfiguredAdapter, withOptionalAdapters } from "../src/suites/adapter.js";

test("optional third-party adapters extend built-in suites without replacing their oracle", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-adapter-"));
  const logs = new Map();
  process.env.QL_ADAPTER_SECRET = "adapter-secret";
  try {
    const ctx = {
      config: {
        web: { baseURL: "https://web.example.test" },
        api: { baseURL: "https://api.example.test" },
        adapters: {
          lighthouse: {
            command: [process.execPath, "-e", "process.stdout.write(process.argv[1] + ' ' + process.env.TOOL_TOKEN)", "{web}"],
            env: { TOOL_TOKEN: { env: "QL_ADAPTER_SECRET" } },
          },
        },
      },
      manifest: { root },
      runContext: { runDir: path.join(root, "run"), writeText(name, value) { logs.set(name, value); } },
    };
    const run = withOptionalAdapters(async () => [{ name: "built-in axe", status: "passed", detail: "ok" }], [
      { name: "lighthouse", description: "Lighthouse audit passed" },
    ]);
    const checks = await run(ctx);
    assert.equal(checks.length, 2);
    assert.ok(checks.every((check) => check.status === "passed"));
    assert.match(logs.get("logs/lighthouse-1.log"), /https:\/\/web\.example\.test/);
    assert.doesNotMatch(logs.get("logs/lighthouse-1.log"), /adapter-secret/);
    assert.match(logs.get("logs/lighthouse-1.log"), /\[REDACTED\]/);
  } finally {
    delete process.env.QL_ADAPTER_SECRET;
    await rm(root, { recursive: true, force: true });
  }
});

test("adapter working directories cannot escape the target project", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-adapter-root-"));
  try {
    const checks = await runConfiguredAdapter({
      config: { adapters: { zap: { commands: [{ name: "escape", argv: [process.execPath, "--version"], cwd: "../outside" }] } } },
      manifest: { root },
    }, "zap", "scan");
    assert.equal(checks[0].status, "failed");
    assert.match(checks[0].detail, /escapes the project root/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
