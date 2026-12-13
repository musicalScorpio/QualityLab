import path from "node:path";

// One catalog prevents CLI, CI, REST, and agent runtimes from drifting to different interview contracts.
export function intakeQuestion(id, context = {}) {
  const projectDir = path.resolve(context.projectDir || process.cwd());
  const requirementFiles = context.requirementFiles || [];
  const definitions = {
    "QLI-TARGET": {
      answerKey: "target",
      required: true,
      type: "text",
      question: "What application URL should QualityLab test? Prefix it with web: or api: when the type is not obvious.",
      reason: "A reachable target is required for black-box web or API execution.",
    },
    "QLI-ENVIRONMENT": {
      answerKey: "environment",
      required: true,
      type: "text",
      question: "Where is this application hosted, which environment is it (local, development, test, staging, or production), and who owns it?",
      reason: "Environment identity changes safety, reliability expectations, and whether state-changing tests are acceptable.",
    },
    "QLI-SOURCE": {
      answerKey: "sourceAccess",
      required: true,
      type: "text",
      question: `Is approved application source available in ${projectDir}? Answer source-assisted, black-box, or explain where approved source is available.`,
      reason: "Source access controls whether static, native, integration, mutation, data, and deeper security suites are applicable.",
    },
    "QLI-SCOPE": {
      answerKey: "authorizationScope",
      required: true,
      type: "text",
      question: "What hosts, paths, accounts, and actions are authorized for this run, and what must never be changed or exercised?",
      reason: "QualityLab must establish explicit scope before probing, authentication, mutation, fuzzing, or adversarial execution.",
    },
    "QLI-REQUIREMENTS": {
      answerKey: "requirements",
      required: false,
      type: "text",
      question: requirementFiles.length
        ? "QualityLab found the requirement document(s) above. Press Enter to use them, or enter different file path(s) separated by commas."
        : "Where are the PRD, user stories, acceptance criteria, or API requirements? Enter file path(s) separated by commas, or type none.",
      reason: requirementFiles.length
        ? `Found ${requirementFiles.join(", ")}.`
        : "Business-specific pass/fail oracles require traceable requirements rather than inference from the interface.",
      defaultValue: requirementFiles.length ? requirementFiles.join(", ") : null,
    },
    "QLI-WEB-TARGET": {
      answerKey: "webTarget",
      required: false,
      type: "text",
      question: "What is the web application URL? Type none if there is no web UI.",
      reason: "A web target enables UI, E2E, accessibility, boundary, compatibility, visual, and browser-security coverage.",
      defaultValue: context.defaultValue || null,
    },
    "QLI-REST-API": {
      answerKey: "restApi",
      required: true,
      type: "boolean",
      question: "Does this application expose a REST API that QualityLab is authorized to test?",
      reason: "QualityLab needs an explicit API decision before inspecting Swagger or OpenAPI metadata.",
      defaultValue: context.defaultValue === true,
    },
    "QLI-API-BASE": {
      answerKey: "apiBaseURL",
      required: true,
      type: "text",
      question: "What is the REST API base URL?",
      reason: "API operation execution must be scoped to a confirmed base URL.",
      defaultValue: context.defaultValue || null,
    },
    "QLI-OPENAPI": {
      answerKey: "openapiURL",
      required: false,
      type: "text",
      question: "Where is the machine-readable OpenAPI or Swagger JSON document? Type none if it is unavailable.",
      reason: "The contract lets QualityLab understand operations, parameters, schemas, documented errors, and boundaries.",
      defaultValue: context.defaultValue || null,
    },
    "QLI-OPENAPI-RETRY": {
      answerKey: "openapiURL",
      required: false,
      type: "text",
      question: "Enter another OpenAPI URL, or press Enter to continue without a contract.",
      reason: "The previous candidate was not a usable machine-readable contract.",
      defaultValue: null,
    },
    "QLI-SWAGGER": {
      answerKey: "swaggerURL",
      required: false,
      type: "text",
      question: "Where is the interactive Swagger UI, ReDoc, or API reference? Type none if it is unavailable.",
      reason: "QualityLab separately verifies that engineers can discover and use interactive API documentation.",
      defaultValue: context.defaultValue || null,
    },
    "QLI-IDENTITIES": {
      answerKey: "identities",
      required: false,
      type: "text",
      question: "Which authenticated roles should QualityLab test? Enter comma-separated role names, or type none for anonymous-only testing.",
      reason: "Authenticated journeys and authorization checks require approved identities; never paste credentials here.",
      defaultValue: context.defaultValue || null,
    },
    "QLI-AUTHENTICATION": {
      answerKey: "hasAuthentication",
      required: true,
      type: "boolean",
      question: "Does this application have authenticated workflows that QualityLab should test?",
      reason: "Authenticated pages and role boundaries require an executable login strategy rather than prose credentials.",
      defaultValue: context.defaultValue === true,
    },
    "QLI-DATA": {
      answerKey: "testData",
      required: false,
      type: "text",
      question: "What test data may automation create or change, and how should it be reset? Type none if state changes are not authorized.",
      reason: "Interview answers document intent but do not enable mutation; safety.allowDataMutation remains authoritative.",
    },
    "QLI-CONSTRAINTS": {
      answerKey: "constraints",
      required: false,
      type: "text",
      question: "What rate, time, browser, device, region, dependency, or compliance constraints apply? Type none if there are no known constraints.",
      reason: "Execution limits affect coverage depth and safe budgets.",
    },
  };
  const question = definitions[id];
  if (!question) throw new Error(`Unknown intake question: ${id}`);
  return { id, phase: "intake", ...question };
}
