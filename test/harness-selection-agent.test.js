import assert from "node:assert/strict";
import test from "node:test";
import { selectGenerationHarness } from "../src/agents/harness-selection-agent.js";

const harnesses = [
  { id: "opencode", name: "OpenCode", version: "1.6.0", available: true },
  { id: "claude", name: "Claude Code", version: null, available: false },
  { id: "pi", name: "Pi", version: "0.52.0", available: true },
];

test("harness selection requires an explicit operator choice and persists its audit record", async () => {
  const config = { generation: { provider: "codex" } };
  const informed = [];
  const persisted = [];
  const answers = ["unknown", "2"];
  const result = await selectGenerationHarness({
    projectDir: "/tmp/project",
    config,
    harnesses,
    codexDiagnostic: "model unavailable",
    interaction: {
      inform: (message) => informed.push(message),
      ask: async () => answers.shift(),
    },
    persist: async (projectDir, value) => persisted.push({ projectDir, value: structuredClone(value) }),
    now: () => "2026-12-12T12:00:00.000Z",
  });
  assert.equal(result.selected, "pi");
  assert.equal(config.generation.provider, "codex");
  assert.equal(config.generation.selection.permissionGranted, true);
  assert.deepEqual(config.generation.selection.alternatives, ["opencode", "pi"]);
  assert.equal(persisted.length, 1);
  assert.ok(informed.some((message) => /Choose opencode, pi/.test(message)));
});

test("declining alternatives keeps Codex and records that permission was not granted", async () => {
  const config = { generation: { provider: "codex" } };
  const result = await selectGenerationHarness({
    projectDir: "/tmp/project",
    config,
    harnesses,
    codexDiagnostic: "failed",
    interaction: { ask: async () => "none" },
    persist: async () => {},
  });
  assert.equal(result.selected, null);
  assert.equal(config.generation.provider, "codex");
  assert.equal(config.generation.selection.permissionGranted, false);
});
