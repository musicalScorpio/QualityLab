import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { getManifest } from "./manifest.js";
import { buildApplicationModel } from "./intelligence.js";
import { RunContext, sanitizeObject } from "./run-context.js";
import { runQuality } from "./runner.js";
import { QualityStore, defaultDatabasePath } from "./store.js";
import { buildTestPlan } from "./plan.js";
import { assertTargetSafety } from "./safety.js";
import { codexFunctionalSuites, generatedScenarioKey, generateTests, persistGeneratedTests } from "./generator.js";
import { classifyFailure, issueKey, statusOf, summarize, writeReport } from "./report.js";
import { attachClarifications, buildClarificationQuestions, clarificationMarkdown } from "./clarifications.js";
import { evaluateGoldenSets } from "./evaluation.js";
import { reasoningMarkdown, suitesForProfile } from "./reasoning.js";
import { runCommand } from "./tools/command.js";
import { sha256 } from "./tools/hash.js";
import { artifactReferences, writeHandoff } from "./handoff.js";
import { applyIntakeAnswers, buildIntakeQuestions, buildIntakeRecord, intakeMarkdown, recommendTestPlan } from "./intake.js";
import { discoverRuntimeApplication } from "./runtime-discovery.js";
import { browserIdentityNames } from "./auth.js";
import { buildCoverageSummary, evaluateCoverageGates } from "./coverage.js";
import { writeDiscoverySummary } from "./discovery-summary.js";

async function sourceRevision(projectDir) {
  try {
    const result = await runCommand(["git", "rev-parse", "HEAD"], { cwd: projectDir, timeoutMs: 10000, maxOutput: 1000 });
    return result.code === 0 ? result.stdout.trim() || null : null;
  } catch { return null; }
}

function version() {
  try { return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version; }
  catch { return "unknown"; }
}

function severityPoints(severity) {
  return { critical: 1000, high: 500, medium: 200, low: 50 }[severity] || 50;
}

function findingFrom(suite, check, testId) {
  const severity = check.severity || (suite === "security" ? "high" : "medium");
  const classification = classifyFailure(suite, check);
  const confirmed = classification === "confirmed-product-issue";
  return {
    fingerprint: sha256(issueKey(suite, check)),
    severity,
    confidence: confirmed ? "medium" : "informational",
    status: confirmed ? "detected" : classification,
    suite,
    testId,
    title: check.name,
    description: check.detail || "Automated test failed",
    reproduction: { command: `qualitylab replay --run RUN_ID --test ${testId}` },
    evidence: check.evidence || [],
    points: confirmed ? severityPoints(severity) : 0,
  };
}

function observationFor(result, model, generatedTests, iteration) {
  const checks = result.suites.flatMap((suite) => suite.checks.map((check) => ({ ...check, suite: suite.name })));
  const candidates = checks.filter((check) => check.status === "failed" &&
    ["confirmed-product-issue", "generated-candidate"].includes(classifyFailure(check.suite, check)));
  const failures = [...new Map(candidates.map((check) => [issueKey(check.suite, check), {
    suite: check.suite, name: check.name, status: check.status, detail: check.detail,
  }])).values()].slice(0, 100);
  const observedTests = new Set(checks.filter((check) => check.status === "passed" || check.executionMetrics?.assertionsExecuted > 0).map((check) => check.testId));
  const covered = new Set(generatedTests.filter((test) => observedTests.has(test.id)).flatMap((test) => test.requirement_ids || []));
  const uncoveredRequirementIds = (model.requirements?.acceptanceCriteria || [])
    .map((criterion) => criterion.id)
    .filter((id) => !covered.has(id))
    .slice(0, 500);
  const coveredPaths = new Set(generatedTests.map((test) => test.kind === "browser" ? test.path : test.request?.path).filter(Boolean));
  const discoveredScreens = (model.web?.screens || []).map((screen) => screen.resolvedPath || screen.path);
  return {
    iteration,
    priorStatus: result.status,
    failures,
    uncoveredRequirementIds,
    discoveredScreens,
    uncoveredScreenPaths: discoveredScreens.filter((screen) => !coveredPaths.has(screen)),
    priorGeneratedTestIds: generatedTests.map((test) => test.id),
  };
}

