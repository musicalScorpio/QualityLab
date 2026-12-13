import assert from "node:assert/strict";
import test from "node:test";
import { codexExecArgv, codexModelCandidates, codexModelUnavailable, parseCodexModelCatalog, probeCodexGeneration } from "../src/tools/codex.js";

test("Codex model discovery uses visible account models in priority order", async () => {
  const catalog = { models: [
    { slug: "first", priority: 0, visibility: "list" },
    { slug: "low", priority: 20, visibility: "list" },
    { slug: "hidden", priority: 1, visibility: "hide" },
    { slug: "high", priority: 2, visibility: "list" },
  ] };
  assert.deepEqual(parseCodexModelCatalog(JSON.stringify(catalog)), ["first", "high", "low"]);
  const candidates = await codexModelCandidates({ modelCandidates: ["configured"] }, {
    run: async () => ({ code: 0, stdout: JSON.stringify(catalog), stderr: "" }),
  });
  assert.deepEqual(candidates, ["configured", "first", "high", "low"]);
});

test("an explicit Codex model skips catalog discovery", async () => {
  let invoked = false;
  const candidates = await codexModelCandidates({ model: "explicit" }, { run: async () => { invoked = true; } });
  assert.deepEqual(candidates, ["explicit"]);
  assert.equal(invoked, false);
});

test("Codex detects inaccessible models and constructs a read-only exec request", () => {
  assert.equal(codexModelUnavailable({ stderr: "model_not_found" }), true);
  const argv = codexExecArgv({ executable: "codex" }, {
    model: "available-model", prompt: "PROMPT", projectDir: "/tmp/project", schemaFile: "/tmp/schema", outputFile: "/tmp/output",
  });
  assert.ok(argv.includes("read-only"));
  assert.ok(argv.includes("available-model"));
  assert.equal(argv.at(-1), "PROMPT");
});

test("Codex readiness uses the same bounded model fallback for doctor and agentic runs", async () => {
  const calls = [];
  const result = await probeCodexGeneration({ executable: "codex", maxModelAttempts: 3 }, {
    cwd: "/tmp/project",
    run: async (argv) => {
      calls.push(argv);
      if (argv[1] === "--version") return { code: 0, stdout: "codex-cli test", stderr: "" };
      if (argv[1] === "login") return { code: 0, stdout: "authenticated", stderr: "" };
      if (argv[1] === "debug") return { code: 0, stdout: JSON.stringify({ models: [{ slug: "first", priority: 0 }, { slug: "second", priority: 1 }] }), stderr: "" };
      const model = argv[argv.indexOf("--model") + 1];
      return model === "first"
        ? { code: 1, stdout: "", stderr: "model_not_found" }
        : { code: 0, stdout: "QUALITYLAB_CODEX_READY", stderr: "" };
    },
  });
  assert.equal(result.ready, true);
  assert.equal(result.selectedModel, "second");
  assert.equal(calls.filter((argv) => argv[1] === "exec").length, 2);
});
