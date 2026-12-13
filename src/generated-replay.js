import { randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { codexFunctionalSuites, validateCodexOutput, validateGenerated } from "./generator.js";
import { runQuality } from "./runner.js";
import { RunContext, sanitizeObject } from "./run-context.js";
import { QualityStore, defaultDatabasePath } from "./store.js";

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

async function readSavedCases(directory) {
  try {
    return validateGenerated(await readJson(path.join(directory, "generated-tests.json")));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  // A generation-phase failure can leave the complete provider response without a validated artifact.
  return validateCodexOutput(await readJson(path.join(directory, "codex-output.json")));
}

function replayTarget(current, saved, label) {
  if (!saved) return null;
  const target = new URL(saved);
  if (!["http:", "https:"].includes(target.protocol) || target.username || target.password) {
    throw new Error(`Invalid saved ${label} target`);
  }
  if (current && new URL(current).href !== target.href) {
    throw new Error(`The current ${label} target differs from the saved run target`);
  }
  return target.href;
}

function assertReplayCase(test, targets) {
  const base = test.kind === "browser" ? targets.web : (targets.api || targets.web);
  const route = test.kind === "browser" ? test.path : test.request.path;
  if (!base || new URL(route, base).origin !== new URL(base).origin) {
    throw new Error(`Case ${test.id} does not stay on the saved target`);
  }
  if (test.mutates_state || test.destructive || (test.kind === "http" &&
    (!["GET", "HEAD"].includes(test.request.method) || test.request.body !== null))) {
    throw new Error(`Case ${test.id} is not read-only. Exclude it to replay the other cases.`);
  }
}

export async function prepareGeneratedReplay({ projectDir, sourceRunId, config, excludedIds = [] }) {
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(sourceRunId || "")) throw new Error("Saved replay requires a valid --run identifier");
  const root = path.resolve(projectDir);
  const directory = path.join(root, ".qualitylab", "runs", sourceRunId);
  const [manifest, plan, generated] = await Promise.all([
    readJson(path.join(directory, "application-manifest.json")),
    readJson(path.join(directory, "test-plan.json")),
    readSavedCases(path.join(directory, "generated-tests")),
  ]);
  if (path.resolve(manifest.root) !== root) throw new Error("The saved run belongs to a different project");
  if (!Array.isArray(plan.suites)) throw new Error("The saved run is missing its suite plan");
  codexFunctionalSuites(plan.suites);
  const targets = {
    web: replayTarget(config.web?.baseURL, manifest.web?.baseURL, "web"),
    api: replayTarget(config.api?.baseURL, manifest.api?.baseURL, "API"),
  };
  const exclusions = new Set(excludedIds);
  const ids = new Set(generated.tests.map((test) => test.id));
  for (const id of exclusions) if (!ids.has(id)) throw new Error(`Unknown excluded test ${id} in run ${sourceRunId}`);
  const cases = generated.tests.filter((test) => !exclusions.has(test.id));
  if (!cases.length) throw new Error("No saved tests selected for replay");
  codexFunctionalSuites(cases.map((test) => test.suite));
  for (const test of cases) assertReplayCase(test, targets);
  const preview = {
    sourceRunId,
    totalSaved: ids.size,
    excluded: [...exclusions],
    selected: cases.length,
    browser: cases.filter((test) => test.kind === "browser").length,
    targets,
  };
  return { root, manifest, profile: plan.profile || "standard", preview, cases };
}

export async function executeGeneratedReplay({ prepared, config, log = () => {} }) {
  const { root, manifest, profile, preview, cases } = prepared;
  const effective = {
    ...config,
    web: { ...config.web, baseURL: preview.targets.web },
    api: { ...config.api, baseURL: preview.targets.api },
    generation: { provider: "none" },
    generatedTests: cases,
    readOnlyGeneratedReplay: true,
    safety: { ...config.safety, allowDataMutation: false, allowDestructive: false, mutationRules: [] },
    servers: [],
    testData: {},
  };
  const store = new QualityStore(defaultDatabasePath(root));
  try {
    const projectId = store.ensureProject({ name: manifest.name || path.basename(root), root });
    const targetURL = preview.targets.web || preview.targets.api;
    const targetId = store.ensureTarget(projectId, targetURL);
    const runId = store.createRun({
      projectId, targetId, profile, sourceRoot: root, seed: randomInt(1, 2_147_483_647),
      version: (await readJson(new URL("../package.json", import.meta.url))).version,
      config: sanitizeObject({ ...effective, generatedTests: undefined, sourceRunId: preview.sourceRunId }),
    });
    const run = new RunContext({ projectDir: root, runId, store, consoleLog: log });
    effective.report = { ...config.report, dir: path.join(run.runDir, "reports") };
    run.writeJson("replay.json", preview, "replay-selection");
    run.writeJson("application-manifest.json", manifest, "application-manifest");
    run.writeJson("test-plan.json", { profile, suites: ["generated"], sourceRunId: preview.sourceRunId }, "test-plan");
    run.writeJson("generated-tests/generated-tests.json", { notes: [], tests: cases }, "generated-tests");
    store.updateRun(runId, { status: "running" });
    const phase = run.beginPhase("EXECUTING", preview);
    try {
      const result = await runQuality({ projectDir: root, config: effective, manifest: { ...manifest, servers: [] }, suiteNames: ["generated"], runContext: run, log });
      for (const suite of result.suites) {
        const durationPerCheck = Math.floor(suite.durationMs / (suite.checks.length || 1));
        for (const check of suite.checks) store.saveTestResult(runId, suite.name, check, durationPerCheck);
      }
      run.registerArtifact(result.files.summaryFile, "run-summary", "text/markdown", "sanitized");
      run.registerArtifact(result.files.jsonFile, "report-json", "application/json", "sanitized");
      store.updateRun(runId, { status: result.status, summary: result.summary, finished: true });
      run.finishPhase(phase, "EXECUTING", result.status, result.summary);
      return { ...result, runDir: run.runDir, database: store.file, replay: preview };
    } catch (error) {
      run.finishPhase(phase, "EXECUTING", "failed", { error: error.message });
      store.updateRun(runId, { status: "failed", error: error.message, finished: true });
      throw error;
    }
  } finally {
    store.close();
  }
}
