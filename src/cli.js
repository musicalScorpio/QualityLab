import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { applyWebTarget, DEFAULT_CONFIG, findConfigFile, loadConfig, resolveReportDir, writeConfig } from "./config.js";
import { getManifest, readManifest } from "./manifest.js";
import { SUITES } from "./suites/index.js";
import { printResult } from "./report.js";
import { executeQualityRun } from "./orchestrator.js";
import { startApiServer } from "./api-server.js";
import { QualityStore, defaultDatabasePath } from "./store.js";
import { runCommand } from "./tools/command.js";
import { probeCodexGeneration } from "./tools/codex.js";
import { detectAlternativeHarnesses, probeAlternativeHarness } from "./tools/harnesses.js";
import { executableExists, pathExists } from "./tools/files.js";
import { selectGenerationHarness } from "./agents/harness-selection-agent.js";
import { buildApplicationModel } from "./intelligence.js";
import { buildClarificationQuestions } from "./clarifications.js";
import { applyIntakeAnswers, buildIntakeQuestions, buildIntakeRecord, recommendTestPlan } from "./intake.js";
import { runIntakeAgent } from "./agents/intake-agent.js";
import { importRequirements } from "./requirements.js";
import { looksLikeApiDocumentationUrl } from "./interview.js";
import { authEnvironmentNames, authenticationProfiles } from "./auth.js";
import { resolveCredentialReference } from "./credentials.js";
import { executeGeneratedReplay, prepareGeneratedReplay } from "./generated-replay.js";

const HELP = `QualityLab - one automated testing engine for any app

Usage:
  qualitylab <command> [options]

Commands:
  init        Create the evidence project and .qualitylab.json
  discover    Re-scan the app; add --runtime for screenshot-free exploration
  run         Run the configured suites
  attack      Run only fuzzing and adversarial suites
  serve       Start the versioned REST API and SSE event service
  runs        List persisted runs
  baseline    Record a finished run as a historical benchmark (--run <id>)
  ontology-discover   Extract a scoped domain graph from --run and --semantic-discovery
  ontology    Build a read-only semantic snapshot from a finished run (--run <id>)
  show        Show one persisted run (--run <id>)
  replay      Re-run a prior test suite, or replay saved generated cases with --generated
  list        List suites
  doctor      Check the local setup
  questions   Run the adaptive intake interview and save its answers

Options:
  --project <dir>   Project to test (default: current directory)
  --suites <a,b>    Comma-separated suites for run
  --profile <name>  smoke, standard, deep, attack, or release
  --generator <name> codex (default), opencode, claude, pi, command, or none
  --require-generation  Fail unless the configured generator produces tests
  --web-url <url>   Override the web target URL
  --target <url>    Alias for --web-url when testing a website
  --api-url <url>   Override the API target URL
  --requirements <file>  Import a user-story, AC, PRD, or specification file (repeatable)
  --semantic-discovery <policy>  Opt-in M2 discovery using an external absolute approval file
  --resume-checkpoint <dir>  Reuse validated receipts for an interrupted scoped attempt
  --ontology         With run/discover --runtime, build an optional M1 snapshot after execution
  --agentic          Require the selected generation provider and a meaningful generated-test floor
  --test-count <n>   Optional minimum of distinct generated cases (1-100)
  --non-interactive  Do not prompt for clarification answers; write them to run artifacts
  --runtime          With discover, explore the running app and stop after modeling
  --journeys <file>  Run the browser checkpoint definitions in this JSON file
  --requests-per-second <n>  Pace HTTP traffic to each configured target host
  --run <id>        Run identifier for show/replay commands
  --test <id>       Test identifier for replay
  --generated       Replay saved read-only generated cases without discovery or generation
  --exclude-tests <a,b>  Omit saved case IDs from a generated replay
  --dry-run         Preview a generated replay without executing cases
  --host <host>     API bind host (default: 127.0.0.1)
  --port <port>     API bind port (default: 8787)
  --token <token>   API bearer token (required for non-loopback binding)
  --no-refresh      Reuse .qualitylab/app.json instead of rediscovering
  --force           Overwrite .qualitylab.json on init
  --json            Print the JSON report to stdout
  -h, --help        Show this help
`;

