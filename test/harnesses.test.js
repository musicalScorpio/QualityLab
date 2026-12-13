import assert from "node:assert/strict";
import test from "node:test";
import { alternativeHarnessArgv, detectAlternativeHarnesses, extractHarnessJson } from "../src/tools/harnesses.js";

test("alternative harness discovery reports every supported CLI without invoking generation", async () => {
  const calls = [];
  const results = await detectAlternativeHarnesses({}, {
    run: async (argv) => {
      calls.push(argv);
      return argv[0] === "claude"
        ? { code: 1, stdout: "", stderr: "not installed" }
        : { code: 0, stdout: `${argv[0]} 1.0.0\n`, stderr: "" };
    },
  });
  assert.deepEqual(calls, [["opencode", "--version"], ["claude", "--version"], ["pi", "--version"]]);
  assert.deepEqual(results.filter((item) => item.available).map((item) => item.id), ["opencode", "pi"]);
});

test("native harness arguments are argv-only and disable writable tools where supported", () => {
  assert.deepEqual(alternativeHarnessArgv("opencode", { executable: "oc", model: "model/x" }, "PROMPT"), [
    "oc", "run", "--format", "json", "--archived", "--model", "model/x", "PROMPT",
  ]);
  const claude = alternativeHarnessArgv("claude", {}, "PROMPT");
  assert.deepEqual(claude.slice(0, 6), ["claude", "-p", "--output-format", "text", "--tools", ""]);
  const pi = alternativeHarnessArgv("pi", {}, "PROMPT");
  assert.ok(pi.includes("--no-session"));
  assert.ok(pi.includes("read,grep,find,ls"));
  assert.equal(pi.at(-1), "PROMPT");
});

test("OpenCode JSONL text output is reduced to the QualityLab document", () => {
  const document = { notes: ["ok"], tests: [] };
  const output = [
    JSON.stringify({ type: "step_start" }),
    JSON.stringify({ type: "text", part: { text: JSON.stringify(document) } }),
  ].join("\n");
  assert.deepEqual(extractHarnessJson(output), document);
});