function mergeResults(base, followup, iteration) {
  const suites = [
    ...base.suites,
    ...followup.suites.map((suite) => ({ ...suite, name: `${suite.name}-agentic-${iteration}` })),
  ];
  return {
    ...base,
    finishedAt: followup.finishedAt,
    durationMs: base.durationMs + followup.durationMs,
    suites,
    status: statusOf(suites),
    summary: summarize(suites),
  };
}

function messages(items = []) {
  return items.map((item) => {
    if (typeof item === "string") return item;
    return item?.message || item?.id || JSON.stringify(item);
  }).filter(Boolean);
}

function signInVisibilityChecks(discovery, execution) {
  const profiles = new Map();
  for (const profile of [...(discovery?.profiles || []), ...(execution?.profiles || [])]) {
    if (profile.signInControl) profiles.set(profile.identity, profile);
  }
  return [...profiles.values()].map(({ identity, signInControl }) => ({
    name: `Sign in control disappears after login (${identity})`,
    status: signInControl.status,
    detail: signInControl.detail,
    identity,
    expectedResult: "The Sign in control is hidden when returning to the same page signed in.",
    stepsToReproduce: [
      "Open the app entry page signed out and confirm the Sign in control is visible.",
      `Sign in as the configured ${identity} test identity.`,
      "Reopen the entry page in the same browser session and check the Sign in control.",
    ],
    evidence: [signInControl.before, signInControl.after].filter(Boolean),
  }));
}