function parseArgs(argv) {
  const args = { _: [], project: process.cwd() };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--project") args.project = argv[++index];
    else if (token === "--suites") args.suites = argv[++index];
    else if (token === "--profile") args.profile = argv[++index];
    else if (token === "--generator") args.generator = argv[++index];
    else if (token === "--require-generation") args.requireGeneration = true;
    else if (token === "--web-url") args.webURL = argv[++index];
    else if (token === "--target") args.webURL = argv[++index];
    else if (token === "--api-url") args.apiURL = argv[++index];
    else if (token === "--requirements") (args.requirements ||= []).push(argv[++index]);
    else if (token === "--agentic") args.agentic = true;
    else if (token === "--resume-checkpoint") {
      args.resumeCheckpoint = argv[++index];
      if (!args.resumeCheckpoint || !path.isAbsolute(args.resumeCheckpoint)) throw new Error("Supply an absolute checkpoint directory");
    }
    else if (token === "--semantic-discovery") {
      args.semanticPolicy = argv[++index];
      if (!args.semanticPolicy || !path.isAbsolute(args.semanticPolicy)) throw new Error("Supply an absolute approval policy");
    }
    else if (token === "--semantic-codex") args.semanticCodex = true;
    else if (token === "--ontology") args.ontology = true;
    else if (token === "--test-count") args.testCount = Number(argv[++index]);
    else if (token === "--non-interactive") args.nonInteractive = true;
    else if (token === "--runtime") args.runtime = true;
    else if (token === "--journeys") {
      args.journeys = argv[++index];
      if (!args.journeys || args.journeys.startsWith("--")) throw new Error("--journeys requires a JSON file");
    }
    else if (token === "--requests-per-second") args.requestsPerSecond = Number(argv[++index]);
    else if (token === "--run") args.runId = argv[++index];
    else if (token === "--test") args.testId = argv[++index];
    else if (token === "--generated") args.generatedReplay = true;
    else if (token === "--exclude-tests") {
      const value = argv[++index];
      if (!value || value.startsWith("--")) throw new Error("--exclude-tests requires comma-separated test IDs");
      args.excludeTests = value.split(",").map((id) => id.trim()).filter(Boolean);
    }
    else if (token === "--dry-run") args.dryRun = true;
    else if (token === "--host") args.host = argv[++index];
    else if (token === "--port") args.port = Number(argv[++index]);
    else if (token === "--token") args.token = argv[++index];
    else if (token === "--no-refresh") args.refresh = false;
    else if (token === "--force") args.force = true;
    else if (token === "--json") args.json = true;
    else if (token === "-h" || token === "--help") args.help = true;
    else if (token.startsWith("--")) throw new Error(`Unknown option: ${token}`);
    else args._.push(token);
  }
  return args;
}

function applyRuntimeOptions(config, args) {
  if (args.webURL) applyWebTarget(config, args.webURL);
  if (args.apiURL) config.api.baseURL = args.apiURL;
  if (args.requestsPerSecond !== undefined) {
    if (!Number.isFinite(args.requestsPerSecond) || args.requestsPerSecond <= 0) throw new Error("--requests-per-second requires a positive number");
    config.execution.requestsPerSecondPerHost = args.requestsPerSecond;
  }
  if (args.generator) {
    if (!["codex", "opencode", "claude", "pi", "command", "none"].includes(args.generator)) throw new Error("--generator must be codex, opencode, claude, pi, command, or none");
    config.generation.provider = args.generator;
    if (args.generator === "none" && !args.requireGeneration) config.generation.required = false;
  }
  if (args.agentic || args.testCount !== undefined) {
    const count = args.testCount;
    if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > 100)) throw new Error("--test-count must be an integer from 1 to 100");
    if (args.generator === "none") throw new Error("--agentic cannot be combined with --generator none");
    config.generation.provider = args.generator || config.generation.provider || "codex";
    config.generation.required = true;
    config.generation.minimumTests = count ?? 0;
    config.generation.minimumBrowserTests = 0;
    config.agentic.enabled = true;
    config.coverage.enforce = true;
  }
  if (args.requireGeneration) config.generation.required = true;
  return config;
}

// The CLI owns terminal rendering only; agents own question selection and sequencing.
async function withTerminalInteraction(log, operation) {
  const { createInterface } = await import("node:readline/promises");
  const { Writable } = await import("node:stream");
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, callback) {
      if (!muted) process.stdout.write(chunk);
      callback();
    },
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: true });
  try {
    return await operation({
      inform: log,
      ask: async ({ type, question, reason, required, defaultValue }) => {
        log(`\n${required ? "Required" : "Recommended"}: ${reason}`);
        const suffix = type === "boolean"
          ? ` [${defaultValue ? "Y/n" : "y/N"}]`
          : defaultValue ? `\n[Press Enter to use: ${defaultValue}]` : "";
        if (type === "secret") {
          process.stdout.write(`${question}\n> `);
          muted = true;
          try { return await terminal.question(""); }
          finally { muted = false; process.stdout.write("\n"); }
        }
        return terminal.question(`${question}${suffix}\n> `);
      },
    });
  } finally {
    terminal.close();
  }
}

