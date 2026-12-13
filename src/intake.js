import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { applyWebTarget } from "./config.js";
import { intakeQuestion } from "./intake-questions.js";
import { hasAnswer, suppliedAnswers } from "./tools/answers.js";
import { markdownCell } from "./tools/markdown.js";

function addQuestion(questions, answers, question) {
  if (!hasAnswer(answers[question.answerKey])) questions.push(question);
}

function importedRequirementFiles(projectDir) {
  const directory = path.join(path.resolve(projectDir), "docs", "qualitylab-requirements");
  if (!existsSync(directory)) return [];
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(path.resolve(projectDir), path.join(directory, entry.name)).split(path.sep).join("/"))
      .sort();
  } catch {
    return [];
  }
}

export function buildIntakeQuestions({ projectDir, config }) {
  const answers = config.intake?.answers || {};
  const questions = [];
  const hasTarget = Boolean(config.web?.baseURL || config.api?.baseURL || hasAnswer(answers.target));
  const requirementFiles = importedRequirementFiles(projectDir);

  if (!hasTarget) addQuestion(questions, answers, intakeQuestion("QLI-TARGET", { projectDir }));
  addQuestion(questions, answers, intakeQuestion("QLI-ENVIRONMENT", { projectDir }));
  addQuestion(questions, answers, intakeQuestion("QLI-SOURCE", { projectDir }));
  addQuestion(questions, answers, intakeQuestion("QLI-SCOPE", { projectDir }));
  if (!requirementFiles.length) {
    addQuestion(questions, answers, intakeQuestion("QLI-REQUIREMENTS", { projectDir }));
  }
  if (!config.auth && !(config.authorization?.identities || []).length) {
    addQuestion(questions, answers, intakeQuestion("QLI-IDENTITIES", { projectDir }));
  }
  if (config.safety?.allowDataMutation !== true) {
    addQuestion(questions, answers, intakeQuestion("QLI-DATA", { projectDir }));
  }
  addQuestion(questions, answers, intakeQuestion("QLI-CONSTRAINTS", { projectDir }));
  return questions;
}

function targetAnswer(value) {
  if (!hasAnswer(value)) return null;
  if (value && typeof value === "object") return { type: value.type || "web", url: value.url };
  const text = String(value).trim();
  const typed = text.match(/^(web|api)\s*:\s*(https?:\/\/\S+)$/i);
  return typed ? { type: typed[1].toLowerCase(), url: typed[2] } : { type: "web", url: text };
}

export function applyIntakeAnswers(config, answers = {}) {
  config.intake = { ...(config.intake || {}), answers: { ...(config.intake?.answers || {}), ...suppliedAnswers(answers) } };
  const target = targetAnswer(config.intake.answers.target);
  if (target?.url) {
    if (target.type === "api") {
      const parsed = new URL(target.url);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error(`API target must use http or https: ${target.url}`);
      config.api.baseURL = parsed.toString().replace(/\/$/, "");
    }
    else applyWebTarget(config, target.url);
  }
  return config;
}

function sourceMode(value) {
  if (!hasAnswer(value)) return "verification-required";
  const text = String(value).toLowerCase();
  if (/black[ -]?box|no source|not available|unavailable|none/.test(text)) return "black-box";
  if (/source-assisted|available|accessible|repository|repo|project directory|yes/.test(text)) return "source-assisted";
  return "verification-required";
}

function unique(values) {
  return [...new Set(values)];
}

function affirmativeContext(value) {
  if (!hasAnswer(value)) return false;
  return !/^(?:no|none|not available|unavailable|anonymous only)\b/i.test(String(value).trim());
}

export function buildIntakeRecord({ projectDir, config, questions, answers }) {
  const cleanAnswers = suppliedAnswers(answers);
  const unresolvedRequired = questions.filter((question) => question.required && !hasAnswer(cleanAnswers[question.answerKey])).map((question) => question.id);
  return {
    version: 1,
    capturedAt: new Date().toISOString(),
    projectRoot: path.resolve(projectDir),
    configuredTargets: { web: config.web?.baseURL || null, api: config.api?.baseURL || null },
    requirementInputs: importedRequirementFiles(projectDir),
    configuredInputs: {
      authentication: Boolean(config.auth),
      authorizationIdentities: (config.authorization?.identities || []).length,
    },
    sourceMode: sourceMode(cleanAnswers.sourceAccess),
    questions,
    answers: cleanAnswers,
    interview: structuredClone(config.intake?.interview || null),
    unresolvedRequired,
    safety: {
      allowDataMutation: config.safety?.allowDataMutation === true,
      allowDestructive: config.safety?.allowDestructive === true,
      allowedHosts: config.safety?.allowedHosts || [],
      authorizationIsConfigurationOnly: true,
    },
  };
}

