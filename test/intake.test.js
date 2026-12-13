import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DEFAULT_CONFIG } from "../src/config.js";
import {
  applyIntakeAnswers,
  buildIntakeQuestions,
  buildIntakeRecord,
  intakeMarkdown,
  recommendTestPlan,
} from "../src/intake.js";

test("intake interviews the operator before discovery and recommends only supported candidate layers", () => {
  const config = structuredClone(DEFAULT_CONFIG);
  config.web.baseURL = "https://example.test";
  const questions = buildIntakeQuestions({ projectDir: "/quality/project", config });
  assert.equal(questions.some((question) => question.id === "QLI-TARGET"), false);
  for (const id of ["QLI-ENVIRONMENT", "QLI-SOURCE", "QLI-SCOPE", "QLI-REQUIREMENTS", "QLI-IDENTITIES", "QLI-DATA", "QLI-CONSTRAINTS"]) {
    assert.ok(questions.some((question) => question.id === id), `${id} should be asked`);
  }

  const answers = {
    environment: "staging, owned by the application team",
    sourceAccess: "black-box; source is not available",
    authorizationScope: "example.test, read-only anonymous workflows",
  };
  applyIntakeAnswers(config, answers);
  const intake = buildIntakeRecord({ projectDir: "/quality/project", config, questions, answers: config.intake.answers });
  const recommendation = recommendTestPlan(intake);
  assert.equal(intake.sourceMode, "black-box");
  assert.equal(recommendation.status, "ready-for-discovery");
  assert.ok(recommendation.candidateSuites.includes("e2e"));
  assert.ok(recommendation.candidateSuites.includes("accessibility"));
  assert.equal(recommendation.candidateSuites.includes("mutation"), false);
  assert.equal(config.safety.allowDataMutation, false, "interview prose must not grant mutation authority");
  assert.match(intakeMarkdown(intake, recommendation), /preliminary test recommendation/i);
});

test("intake can configure a typed API target but rejects non-HTTP protocols", () => {
  const config = structuredClone(DEFAULT_CONFIG);
  applyIntakeAnswers(config, { target: "api: https://api.example.test/v1" });
  assert.equal(config.api.baseURL, "https://api.example.test/v1");
  assert.throws(() => applyIntakeAnswers(structuredClone(DEFAULT_CONFIG), { target: { type: "api", url: "ftp://example.test" } }), /must use http or https/);
});

test("intake exposes unresolved required context for fail-closed execution", () => {
  const config = structuredClone(DEFAULT_CONFIG);
  const questions = buildIntakeQuestions({ projectDir: "/quality/project", config });
  const intake = buildIntakeRecord({ projectDir: "/quality/project", config, questions, answers: {} });
  const recommendation = recommendTestPlan(intake);
  assert.deepEqual(new Set(intake.unresolvedRequired), new Set(["QLI-TARGET", "QLI-ENVIRONMENT", "QLI-SOURCE", "QLI-SCOPE"]));
  assert.equal(recommendation.status, "needs-input");
  assert.equal(recommendation.candidateSuites.includes("ui"), false);
  assert.equal(recommendation.candidateSuites.includes("api"), false);
});

test("an imported requirement document satisfies the intake requirement question", async () => {
  const projectDir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-intake-requirements-"));
  try {
    const directory = path.join(projectDir, "docs", "qualitylab-requirements");
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "requirements.md"), "| ID | Functional requirement |\n| --- | --- |\n| REQ-1 | The page loads. |\n");
    const config = structuredClone(DEFAULT_CONFIG);
    const questions = buildIntakeQuestions({ projectDir, config });
    assert.equal(questions.some((question) => question.id === "QLI-REQUIREMENTS"), false);
    const intake = buildIntakeRecord({ projectDir, config, questions, answers: {} });
    assert.deepEqual(intake.requirementInputs, ["docs/qualitylab-requirements/requirements.md"]);
    assert.match(recommendTestPlan(intake).rationale.join(" "), /Imported requirements/);
  } finally {
    await rm(projectDir, { recursive: true, force: true });
  }
});

test("intake run artifacts retain the full agent transcript after all questions are answered", () => {
  const config = structuredClone(DEFAULT_CONFIG);
  config.web.baseURL = "https://example.test";
  config.intake.answers.environment = "staging";
  config.intake.interview = {
    version: 1,
    agent: "intake",
    status: "completed",
    startedAt: "2026-12-12T10:00:00.000Z",
    completedAt: "2026-12-12T10:01:00.000Z",
    entries: [{
      sequence: 1,
      id: "QLI-ENVIRONMENT",
      answerKey: "environment",
      phase: "intake",
      type: "text",
      required: true,
      question: "Where is the application hosted?",
      reason: "Environment context is required.",
      answer: "staging",
      source: "operator",
      answeredAt: "2026-12-12T10:00:10.000Z",
    }],
  };
  const intake = buildIntakeRecord({ projectDir: "/quality/project", config, questions: [], answers: config.intake.answers });
  assert.equal(intake.interview.entries[0].answer, "staging");
  assert.match(intakeMarkdown(intake, recommendTestPlan(intake)), /QLI-ENVIRONMENT.*staging/);
});