async function prepareRequiredGeneration({ projectDir, config, args, log }) {
  if (config.generation?.required !== true || (config.generation?.provider || "codex") !== "codex") return config;
  const readiness = await probeCodexGeneration(config.generation.codex || {}, { cwd: projectDir });
  if (readiness.ready) {
    // Reuse the verified model for this run so generation does not repeat failed candidates.
    if (readiness.selectedModel) config.generation.codex.model = readiness.selectedModel;
    log(`Generation ready: Codex (${readiness.selectedModel || "CLI default"})`);
    return config;
  }

  const detected = await detectAlternativeHarnesses(config);
  const available = detected.filter((item) => item.available);
  const approved = config.generation.selection?.permissionGranted === true
    ? available.find((item) => item.id === config.generation.selection.selected)
    : null;
  if (approved) {
    const probe = await probeAlternativeHarness(approved.id, config, projectDir);
    if (probe.ready) {
      log(`Codex is unavailable; generation will use the previously approved ${approved.name} fallback.`);
      return config;
    }
    log(`Previously approved ${approved.name} is not ready; another selection is required.`);
  }

  if (!available.length) throw new Error(`Codex cannot generate: ${readiness.diagnostic}. No alternative harness was detected.`);
  if (args.nonInteractive || !process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(`Codex cannot generate: ${readiness.diagnostic}. Detected ${available.map((item) => item.id).join(", ")}, but explicit approval requires an interactive terminal.`);
  }
  const selection = await withTerminalInteraction(log, (interaction) => selectGenerationHarness({
    projectDir,
    config,
    harnesses: detected,
    codexDiagnostic: readiness.diagnostic,
    interaction,
  }));
  if (!selection.selected) throw new Error("Agentic generation is required, but no alternative harness was approved.");
  const probe = await probeAlternativeHarness(selection.selected, config, projectDir);
  if (!probe.ready) throw new Error(`${selection.selected} was approved but its generation probe failed: ${(probe.stderr || probe.stdout || `exit ${probe.code}`).slice(-1000)}`);
  log(`Generation ready: Codex first, then operator-approved ${selection.selected} fallback.`);
  return config;
}

async function answerQuestions(questions, log) {
  if (!questions.length) return {};
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    log(`QualityLab needs ${questions.length} clarification answer(s); continuing safely and writing the questions into the run artifacts.`);
    for (const item of questions) log(`  ${item.required ? "REQUIRED" : "recommended"} ${item.id}: ${item.question}`);
    return {};
  }
  return withTerminalInteraction(log, async (interaction) => {
    const answers = {};
    for (const item of questions) {
      const value = await interaction.ask({ ...item, type: "text" });
      if (value.trim()) answers[item.answerKey] = value.trim();
    }
    return answers;
  });
}

async function conductInteractiveInterview({ projectDir, config, log, refresh = true }) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || config.intake?.interactive === false) return config;
  return withTerminalInteraction(log, async (interaction) => {
    const result = await runIntakeAgent({
      projectDir,
      config,
      refresh,
      interaction,
    });
    return result.config;
  });
}

function formatManifest(manifest) {
  const screens = manifest.web?.screens?.map((screen) => screen.path) ?? [];
  const operations = manifest.api?.operations ?? [];
  const lines = [
    `App: ${manifest.name}`,
    `Project: ${manifest.root}`,
    `Surfaces: ${manifest.surfaces.join(", ") || "none"}`,
    `UI screens: ${screens.length}${screens.length ? ` (${screens.slice(0, 6).join(", ")}${screens.length > 6 ? ", ..." : ""})` : ""}`,
    `API operations: ${operations.length}`,
  ];
  if (manifest.warnings.length) {
    lines.push("Warnings:");
    for (const warning of manifest.warnings) lines.push(`  - ${warning}`);
  }
  return lines.join("\n");
}

async function commandInit(args, log) {
  const projectDir = path.resolve(args.project);
  await mkdir(projectDir, { recursive: true });
  const existing = await findConfigFile(projectDir);
  if (existing && !args.force) {
    throw new Error(`Config already exists at ${existing} (use --force to overwrite)`);
  }
  const config = {
    ...structuredClone(DEFAULT_CONFIG),
    name: path.basename(projectDir),
  };
  applyRuntimeOptions(config, args);
  await importRequirements(projectDir, args.requirements, log);
  const file = await writeConfig(projectDir, config);
  log(`wrote ${file}`);
  log("No target was contacted during initialization.");
  log(`Next: qualitylab questions --project ${projectDir}`);
  return 0;
}