export async function executeQualityRun({ projectDir, config, profile = "standard", suiteNames = null, discoveryOnly = false, semanticDiscovery = null, refresh = true, log = () => {}, onCreated = null, onIntakeQuestions = null, onQuestions = null, prepareGeneration = null }) {
  const root = path.resolve(projectDir);
  const effectiveConfig = structuredClone(config);
  if (!discoveryOnly && effectiveConfig.generation?.required && (effectiveConfig.generation.provider || "codex") === "codex") {
    const explicit = Boolean(suiteNames?.length);
    const requested = explicit ? suiteNames : suitesForProfile(profile, effectiveConfig);
    suiteNames = codexFunctionalSuites(requested, { explicit });
    log(`Codex functional suites: ${suiteNames.join(", ")}`);
  }
  const intakeQuestions = buildIntakeQuestions({ projectDir: root, config: effectiveConfig });
  let intakeAnswers = { ...(effectiveConfig.intake?.answers || {}) };
  if (intakeQuestions.length && onIntakeQuestions) {
    const supplied = await onIntakeQuestions(intakeQuestions);
    if (supplied && typeof supplied === "object") intakeAnswers = { ...intakeAnswers, ...supplied };
  }
  applyIntakeAnswers(effectiveConfig, intakeAnswers);
  intakeAnswers = effectiveConfig.intake.answers;
  const intake = buildIntakeRecord({ projectDir: root, config: effectiveConfig, questions: intakeQuestions, answers: intakeAnswers });
  const preliminaryRecommendation = recommendTestPlan(intake);
  const store = new QualityStore(defaultDatabasePath(root));
  const projectId = store.ensureProject({ name: effectiveConfig.name || path.basename(root), root });
  const targetURL = effectiveConfig.web?.baseURL || effectiveConfig.api?.baseURL || null;
  const targetId = store.ensureTarget(projectId, targetURL);
  const seed = randomInt(1, 2_147_483_647);
  const runId = store.createRun({
    projectId,
    targetId,
    profile: discoveryOnly ? "discovery" : profile,
    sourceRoot: root,
    sourceRevision: await sourceRevision(root),
    seed,
    version: version(),
    configHash: sha256(effectiveConfig),
    config: sanitizeObject(effectiveConfig),
  });
  const run = new RunContext({ projectDir: root, runId, store, consoleLog: log });
  run.seed = seed;
  onCreated?.({ runId, database: store.file, runDir: run.runDir });
  effectiveConfig.report = { ...(effectiveConfig.report || {}), dir: path.relative(root, path.join(run.runDir, "reports")) };
  run.writeJson("run.json", { runId, profile, mode: discoveryOnly ? "discovery" : "test", targetURL, sourceRoot: root, seed, intakeStatus: preliminaryRecommendation.status, startedAt: new Date().toISOString() }, "run-metadata");
  run.event({ phase: "CREATED", event: "run_created", message: `run ${runId}`, data: { profile, targetURL, seed } });
  store.updateRun(runId, { status: "running" });

  let activePhase = null;
  const beginPhase = (name, detail = null) => {
    if (activePhase) throw new Error(`Cannot begin ${name}; ${activePhase.name} is still active`);
    activePhase = { id: run.beginPhase(name, detail), name };
  };
  const finishPhase = (status, detail = null) => {
    if (!activePhase) throw new Error("Cannot finish a phase when no phase is active");
    run.finishPhase(activePhase.id, activePhase.name, status, detail);
    activePhase = null;
  };
  try {
    beginPhase("INTAKE");
    run.writeJson("intake/intake-record.json", intake, "intake-record");
    run.writeJson("intake/preliminary-test-recommendation.json", preliminaryRecommendation, "preliminary-test-recommendation");
    run.writeText("intake/preliminary-test-recommendation.md", intakeMarkdown(intake, preliminaryRecommendation), "preliminary-test-recommendation", "text/markdown");
    const intakeBlocked = effectiveConfig.intake?.requireAnswers === true && intake.unresolvedRequired.length > 0;
    writeHandoff(run, {
      run_id: runId,
      phase: "INTAKE",
      from_role: "intake",
      to_role: "discovery",
      status: intakeBlocked ? "blocked" : "ready",
      artifacts: artifactReferences(run, [
        { type: "intake-record", path: "intake/intake-record.json" },
        { type: "preliminary-test-recommendation", path: "intake/preliminary-test-recommendation.json" },
      ]),
      assumptions: intake.sourceMode === "verification-required" ? ["Source availability requires discovery verification."] : [],
      blockers: intakeBlocked ? intake.unresolvedRequired : [],
      gaps: preliminaryRecommendation.gaps,
      quality_gates: [{
        name: "required intake context",
        status: intakeBlocked ? "failed" : intake.unresolvedRequired.length ? "not-applicable" : "passed",
        detail: intake.unresolvedRequired.length ? `${intake.unresolvedRequired.length} required answer(s) unresolved` : "Required intake context supplied",
      }],
    });
    if (intakeBlocked) {
      finishPhase("failed", { unresolvedRequired: intake.unresolvedRequired, recommendation: preliminaryRecommendation.status });
      throw new Error(`Required intake answers are missing: ${intake.unresolvedRequired.join(", ")}. See intake/preliminary-test-recommendation.md in the run directory.`);
    }
    finishPhase("passed", { questions: intakeQuestions.length, unresolvedRequired: intake.unresolvedRequired, sourceMode: intake.sourceMode, candidateSuites: preliminaryRecommendation.candidateSuites });

    beginPhase("DISCOVERING_RUNTIME");
    const manifest = await getManifest(root, effectiveConfig, { refresh });
    let runtimeDiscovery = { graph: null, checks: [], authentication: null };
    try {
      runtimeDiscovery = await discoverRuntimeApplication({ projectDir: root, config: effectiveConfig, manifest, runContext: run, discoveryOnly, log });
      manifest.authentication = runtimeDiscovery.authentication;
    } catch (error) {
      if (discoveryOnly || browserIdentityNames(effectiveConfig.auth || {}).length) throw error;
      manifest.warnings ||= [];
      manifest.warnings.push(`Runtime browser discovery was unavailable: ${error.message}`);
      run.event({ phase: "DISCOVERING_RUNTIME", level: "warn", event: "runtime_discovery_unavailable", message: error.message });
    }
    run.writeJson("application-manifest.json", manifest, "application-manifest");
    finishPhase("passed", { surfaces: manifest.surfaces, screens: manifest.web?.screens?.length || 0, operations: manifest.api?.operations?.length || 0, runtimePages: runtimeDiscovery.graph?.coverage?.pages || 0, authentication: runtimeDiscovery.authentication });

    beginPhase("MODELING_APPLICATION");
    let model = await buildApplicationModel(root, manifest);
    const questions = buildClarificationQuestions(model, effectiveConfig);
    let clarificationAnswers = { ...(effectiveConfig.clarifications?.answers || {}) };
    if (questions.length) {
      run.event({ phase: "MODELING_APPLICATION", event: "clarification_requested", message: `${questions.length} clarification question(s)`, data: { questions } });
      const supplied = onQuestions ? await onQuestions(questions) : null;
      if (supplied && typeof supplied === "object") clarificationAnswers = { ...clarificationAnswers, ...supplied };
    }
    effectiveConfig.clarifications = { ...(effectiveConfig.clarifications || {}), answers: clarificationAnswers };
    model = attachClarifications(model, questions, clarificationAnswers);
    run.writeJson("clarifications/questions.json", model.clarifications, "clarification-questions");
    run.writeText("clarifications/questions.md", clarificationMarkdown(questions, clarificationAnswers), "clarification-questions");
    if (!discoveryOnly && effectiveConfig.clarifications?.requireAnswers === true && model.clarifications.unresolvedRequired.length) {
      throw new Error(`Required clarification answers are missing: ${model.clarifications.unresolvedRequired.join(", ")}. See clarifications/questions.md in the run directory.`);
    }
    store.saveApplicationModel(runId, model);
    run.writeJson("application-model.json", model, "application-model");
    const discoveryReport = writeDiscoverySummary(run, manifest, model, runtimeDiscovery);
    writeHandoff(run, {
      run_id: runId,
      phase: "MODELING_APPLICATION",
      from_role: "discovery",
      to_role: "strategist",
      status: "ready",
      artifacts: artifactReferences(run, [
        { type: "application-manifest", path: "application-manifest.json" },
        { type: "application-model", path: "application-model.json" },
        { type: "clarification-questions", path: "clarifications/questions.json" },
        { type: "discovery-report", path: "reports/discovery.md" },
      ]),
      assumptions: messages(model.assumptions),
      blockers: messages(model.clarifications.unresolvedRequired),
      gaps: messages(model.gaps),
      quality_gates: [{ name: "application model persisted", status: "passed", detail: `${model.sourceInventory.sourceFiles} source files indexed` }],
    });
    finishPhase("passed", { risks: model.risks.length, sourceFiles: model.sourceInventory.sourceFiles, clarificationQuestions: questions.length, unresolvedRequired: model.clarifications.unresolvedRequired.length });

    let shadow;
    if (semanticDiscovery) {
      try {
        const { discoverDomain } = await import("./semantic/discovery/index.js");
        const { readRegisteredArtifact } = await import("./semantic/artifacts.js");
        const active = { root, db: store.db, run: { run_id: runId } };
        const initial = await readRegisteredArtifact(active, "application-model.json", "application-model");
        const inventory = await readRegisteredArtifact(active, "application-manifest.json", "application-manifest");
        shadow = await discoverDomain({
          root, runId, policyFile: semanticDiscovery.policyFile, provider: semanticDiscovery.provider,
          model: JSON.parse(initial.bytes), manifest: JSON.parse(inventory.bytes),
          artifactHashes: { model: initial.sha256, manifest: inventory.sha256 },
        });
      } catch {
        shadow = { status: "blocked", stage: "snapshot" };
      }
    }
    if (discoveryOnly) {
      beginPhase("REPORTING");
      const { summary, reportFile } = discoveryReport;
      run.writeJson("summary.json", summary, "run-summary");
      store.updateRun(runId, { status: "passed", summary, finished: true });
      finishPhase("passed", summary);
      return { ...summary, ...(shadow && { semanticDiscovery: shadow }), runId, runDir: run.runDir, database: store.file, reportFile };
    }

    beginPhase("PLANNING_TESTS");
    const plan = buildTestPlan(model, { profile, suites: suiteNames, config: effectiveConfig });
    assertTargetSafety(effectiveConfig, plan.suites);
    store.saveTestPlan(runId, plan);
    run.writeJson("reasoning/decision-record.json", plan.reasoning, "reasoning-decision");
    run.writeText("reasoning/decision-record.md", reasoningMarkdown(plan.reasoning), "reasoning-decision", "text/markdown");
    run.writeJson("test-plan.json", plan, "test-plan");
    writeHandoff(run, {
      run_id: runId,
      phase: "PLANNING_TESTS",
      from_role: "strategist",
      to_role: "generator",
      status: "ready",
      artifacts: artifactReferences(run, [
        { type: "reasoning-decision", path: "reasoning/decision-record.json" },
        { type: "test-plan", path: "test-plan.json" },
      ]),
      assumptions: [],
      blockers: [],
      gaps: messages(plan.reasoning.gaps),
      quality_gates: [{ name: "target and suite safety", status: "passed", detail: `${plan.suites.length} suites selected` }],
    });
    finishPhase("passed", { suites: plan.suites, cases: plan.cases.length, notApplicable: plan.notApplicableSuites, reasoningAgent: plan.reasoning.agent, gaps: plan.reasoning.gaps.length });

    beginPhase("GENERATING_TESTS");
    await prepareGeneration?.(effectiveConfig);
    const generated = await generateTests({ config: effectiveConfig, projectDir: root, runContext: run, model, plan });
    const generatedHistory = [...generated.tests];
    if (generated.tests.length) {
      effectiveConfig.generatedTests = generated.tests;
      if (!plan.suites.includes("generated")) plan.suites.push("generated");
      plan.cases.push(...generated.tests.map((test) => ({ testId: test.id, suite: "generated", title: test.title, generated: true, status: "planned", metadata: { objective: test.objective, riskIds: test.risk_ids, requirementIds: test.requirement_ids } })));
      store.saveTestPlan(runId, plan);
      run.writeJson("test-plan.json", plan, "test-plan");
    }
    writeHandoff(run, {
      run_id: runId,
      phase: "GENERATING_TESTS",
      from_role: "generator",
      to_role: "executor",
      status: "ready",
      artifacts: artifactReferences(run, [{ type: "test-plan", path: "test-plan.json" }]),
      assumptions: [],
      blockers: [],
      gaps: messages(generated.notes),
      quality_gates: [{ name: "generated test validation", status: "passed", detail: `${generated.tests.length} generated tests accepted from ${generated.provider}` }],
    });
    finishPhase("passed", { provider: generated.provider, generatedTests: generated.tests.length, notes: generated.notes });

    beginPhase("EXECUTING", { suites: plan.suites });
    effectiveConfig.runPlan = plan;
    let result = await runQuality({ projectDir: root, config: effectiveConfig, manifest, suiteNames: plan.suites, log, runContext: run });
    model.web = manifest.web;
    plan.coverageTargets.screens = manifest.web?.screens?.length || 0;
    store.saveApplicationModel(runId, model);
    run.writeJson("application-model.json", model, "application-model");
    const agenticDecisions = [];
    const generationActive = generated.provider !== "none" && generated.available !== false;
    const maxIterations = effectiveConfig.agentic?.enabled !== false && generationActive
      ? Math.max(0, Math.min(Number(effectiveConfig.agentic?.maxIterations ?? 1), 10))
      : 0;
    const scenarioKey = (test) => generatedScenarioKey(test, effectiveConfig.auth?.defaultIdentity);
    const signatures = new Set(generatedHistory.map(scenarioKey));
    const reviewedGaps = new Set();
    for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
      const observations = observationFor(result, model, generatedHistory, iteration);
      if (!observations.failures.length && !observations.uncoveredRequirementIds.length) {
        agenticDecisions.push({ iteration, action: "stop", reason: "No product-facing failures or uncovered acceptance criteria remain" });
        break;
      }
      const gapKey = sha256({
        failures: observations.failures.map((failure) => failure.detail).sort(),
        requirements: observations.uncoveredRequirementIds.toSorted(),
      });
      if (reviewedGaps.has(gapKey)) {
        agenticDecisions.push({ iteration, action: "stop", reason: "No new product evidence or requirement gaps since the prior follow-up" });
        break;
      }
      reviewedGaps.add(gapKey);
      run.event({ phase: "EXECUTING", event: "agentic_iteration_started", message: `agentic iteration ${iteration}`, data: observations });
      const followup = await generateTests({ config: effectiveConfig, projectDir: root, runContext: run, model, plan, observations, iteration });
      const novel = followup.tests.filter((test) => {
        const signature = scenarioKey(test);
        if (signatures.has(signature)) return false;
        signatures.add(signature);
        return true;
      }).map((test) => ({ ...test, id: `QLG-A${iteration}-${test.id.replace(/^QLG-/, "")}` }));
      if (!novel.length) {
        agenticDecisions.push({ iteration, action: "stop", reason: `${followup.provider} produced no novel executable tests`, notes: followup.notes });
        run.event({ phase: "EXECUTING", event: "agentic_iteration_stopped", message: "no novel tests", data: { iteration } });
        break;
      }
      effectiveConfig.generatedTests = novel;
      generatedHistory.push(...novel);
      plan.cases.push(...novel.map((test) => ({ testId: test.id, suite: `generated-agentic-${iteration}`, title: test.title, generated: true, status: "planned", metadata: { objective: test.objective, riskIds: test.risk_ids, requirementIds: test.requirement_ids } })));
      store.saveTestPlan(runId, plan);
      run.writeJson("test-plan.json", plan, "test-plan");
      const followupResult = await runQuality({ projectDir: root, config: effectiveConfig, manifest, suiteNames: ["generated"], log, runContext: run });
      result = mergeResults(result, followupResult, iteration);
      agenticDecisions.push({ iteration, action: "execute", tests: novel.map((test) => test.id), status: followupResult.status, notes: followup.notes });
      run.event({ phase: "EXECUTING", event: "agentic_iteration_finished", message: `agentic iteration ${iteration}: ${followupResult.status}`, data: { tests: novel.length, status: followupResult.status } });
    }
    if (generationActive) {
      await persistGeneratedTests({ projectDir: root, runContext: run, tests: generatedHistory, config: effectiveConfig, provider: generated.provider, notes: agenticDecisions.flatMap((decision) => decision.notes || []), iterations: 1 + agenticDecisions.filter((decision) => decision.action === "execute").length });
    }
    const signInChecks = signInVisibilityChecks(runtimeDiscovery.authentication, result.execution.authentication);
    if (signInChecks.length) {
      const suite = { name: "browser-authentication", durationMs: 0, checks: signInChecks };
      suite.status = statusOf([suite]);
      result.suites.push(suite);
      result.status = statusOf(result.suites);
      result.summary = summarize(result.suites);
    }
    run.writeJson("agentic/decisions.json", agenticDecisions, "agentic-decisions");
    result.coverage = buildCoverageSummary({ result, manifest, model, config: effectiveConfig, generatedTests: generatedHistory });
    result.coverage.gate = evaluateCoverageGates(result.coverage, effectiveConfig.coverage || {});
    run.writeJson("coverage/coverage-summary.json", result.coverage, "coverage-summary");
    if (result.coverage.gate.enforced && result.coverage.gate.status === "failed") {
      const failed = result.coverage.gate.gates.filter((gate) => gate.status === "failed");
      result.suites.push({
        name: "coverage-gate",
        status: "failed",
        durationMs: 0,
        checks: failed.map((gate) => ({ name: `coverage ${gate.name}`, status: "failed", detail: `Observed ${gate.observed}; required ${gate.minimum}`, classification: "coverage-gap" })),
      });
      result.status = statusOf(result.suites);
      result.summary = summarize(result.suites);
    }
    result.files = await writeReport(result.reportDir, result);
    for (const suite of result.suites) {
      const perCheck = suite.checks.length ? Math.max(1, Math.floor(suite.durationMs / suite.checks.length)) : suite.durationMs;
      for (const check of suite.checks) {
        const testId = store.saveTestResult(runId, suite.name, check, perCheck);
        if (check.status === "failed") {
          const finding = findingFrom(suite.name, check, testId);
          const findingId = store.upsertFinding(runId, finding);
          run.event({ phase: "TRIAGING", suite: suite.name, testId, level: "error", event: "finding_detected", message: check.name, data: { findingId, severity: finding.severity, confidence: finding.confidence } });
        }
      }
    }
    writeHandoff(run, {
      run_id: runId,
      phase: "EXECUTING",
      from_role: "executor",
      to_role: "evaluator",
      status: "ready",
      artifacts: artifactReferences(run, [
        { type: "test-plan", path: "test-plan.json" },
        { type: "agentic-decisions", path: "agentic/decisions.json" },
        { type: "report-json", path: path.relative(run.runDir, result.files.jsonFile).split(path.sep).join("/") },
      ]),
      assumptions: [],
      blockers: [],
      gaps: [],
      quality_gates: [{ name: "execution evidence frozen", status: "passed", detail: `${Object.values(result.summary).reduce((total, count) => total + count, 0)} checks reached terminal status` }],
    });
    finishPhase(result.status === "failed" ? "failed" : "passed", result.summary);

    beginPhase("EVALUATING");
    const evaluation = await evaluateGoldenSets({ projectDir: root, config: effectiveConfig, result, runContext: run });
    result.evaluation = evaluation;
    if (evaluation.enabled && evaluation.status === "failed" && effectiveConfig.evaluation?.failBelowMinimum === true) result.status = "failed";
    if (evaluation.enabled) result.files = await writeReport(result.reportDir, result);
    const evaluationPhaseStatus = evaluation.enabled && evaluation.status === "failed" && effectiveConfig.evaluation?.failBelowMinimum === true
      ? "failed"
      : evaluation.enabled ? "passed" : "skipped";
    writeHandoff(run, {
      run_id: runId,
      phase: "EVALUATING",
      from_role: "evaluator",
      to_role: "reporter",
      status: "ready",
      artifacts: artifactReferences(run, [
        { type: "report-json", path: path.relative(run.runDir, result.files.jsonFile).split(path.sep).join("/") },
        { type: "holdout-evaluation-summary", path: "evaluations/evaluation-summary.json", optional: true },
      ]),
      assumptions: [],
      blockers: [],
      gaps: [],
      quality_gates: [{ name: "holdout isolation", status: evaluation.enabled ? "passed" : "not-applicable", detail: evaluation.enabled ? "Evaluation loaded only after execution" : "No holdout registry configured" }],
    });
    finishPhase(evaluationPhaseStatus, evaluation);

    beginPhase("REPORTING");
    for (const [type, file, contentType] of [
      ["report-json", result.files.jsonFile, "application/json"],
      ["report-markdown", result.files.mdFile, "text/markdown"],
      ["report-html", result.files.htmlFile, "text/html"],
      ["junit", result.files.junitFile, "application/xml"],
      ["sarif", result.files.sarifFile, "application/sarif+json"],
      ["human-readable-findings", result.files.humanFile, "text/markdown"],
      ["run-summary", result.files.summaryFile, "text/markdown"],
      ["passing-checks", result.files.passingLogFile, "text/plain"],
      ["failing-checks", result.files.failingLogFile, "text/plain"],
      ["defect-report", result.files.defectFile, "text/markdown"],
      ["defects-json", result.files.defectsJsonFile, "application/json"],
      ["playwright-journey-report", result.files.journeyFile, "text/markdown"],
    ]) {
      run.registerArtifact(file, type, contentType, "sanitized");
    }
    const findings = store.getFindings(runId);
    const summary = { ...result.summary, status: result.status, suites: result.suites.length, findings: findings.length, points: findings.reduce((total, item) => total + item.points, 0), evaluation: evaluation.enabled ? evaluation.summary : null };
    run.writeJson("summary.json", summary, "run-summary");
    store.updateRun(runId, { status: result.status, summary, finished: true });
    finishPhase("passed", summary);
    return { ...result, ...(shadow && { semanticDiscovery: shadow }), runId, database: store.file, runDir: run.runDir, discoveryReport: discoveryReport.reportFile, findings };
  } catch (error) {
    if (activePhase) finishPhase("failed", { error: error.message });
    run.event({ phase: "FAILED", level: "error", event: "run_failed", message: error.message });
    store.updateRun(runId, { status: "failed", error: error.message, finished: true });
    throw Object.assign(error, { runId, runDir: run.runDir, database: store.file });
  } finally {
    store.close();
  }
}