export function recommendTestPlan(intake) {
  const web = Boolean(intake.configuredTargets.web);
  const api = Boolean(intake.configuredTargets.api);
  const source = intake.sourceMode === "source-assisted";
  const answers = intake.answers || {};
  const suites = [];
  const rationale = [];
  if (web || api || source) suites.push("security", "reliability");
  if (web) {
    suites.push("ui", "e2e", "accessibility", "gherkin", "boundary", "compatibility", "adversarial", "performance");
    rationale.push("A configured web target supports black-box browser, WCAG, journey, boundary, compatibility, adversarial, and performance coverage.");
  }
  if (api) {
    suites.push("api", "api-best-practices", "api-boundary", "contract", "fuzzing", "adversarial", "performance");
    rationale.push("A configured API target supports operation, negative, boundary, contract, governance, fuzz, and adversarial coverage.");
  }
  if (source) {
    suites.push("static", "unit", "component", "integration", "regression", "mutation", "data");
    rationale.push("Reported source access makes source-native and mutation coverage candidates, pending discovery of actual files and adapters.");
  } else if (intake.sourceMode === "black-box") {
    rationale.push("Source-native and mutation suites are excluded from the preliminary recommendation because the run was declared black-box.");
  } else {
    rationale.push("Source-native suites remain conditional until discovery verifies source access.");
  }
  if (affirmativeContext(answers.identities) || intake.configuredInputs.authentication || intake.configuredInputs.authorizationIdentities > 0) {
    suites.push("authorization");
    rationale.push("Reported test identities make role and authorization coverage a candidate, pending credential configuration.");
  }
  if (affirmativeContext(answers.requirements) || intake.requirementInputs.length) rationale.push("Imported requirements should drive Gherkin, journey, and acceptance-criteria traceability.");
  const gaps = [];
  if (!web && !api) gaps.push("No executable web or API target is configured.");
  if (intake.unresolvedRequired.length) gaps.push(`Required intake answers are missing: ${intake.unresolvedRequired.join(", ")}.`);
  if (!intake.safety.allowDataMutation) gaps.push("State-changing tests remain blocked by configuration.");
  if (!intake.safety.allowDestructive) gaps.push("Destructive tests remain blocked by configuration.");
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    status: intake.unresolvedRequired.length ? "needs-input" : "ready-for-discovery",
    recommendationType: "preliminary",
    planMode: intake.sourceMode,
    candidateSuites: unique(suites),
    rationale,
    gaps,
    nextStep: "Verify the interview through discovery, then create the authoritative executable test plan from observed evidence.",
  };
}

export function intakeMarkdown(intake, recommendation) {
  const lines = [
    "# QualityLab intake and preliminary test recommendation",
    "",
    `- Status: **${recommendation.status}**`,
    `- Source mode: **${intake.sourceMode}**`,
    `- Web target: ${intake.configuredTargets.web || "not configured"}`,
    `- API target: ${intake.configuredTargets.api || "not configured"}`,
    `- Imported requirement files: ${intake.requirementInputs.length}`,
    `- Data mutation configured: ${intake.safety.allowDataMutation}`,
    `- Destructive execution configured: ${intake.safety.allowDestructive}`,
    "",
    "## Interview",
    "",
    "| Question | Required | Answer |",
    "| --- | --- | --- |",
  ];
  const transcript = intake.interview?.entries || [];
  if (transcript.length) {
    for (const entry of transcript) lines.push(`| ${entry.id} | ${entry.required ? "yes" : "no"} | ${markdownCell(entry.answer ?? "not provided")} |`);
  } else {
    for (const question of intake.questions) lines.push(`| ${question.id} | ${question.required ? "yes" : "no"} | ${markdownCell(intake.answers[question.answerKey] ?? "not provided")} |`);
  }
  lines.push("", "## Preliminary candidate suites", "", recommendation.candidateSuites.map((suite) => `\`${suite}\``).join(", ") || "None until a target is configured.", "", "## Rationale", "");
  for (const item of recommendation.rationale) lines.push(`- ${item}`);
  lines.push("", "## Gaps and constraints", "");
  if (!recommendation.gaps.length) lines.push("No intake-level gaps were detected.");
  for (const gap of recommendation.gaps) lines.push(`- ${gap}`);
  lines.push("", `Next: ${recommendation.nextStep}`, "");
  return `${lines.join("\n")}\n`;
}