async function commandDiscover(args, log) {
  if (args.runtime) return commandRun(args, log, { discoveryOnly: true });
  const projectDir = path.resolve(args.project);
  const config = await loadConfig(projectDir);
  const manifest = await getManifest(projectDir, config, { refresh: true });
  log(formatManifest(manifest));
  return 0;
}

async function commandRun(args, log, { discoveryOnly = false } = {}) {
  const projectDir = path.resolve(args.project);
  await importRequirements(projectDir, args.requirements, log);
  let config = await loadConfig(projectDir);
  applyRuntimeOptions(config, args);
  if (args.journeys) {
    const journeys = JSON.parse(await readFile(path.resolve(args.journeys), "utf8"));
    if (!Array.isArray(journeys) || !journeys.length) throw new Error("The journey file must contain a non-empty JSON array");
    config.journeys = journeys;
  }
  if (!args.nonInteractive && config.intake?.interactive !== false && !config.intake?.completedAt) {
    config = await conductInteractiveInterview({ projectDir, config, log, refresh: args.refresh !== false });
  }
  const suiteNames = args.suites
    ? args.suites.split(",").map((name) => name.trim()).filter(Boolean)
    : Array.isArray(config.suites) && config.suites.length ? config.suites : null;

  const result = await executeQualityRun({
    projectDir,
    config,
    profile: args.profile || config.profile || "standard",
    suiteNames,
    discoveryOnly,
    semanticDiscovery: args.semanticPolicy ? {
      policyFile: args.semanticPolicy, provider: args.semanticCodex ? "codex" : "local",
    } : null,
    prepareGeneration: (runConfig) => prepareRequiredGeneration({ projectDir, config: runConfig, args, log }),
    refresh: args.refresh !== false,
    log: args.json ? () => {} : log,
    onIntakeQuestions: args.nonInteractive || config.intake?.interactive === false
      ? null
      : (questions) => answerQuestions(questions, log),
    onQuestions: args.nonInteractive || config.clarifications?.interactive === false
      ? null
      : (questions) => answerQuestions(questions.filter(({ required }) => required), log),
  });
  // Opt-in M1 projection is separate from the regular run and its result. A
  // missing Python runtime or invalid graph cannot change baseline test outcomes.
  if (!args.json && result.semanticDiscovery) {
    const attempt = result.semanticDiscovery;
    log(attempt.status === "completed" ? 'Domain discovery: ' + attempt.directory : 'Domain discovery blocked at ' + attempt.stage);
  }
  if (args.ontology) {
    try {
      const { buildSemanticSnapshot } = await import("./semantic/bridge.js");
      const semantic = await buildSemanticSnapshot(projectDir, result.runId);
      if (args.json) result.semanticSnapshot = semantic;
      else log(`Semantic snapshot: ${semantic.directory} (${semantic.recordCount} records)`);
    } catch (error) {
      if (args.json) result.semanticSnapshot = { status: "failed", diagnostic: error.message };
      else console.error(`Semantic snapshot unavailable: ${error.message}. Regular run evidence is unchanged.`);
    }
  }
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    if (discoveryOnly) log(`Discovery report: ${result.reportFile}`);
    else {
      printResult(result);
      log(`Discovery report: ${result.discoveryReport}`);
    }
    log(`Run ID: ${result.runId}`);
    log(`Run data: ${result.runDir}`);
    log(`Database: ${result.database}`);
  }
  return result.status === "passed" ? 0 : 1;
}

