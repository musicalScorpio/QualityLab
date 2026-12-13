import { hasAnswer, suppliedAnswers } from "./tools/answers.js";

function requirementText(model) {
  return [
    ...(model.requirements?.userStories || []).map((item) => item.title),
    ...(model.requirements?.acceptanceCriteria || []).map((item) => item.description),
  ].join(" ");
}

export function buildClarificationQuestions(model, config = {}) {
  const answers = config.clarifications?.answers || {};
  const questions = [];
  const add = (question) => {
    if (!hasAnswer(answers[question.answerKey])) questions.push(question);
  };
  const surfaces = new Set(model.surfaces || []);
  const stories = model.requirements?.userStories || [];
  const criteria = model.requirements?.acceptanceCriteria || [];
  const text = requirementText(model);

  if (!surfaces.has("web_ui") && !surfaces.has("rest_api") && !surfaces.has("cli") && !surfaces.has("service")) {
    add({
      id: "QLQ-TARGET",
      answerKey: "target",
      required: true,
      question: "What website or API should QualityLab test? Provide an absolute http(s) URL.",
      reason: "No executable application surface was discovered.",
    });
  }
  if (!stories.length && !criteria.length) {
    add({
      id: "QLQ-REQUIREMENTS",
      answerKey: "requirements",
      required: config.clarifications?.requireRequirements === true,
      question: "Which user stories, acceptance criteria, PRD, or specification defines the expected behavior?",
      reason: "No measurable requirement document was found; QualityLab can discover behavior, but business-specific oracles will be weaker.",
    });
  } else if (stories.length && !criteria.length) {
    add({
      id: "QLQ-ORACLES",
      answerKey: "acceptanceCriteria",
      required: config.clarifications?.requireRequirements === true,
      question: "What measurable acceptance criteria should be used to decide whether each user story passes?",
      reason: `${stories.length} user stor${stories.length === 1 ? "y was" : "ies were"} found without machine-checkable acceptance criteria.`,
    });
  }
  if ((model.roles || []).length && !config.auth && !(config.authorization?.identities || []).length) {
    add({
      id: "QLQ-AUTH",
      answerKey: "authentication",
      required: false,
      question: "Which authenticated roles must be tested? Run the Intake Agent to provide each identity through direct local test credentials or env:VARIABLE_NAME references.",
      reason: `Role-related behavior was detected (${model.roles.join(", ")}) but no authentication or identity matrix is configured.`,
    });
  }
  if (surfaces.has("web_ui") && (stories.length || criteria.length) && (config.e2e?.startPaths || ["/"]).length === 1 && (config.e2e?.startPaths || ["/"])[0] === "/") {
    add({
      id: "QLQ-WORKFLOWS",
      answerKey: "workflows",
      required: false,
      question: "Which multi-step user journeys are release-critical, where does each journey start, and at what safe boundary should automation stop?",
      reason: "Requirements were found, but no application-specific journey entry points or safe completion boundaries are configured.",
    });
  }
  if (/\b(create|update|delete|submit|register|publish|approve|reject|archive|upload)\b/i.test(text) && config.safety?.allowDataMutation !== true) {
    add({
      id: "QLQ-MUTATION-SAFETY",
      answerKey: "mutationSafety",
      required: false,
      question: "Is the target an isolated test environment where state-changing tests are authorized? If yes, identify the allowed host and cleanup expectations.",
      reason: "State-changing requirements were detected; QualityLab will otherwise block them for safety.",
    });
  }
  if (config.agentic?.enabled !== false && (config.generation?.provider || "codex") === "none") {
    add({
      id: "QLQ-GENERATOR",
      answerKey: "generator",
      required: false,
      question: "Should application-specific test generation use Codex, or should an operator run doctor to approve a detected OpenCode, Claude Code, Pi, or configured command harness?",
      reason: "The agentic controller is enabled, but generation.provider is none, so only deterministic discovery and suites will run.",
    });
  }
  return questions;
}

export function attachClarifications(model, questions, answers = {}) {
  return {
    ...model,
    clarifications: {
      questions,
      answers: suppliedAnswers(answers),
      unresolvedRequired: questions.filter((question) => question.required && !hasAnswer(answers[question.answerKey])).map((question) => question.id),
    },
  };
}

export function clarificationMarkdown(questions, answers = {}) {
  const lines = ["# QualityLab Clarification Questions", ""];
  if (!questions.length) return `${lines.join("\n")}No additional information is required.\n`;
  for (const item of questions) {
    lines.push(
      `## ${item.id}${item.required ? " — required" : " — recommended"}`,
      "",
      item.question,
      "",
      `Reason: ${item.reason}`,
      "",
      `Answer: ${hasAnswer(answers[item.answerKey]) ? String(answers[item.answerKey]) : "_Not provided_"}`,
      "",
    );
  }
  return `${lines.join("\n")}\n`;
}
