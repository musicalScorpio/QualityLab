import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DEFAULT_CONFIG } from "../src/config.js";
import { executeQualityRun } from "../src/orchestrator.js";
import { QualityStore } from "../src/store.js";
import { validateHandoff } from "../src/handoff.js";

test("orchestrator persists discovery, plan, execution and findings", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-run-"));
  const openapi = {
    openapi: "3.0.0",
    info: { title: "Health API", version: "1.0.0" },
    servers: [{ url: "http://localhost" }],
    security: [],
    paths: { "/health": { get: { operationId: "getHealth", summary: "Get health", responses: { 200: { description: "healthy" } } } } },
  };
  const targets = [];
  const server = createServer((req, res) => {
    targets.push(req.url);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(req.url === "/health" ? JSON.stringify({ status: "ok" }) : JSON.stringify(openapi));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    const config = structuredClone(DEFAULT_CONFIG);
    config.name = "demo";
    config.generation.provider = "none";
    config.coverage.enforce = true;
    config.api.baseURL = `http://127.0.0.1:${port}`;
    config.api.openapi = "/openapi.json";
    const result = await executeQualityRun({
      projectDir: dir, config, profile: "standard", suiteNames: ["api", "contract", "gherkin", "reliability"],
      prepareGeneration: () => assert.deepEqual(targets, ["/openapi.json"]),
    });
    assert.equal(result.status, "passed");
    assert.equal(result.coverage.gate.gates.find((gate) => gate.name === "browsers").status, "not-applicable");
    assert.match(result.runId, /^[0-9A-HJKMNP-TV-Z]{26}$/);
    assert.match(await readFile(result.discoveryReport, "utf8"), /1 API operations/);
    const decision = JSON.parse(await readFile(path.join(result.runDir, "reasoning", "decision-record.json"), "utf8"));
    assert.equal(decision.agent.id, "qualitylab-orchestrator");
    assert.match(decision.agent.definitionHash, /^[a-f0-9]{64}$/);
    assert.deepEqual(decision.selectedSuites, ["api", "contract", "gherkin", "reliability"]);
    assert.match(await readFile(path.join(result.runDir, "reasoning", "decision-record.md"), "utf8"), /Suite decisions/);
    const intake = JSON.parse(await readFile(path.join(result.runDir, "intake", "intake-record.json"), "utf8"));
    const preliminary = JSON.parse(await readFile(path.join(result.runDir, "intake", "preliminary-test-recommendation.json"), "utf8"));
    assert.equal(intake.sourceMode, "verification-required");
    assert.equal(preliminary.recommendationType, "preliminary");
    assert.ok(preliminary.candidateSuites.includes("api"));
    const handoffFiles = (await readdir(path.join(result.runDir, "handoffs"))).sort();
    assert.deepEqual(handoffFiles, [
      "001-intake-to-discovery.json",
      "002-discovery-to-strategist.json",
      "003-strategist-to-generator.json",
      "004-generator-to-executor.json",
      "005-executor-to-evaluator.json",
      "006-evaluator-to-reporter.json",
    ]);
    for (const file of handoffFiles) {
      const handoff = JSON.parse(await readFile(path.join(result.runDir, "handoffs", file), "utf8"));
      assert.equal(validateHandoff(handoff), handoff);
      assert.equal(handoff.run_id, result.runId);
      assert.ok(handoff.artifacts.length > 0);
    }
    const store = new QualityStore(result.database);
    try {
      assert.equal(store.getRun(result.runId).status, "passed");
      assert.ok(store.getApplicationModel(result.runId));
      assert.deepEqual(store.getTestPlan(result.runId).suites, ["api", "contract", "gherkin", "reliability"]);
      assert.ok(store.getTests(result.runId).length >= 4);
      assert.ok(store.getEvents(result.runId).length > 4);
      assert.equal(store.getEvents(result.runId).filter((event) => event.event === "agent_handoff_recorded").length, 6);
      const phases = store.getPhases(result.runId);
      assert.equal(phases.length, 8);
      assert.deepEqual(phases.map((phase) => phase.name), ["INTAKE", "DISCOVERING_RUNTIME", "MODELING_APPLICATION", "PLANNING_TESTS", "GENERATING_TESTS", "EXECUTING", "EVALUATING", "REPORTING"]);
      assert.equal(new Set(phases.map((phase) => phase.name)).size, phases.length);
      assert.ok(phases.every((phase) => phase.finished_at));
      assert.ok(store.getArtifacts(result.runId).length >= 5);
    } finally { store.close(); }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test("agentic controller observes failures and persists a bounded stop decision", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-agentic-"));
  const executable = path.join(dir, "fake-codex");
  await writeFile(path.join(dir, "openapi.json"), JSON.stringify({
    openapi: "3.0.0",
    paths: { "/health": { get: { responses: { 200: { description: "healthy" } } } } },
  }));
  await writeFile(executable, `#!/usr/bin/env node
const fs=require("fs");
const args=process.argv.slice(2);
if(args[0]==="debug"&&args[1]==="models"){process.stdout.write(JSON.stringify({models:[]}));process.exit(0);}
const output=args[args.indexOf("--output-last-message")+1];
fs.writeFileSync(output, JSON.stringify({notes:["no safe black-box follow-up available"],tests:[]}));
`);
  await chmod(executable, 0o755);
  const server = createServer((req, res) => {
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "unhealthy" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const config = structuredClone(DEFAULT_CONFIG);
    config.name = "agentic-demo";
    config.generation = { provider: "codex", required: false, codex: { executable, timeoutMs: 10000 } };
    config.agentic = { enabled: true, maxIterations: 2 };
    config.api.baseURL = `http://127.0.0.1:${server.address().port}`;
    config.api.openapi = "openapi.json";
    const result = await executeQualityRun({ projectDir: dir, config, profile: "standard", suiteNames: ["api"] });
    assert.equal(result.status, "failed");
    const decisions = JSON.parse(await readFile(path.join(result.runDir, "agentic", "decisions.json"), "utf8"));
    assert.equal(decisions.length, 1);
    assert.equal(decisions[0].action, "stop");
    assert.match(decisions[0].reason, /no novel/i);
    const store = new QualityStore(result.database);
    try {
      assert.ok(store.getEvents(result.runId).some((event) => event.event === "agentic_iteration_started"));
      assert.ok(store.getEvents(result.runId).some((event) => event.event === "agentic_iteration_stopped"));
    } finally { store.close(); }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test("required intake answers fail closed before discovery", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-intake-blocked-"));
  const config = structuredClone(DEFAULT_CONFIG);
  config.generation.provider = "none";
  config.intake.requireAnswers = true;
  let created = null;
  try {
    await assert.rejects(
      executeQualityRun({ projectDir: dir, config, onCreated: (value) => { created = value; } }),
      /Required intake answers are missing/,
    );
    assert.ok(created?.runId);
    const handoff = JSON.parse(await readFile(path.join(created.runDir, "handoffs", "001-intake-to-discovery.json"), "utf8"));
    assert.equal(handoff.status, "blocked");
    assert.deepEqual(new Set(handoff.blockers), new Set(["QLI-TARGET", "QLI-ENVIRONMENT", "QLI-SOURCE", "QLI-SCOPE"]));
    const store = new QualityStore(created.database);
    try {
      assert.equal(store.getRun(created.runId).status, "failed");
      assert.deepEqual(store.getPhases(created.runId).map((phase) => phase.name), ["INTAKE"]);
    } finally { store.close(); }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