async function commandQuestions(args, log) {
  const projectDir = path.resolve(args.project);
  await importRequirements(projectDir, args.requirements, log);
  let config = applyRuntimeOptions(await loadConfig(projectDir), args);
  if (!args.json && !args.nonInteractive && process.stdin.isTTY && process.stdout.isTTY && config.intake?.interactive !== false) {
    config = await conductInteractiveInterview({ projectDir, config, log, refresh: args.refresh !== false });
    const remaining = buildIntakeQuestions({ projectDir, config });
    const intake = buildIntakeRecord({ projectDir, config, questions: remaining, answers: config.intake.answers });
    const recommendation = recommendTestPlan(intake);
    log("\nInterview complete.");
    log(`Configuration saved to ${path.join(projectDir, ".qualitylab.json")}`);
    log(`Preliminary candidate suites: ${recommendation.candidateSuites.join(", ") || "none"}`);
    log(recommendation.nextStep);
    return remaining.some((item) => item.required) ? 1 : 0;
  }
  const intakeQuestions = buildIntakeQuestions({ projectDir, config });
  const intakeAnswers = { ...(config.intake?.answers || {}) };
  applyIntakeAnswers(config, intakeAnswers);
  const intake = buildIntakeRecord({ projectDir, config, questions: intakeQuestions, answers: intakeAnswers });
  const preliminaryRecommendation = recommendTestPlan(intake);
  let clarificationQuestions = [];
  // A preview must not contact or inspect the target until the required scope interview is complete.
  if (!intake.unresolvedRequired.length) {
    const manifest = await getManifest(projectDir, config, { refresh: args.refresh !== false });
    const model = await buildApplicationModel(projectDir, manifest);
    clarificationQuestions = buildClarificationQuestions(model, config);
  }
  if (args.json) console.log(JSON.stringify({ intake: { questions: intakeQuestions, preliminaryRecommendation }, clarificationQuestions }, null, 2));
  else {
    log("Intake interview (answered before discovery and planning):");
    if (!intakeQuestions.length) log("  complete");
    for (const item of intakeQuestions) {
      log(`  ${item.required ? "REQUIRED" : "recommended"} ${item.id}: ${item.question}`);
      log(`    ${item.reason}`);
    }
    log(`\nPreliminary candidate suites: ${preliminaryRecommendation.candidateSuites.join(", ") || "none"}`);
    log(`Next: ${preliminaryRecommendation.nextStep}`);
    log("\nPost-discovery clarification questions:");
    if (!clarificationQuestions.length) log("  none");
    for (const item of clarificationQuestions) {
      log(`  ${item.required ? "REQUIRED" : "recommended"} ${item.id}: ${item.question}`);
      log(`    ${item.reason}`);
    }
  }
  return [...intakeQuestions, ...clarificationQuestions].some((item) => item.required) ? 1 : 0;
}

async function commandAttack(args, log) {
  return commandRun({ ...args, profile: "attack" }, log);
}

async function commandServe(args, log) {
  const service = await startApiServer({
    projectDir: path.resolve(args.project),
    host: args.host || "127.0.0.1",
    port: args.port || 8787,
    token: args.token || process.env.QUALITYLAB_API_TOKEN,
    log,
  });
  const stop = async () => {
    await service.close();
    process.exitCode = 0;
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  await new Promise((resolve) => service.server.once("close", resolve));
  return 0;
}

function commandRuns(args, log) {
  const store = new QualityStore(defaultDatabasePath(path.resolve(args.project)));
  try {
    const runs = store.listRuns({ limit: 100 });
    if (args.json) console.log(JSON.stringify(runs, null, 2));
    else for (const run of runs) log(`${run.run_id}  ${run.status.padEnd(8)}  ${run.profile.padEnd(9)}  ${run.started_at}`);
  } finally { store.close(); }
  return 0;
}

function commandShow(args, log) {
  if (!args.runId) throw new Error("show requires --run <id>");
  const store = new QualityStore(defaultDatabasePath(path.resolve(args.project)));
  try {
    const run = store.getRun(args.runId);
    if (!run) throw new Error(`Unknown run ${args.runId}`);
    const output = { ...run, phases: store.getPhases(args.runId), findings: store.getFindings(args.runId), artifacts: store.getArtifacts(args.runId) };
    if (args.json) console.log(JSON.stringify(output, null, 2));
    else log(JSON.stringify(output, null, 2));
  } finally { store.close(); }
  return 0;
}

async function commandReplay(args, log) {
  if (args.generatedReplay) {
    if (args.testId) throw new Error("--generated selects a saved batch. Use --exclude-tests to omit completed cases.");
    const projectDir = path.resolve(args.project);
    const config = await loadConfig(projectDir);
    const prepared = await prepareGeneratedReplay({ projectDir, sourceRunId: args.runId, config, excludedIds: args.excludeTests });
    if (args.dryRun) {
      if (args.json) console.log(JSON.stringify(prepared.preview, null, 2));
      else log(`${prepared.preview.selected} saved cases selected (${prepared.preview.browser} browser, ${prepared.preview.selected - prepared.preview.browser} API). No discovery or generation.`);
      return 0;
    }
    const result = await executeGeneratedReplay({ prepared, config, log: args.json ? () => {} : log });
    if (args.json) console.log(JSON.stringify(result, null, 2));
    else { printResult(result); log(`Replay run ID: ${result.runId}`); log(`Run data: ${result.runDir}`); }
    return result.status === "passed" ? 0 : 1;
  }
  if (args.excludeTests || args.dryRun) throw new Error("--exclude-tests and --dry-run require replay --generated");
  if (!args.runId || !args.testId) throw new Error("replay requires --run <id> --test <id>");
  const projectDir = path.resolve(args.project);
  const store = new QualityStore(defaultDatabasePath(projectDir));
  let previous;
  let previousTest;
  try {
    previous = store.getRun(args.runId);
    previousTest = store.getTest(args.runId, args.testId);
  } finally { store.close(); }
  if (!previous) throw new Error(`Unknown run ${args.runId}`);
  if (!previousTest) throw new Error(`Unknown test ${args.testId} in run ${args.runId}`);
  const config = await loadConfig(projectDir);
  config.generation.provider = "none";
  if (previousTest.suite === "generated") {
    const file = path.join(projectDir, ".qualitylab", "runs", args.runId, "generated-tests", "generated-tests.json");
    const generated = JSON.parse(await readFile(file, "utf8"));
    const selected = generated.tests?.filter((test) => test.id === args.testId) || [];
    if (!selected.length) throw new Error(`Generated test definition ${args.testId} is unavailable`);
    config.generatedTests = selected;
  }
  const result = await executeQualityRun({
    projectDir,
    config,
    profile: previous.profile,
    suiteNames: [previousTest.suite],
    log: args.json ? () => {} : log,
  });
  if (args.json) console.log(JSON.stringify(result, null, 2));
  else { printResult(result); log(`Replay run ID: ${result.runId}`); }
  return result.status === "passed" ? 0 : 1;
}

function commandList(log) {
  log("Suites:");
  for (const suite of SUITES) {
    const needs = suite.requires || "any surface";
    log(`  ${suite.name.padEnd(15)} ${suite.description} [${needs}]`);
  }
  return 0;
}

async function commandDoctor(args, log) {
  const projectDir = path.resolve(args.project);
  const problems = [];
  const notes = [];
  const warnings = [];

  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major > 22 || (major === 22 && minor >= 13)) notes.push(`node ${process.versions.node}`);
  else problems.push(`Node.js 22.13+ required (found ${process.versions.node})`);

  let chromiumPath = null;
  try {
    const playwright = await import("playwright");
    const { chromium } = playwright;
    chromiumPath = chromium.executablePath();
    if (await pathExists(chromiumPath)) notes.push(`chromium ${chromiumPath}`);
    else problems.push(`Chromium missing; run: npx playwright install chromium`);
    const configuredBrowsers = ["chromium", "firefox", "webkit"];
    for (const browserName of configuredBrowsers.filter((name) => name !== "chromium")) {
      const executable = playwright[browserName]?.executablePath?.();
      if (executable && await pathExists(executable)) notes.push(`${browserName} ${executable}`);
      else problems.push(`${browserName} missing; run: npx playwright install ${browserName}`);
    }
  } catch (error) {
    problems.push(`playwright not installed: ${error.message}`);
  }

  for (const dependency of ["@axe-core/playwright", "fast-check"]) {
    try {
      await import(dependency);
      notes.push(dependency);
    } catch {
      problems.push(`missing dependency: ${dependency}`);
    }
  }

  const configFile = await findConfigFile(projectDir);
  if (configFile) notes.push(`config ${configFile}`);
  else problems.push(`no .qualitylab.json in ${projectDir}; run: qualitylab init`);

  let config = null;
  if (configFile) config = await loadConfig(projectDir);
  if (config) {
    if (config.web?.baseURL) notes.push(`web ${config.web.baseURL}`);
    else if ((config.suites || []).some((name) => ["ui", "e2e", "accessibility"].includes(name))) {
      problems.push("web.baseURL is not set");
    }
    if (config.api?.baseURL) {
      notes.push(`api ${config.api.baseURL}`);
      if (looksLikeApiDocumentationUrl(config.api.baseURL)) warnings.push("api.baseURL appears to point to Swagger/OpenAPI documentation; configure the API origin/base and keep documentation in api.openapi or api.bestPractices.documentationPaths");
    }
    const profiles = authenticationProfiles(config.auth || {});
    if (profiles.length) notes.push(`authentication identities ${profiles.map((profile) => profile.name).join(", ")}`);
    for (const name of authEnvironmentNames(config.auth || {})) {
      if (process.env[name]) notes.push(`credential environment ${name}`);
      else problems.push(`missing credential environment variable ${name}`);
    }
    const localReferences = [];
    const visitCredentialReferences = (value) => {
      if (Array.isArray(value)) return value.forEach(visitCredentialReferences);
      if (!value || typeof value !== "object") return;
      if (Object.keys(value).length === 1 && typeof value.secret === "string") localReferences.push(value.secret);
      else Object.values(value).forEach(visitCredentialReferences);
    };
    visitCredentialReferences(config.auth || {});
    for (const reference of [...new Set(localReferences)]) {
      try {
        await resolveCredentialReference({ secret: reference }, { projectDir, label: "local test credential" });
        notes.push(`local credential reference ${reference}`);
      } catch (error) { problems.push(error.message); }
    }
    for (const [name, settings] of Object.entries(config.adapters || {})) {
      const commands = Array.isArray(settings?.command)
        ? [{ argv: settings.command, cwd: settings.cwd }]
        : (settings?.commands || []).map((command) => Array.isArray(command) ? { argv: command, cwd: settings.cwd } : command).filter((command) => Array.isArray(command?.argv));
      for (const command of commands) {
        const argv = command.argv;
        if (!argv.length) {
          problems.push(`adapter ${name} has an empty command`);
          continue;
        }
        const cwd = path.resolve(projectDir, command.cwd || ".");
        if (await executableExists(argv[0], { cwd })) notes.push(`adapter ${name} executable ${argv[0]}`);
        else problems.push(`adapter ${name} executable not found: ${argv[0]}`);
      }
    }
    const generationIssue = (message) => {
      if (config.generation?.required === true) problems.push(message);
      else warnings.push(`${message}; deterministic fallback remains available`);
    };
    if (config.generation?.provider === "codex") {
      const readiness = await probeCodexGeneration(config.generation.codex || {}, { cwd: projectDir });
      if (readiness.version) notes.push(readiness.version);
      if (readiness.authenticated) notes.push("codex authenticated");
      if (readiness.ready) notes.push(`codex generation probe (${readiness.selectedModel || "CLI default"})`);
      const codexFailure = readiness.ready
        ? null
        : readiness.stage === "generation"
          ? `codex is authenticated but cannot generate with the available models: ${readiness.diagnostic}`
          : readiness.diagnostic;
      if (codexFailure) {
        const detected = await detectAlternativeHarnesses(config);
        const available = detected.filter((item) => item.available);
        for (const harness of available) notes.push(`alternative harness ${harness.name} ${harness.version || "available"}`);
        const approved = config.generation.selection?.permissionGranted === true
          ? available.find((item) => item.id === config.generation.selection.selected)
          : null;
        if (!available.length) {
          generationIssue(`${codexFailure}; no alternative harness was detected`);
        } else if (approved) {
          try {
            const probe = await probeAlternativeHarness(approved.id, config, projectDir);
            if (probe.ready) {
              notes.push(`${approved.id} generation probe (previously approved fallback)`);
              warnings.push(`${codexFailure}; agentic runs will try operator-approved ${approved.id} next`);
            } else {
              generationIssue(`${approved.id} is approved but its generation probe failed: ${(probe.stderr || probe.stdout || `exit ${probe.code}`).slice(-1000)}`);
            }
          } catch (error) {
            generationIssue(`${approved.id} is approved but unavailable: ${error.message}`);
          }
        } else if (process.stdin.isTTY && process.stdout.isTTY && !args.nonInteractive) {
          const selection = await withTerminalInteraction(log, (interaction) => selectGenerationHarness({
            projectDir,
            config,
            harnesses: detected,
            codexDiagnostic: codexFailure,
            interaction,
          }));
          if (selection.selected) {
            try {
              const probe = await probeAlternativeHarness(selection.selected, config, projectDir);
              if (probe.ready) {
                notes.push(`${selection.selected} generation probe (operator approved fallback)`);
                warnings.push(`${codexFailure}; agentic runs will try operator-approved ${selection.selected} next`);
              } else {
                generationIssue(`${selection.selected} was approved but its generation probe failed: ${(probe.stderr || probe.stdout || `exit ${probe.code}`).slice(-1000)}`);
              }
            } catch (error) {
              generationIssue(`${selection.selected} was approved but is unavailable: ${error.message}`);
            }
          } else {
            generationIssue(`${codexFailure}; the operator did not approve an alternative harness`);
          }
        } else {
          warnings.push(`${codexFailure}; detected ${available.map((item) => item.id).join(", ")}, but non-interactive doctor cannot grant permission`);
          generationIssue("rerun qualitylab doctor in an interactive terminal to choose and approve an alternative generation harness");
        }
      }
    } else if (["opencode", "claude", "pi"].includes(config.generation?.provider)) {
      const provider = config.generation.provider;
      if (config.generation.selection?.selected !== provider || config.generation.selection?.permissionGranted !== true) {
        generationIssue(`${provider} is selected without a recorded operator approval; rerun qualitylab doctor interactively`);
      } else {
        try {
          const probe = await probeAlternativeHarness(provider, config, projectDir);
          if (probe.ready) notes.push(`${provider} generation probe (operator approved)`);
          else generationIssue(`${provider} generation probe failed: ${(probe.stderr || probe.stdout || `exit ${probe.code}`).slice(-1000)}`);
        } catch (error) {
          generationIssue(`${provider} unavailable: ${error.message}`);
        }
      }
    } else if (config.generation?.provider === "command") {
      const settings = config.generation.command || {};
      if (!Array.isArray(settings.argv) || !settings.argv.length) {
        generationIssue("generation.command.argv is not configured");
      } else {
        notes.push(`external generation harness ${settings.name || settings.argv[0]}`);
        if (Array.isArray(settings.healthcheckArgv) && settings.healthcheckArgv.length) {
          try {
            const health = await runCommand(settings.healthcheckArgv, { cwd: projectDir, timeoutMs: 30000, maxOutput: 20000 });
            if (health.code === 0) notes.push("external generation harness healthcheck");
            else generationIssue(`external generation harness healthcheck exited ${health.code}: ${(health.stderr || health.stdout).slice(-500)}`);
          } catch (error) {
            generationIssue(`external generation harness healthcheck failed: ${error.message}`);
          }
        } else {
          warnings.push("external generation harness has no healthcheckArgv; the full protocol will be validated during generation");
        }
      }
    }
  }

  try {
    const store = new QualityStore(defaultDatabasePath(projectDir));
    notes.push(`sqlite ${store.file}`);
    store.close();
  } catch (error) {
    problems.push(`sqlite unavailable: ${error.message}`);
  }

  const manifest = await readManifest(projectDir);
  if (manifest) notes.push(`manifest ${manifest.surfaces.join(", ") || "no surfaces"}`);
  else problems.push("no manifest yet; run: qualitylab discover");

  if (config) notes.push(`reports ${resolveReportDir(projectDir, config)}`);

  log("QualityLab doctor");
  for (const note of notes) log(`  ok   ${note}`);
  for (const warning of warnings) log(`  WARN ${warning}`);
  for (const problem of problems) log(`  FAIL ${problem}`);
  return problems.length ? 1 : 0;
}

export async function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }

  const command = args._[0] || (args.help ? null : "help");
  const log = (...parts) => console.log(...parts);

  if (!command || args.help || command === "help") {
    console.log(HELP);
    return command || args.help ? 0 : 2;
  }

  try {
    if (args.resumeCheckpoint && command !== "ontology-discover") throw new Error("Resume requires ontology-discover");
    if (args.semanticCodex && !args.semanticPolicy) throw new Error("--semantic-codex requires --semantic-discovery");
    if (args.semanticPolicy && command !== "ontology-discover" && command !== "run" && !(command === "discover" && args.runtime)) throw new Error("--semantic-discovery requires run or discover --runtime");
    if (args.ontology && command !== "run" && !(command === "discover" && args.runtime)) throw new Error("--ontology requires run or discover --runtime");
    switch (command) {
      case "init":
        return await commandInit(args, log);
      case "discover":
        return await commandDiscover(args, log);
      case "run":
        return await commandRun(args, log);
      case "attack":
        return await commandAttack(args, log);
      case "serve":
        return await commandServe(args, log);
      case "runs":
        return commandRuns(args, log);
      case "show":
        return commandShow(args, log);
      case "ontology-discover": {
        if (!args.semanticPolicy || args.semanticCodex) throw new Error("Frozen discovery requires a scoped policy and local inference");
        const { discoverFrozen } = await import("./semantic/discovery/index.js");
        const attempt = await discoverFrozen(args.project, args.runId, args.semanticPolicy, args.resumeCheckpoint);
        if (args.json) console.log(JSON.stringify(attempt, null, 2));
        else log(attempt.status === "completed" ? "Domain graph saved in " + attempt.directory : "Blocked at " + attempt.stage);
        return attempt.status === "completed" ? 0 : 1;
      }
      case "ontology": {
        const { buildSemanticSnapshot } = await import("./semantic/bridge.js");
        const snapshot = await buildSemanticSnapshot(args.project, args.runId);
        if (args.json) console.log(JSON.stringify(snapshot, null, 2));
        else log(`Semantic snapshot: ${snapshot.directory} (${snapshot.recordCount} records, ${snapshot.relationshipCount} relationships)`);
        return 0;
      }
      case "baseline": {
        const { snapshotBaseline } = await import("./semantic/baseline.js");
        const snapshot = await snapshotBaseline(args.project, args.runId);
        if (args.json) console.log(JSON.stringify(snapshot, null, 2));
        else log(`Baseline: ${snapshot.file} (evidence complete: ${snapshot.evidenceComplete})`);
        return 0;
      }
      case "replay":
        return await commandReplay(args, log);
      case "list":
        return commandList(log);
      case "doctor":
        return await commandDoctor(args, log);
      case "questions":
        return await commandQuestions(args, log);
      default:
        console.error(`Unknown command: ${command}\n`);
        console.log(HELP);
        return 2;
    }
  } catch (error) {
    console.error(`Error: ${error.message}`);
    return 1;
  }
}
