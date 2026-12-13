import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runIntakeAgent } from "../src/agents/intake-agent.js";
import { DEFAULT_CONFIG } from "../src/config.js";

test("Intake Agent asks sequential questions and builds the transcript JSON internally", async () => {
  const projectDir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-intake-agent-"));
  try {
    const config = structuredClone(DEFAULT_CONFIG);
    config.web.baseURL = "https://app.example.test";
    const requirementFile = path.join(projectDir, "docs", "qualitylab-requirements", "stories.md");
    const requirementEvidence = {
      files: [requirementFile],
      userStories: 2,
      acceptanceCriteria: 3,
      suggestions: {
        web: ["https://app.example.test"],
        apiBase: ["https://api.example.test"],
        openapi: ["https://api.example.test/openapi.json"],
        swagger: ["https://api.example.test/docs"],
      },
    };
    const answers = {
      "QLI-ENVIRONMENT": "staging, owned by the application team",
      "QLI-SOURCE": "black-box; source is unavailable",
      "QLI-SCOPE": "app.example.test and api.example.test; non-destructive test actions only",
      "QLI-REQUIREMENTS": "",
      "QLI-REST-API": "yes",
      "QLI-API-BASE": "",
      "QLI-OPENAPI": "",
      "QLI-SWAGGER": "",
      "QLI-AUTHENTICATION": "no",
      "QLI-IDENTITIES": "none; anonymous only",
      "QLI-DATA": "none; state changes are not authorized",
      "QLI-CONSTRAINTS": "maximum 5 requests per second",
      "QLQ-ORACLE": "The documented total must equal the item sum.",
    };
    const asked = [];
    const informed = [];
    const result = await runIntakeAgent({
      projectDir,
      config,
      interaction: {
        inform: (message) => informed.push(message),
        ask: async (prompt) => {
          asked.push(prompt.id);
          return answers[prompt.id] ?? "";
        },
      },
      services: {
        inspectRequirementEvidence: async () => requirementEvidence,
        inspectOpenApi: async () => ({
          url: "https://api.example.test/openapi.json",
          specification: "OpenAPI 3.1.0",
          title: "Example API",
          version: "2.0.0",
          operations: 17,
        }),
        getManifest: async () => ({ surfaces: ["web_ui", "rest_api"] }),
        buildApplicationModel: async () => ({ requirements: { userStories: [], acceptanceCriteria: [] } }),
        buildClarificationQuestions: () => [{
          id: "QLQ-ORACLE",
          answerKey: "objectiveOracle",
          required: false,
          question: "What objective result defines success for the critical workflow?",
          reason: "The requirements do not contain a measurable workflow oracle.",
        }],
      },
    });

    assert.deepEqual(asked, [
      "QLI-ENVIRONMENT",
      "QLI-SOURCE",
      "QLI-SCOPE",
      "QLI-REQUIREMENTS",
      "QLI-REST-API",
      "QLI-API-BASE",
      "QLI-OPENAPI",
      "QLI-SWAGGER",
      "QLI-IDENTITIES",
      "QLI-AUTHENTICATION",
      "QLI-DATA",
      "QLI-CONSTRAINTS",
      "QLQ-ORACLE",
    ]);
    assert.equal(result.interview.status, "completed");
    assert.equal(result.interview.entries.length, asked.length);
    assert.deepEqual(result.interview.entries.map((entry) => entry.id), asked);
    assert.equal(
      result.interview.entries[0].question,
      "Where is this application hosted, which environment is it (local, development, test, staging, or production), and who owns it?",
    );
    assert.equal(result.interview.entries[0].answer, answers["QLI-ENVIRONMENT"]);
    assert.equal(result.interview.entries[3].source, "detected-default");
    assert.equal(result.interview.entries.at(-1).phase, "post-discovery-clarification");
    assert.equal(result.config.api.baseURL, "https://api.example.test");
    assert.equal(result.config.api.openapi, "https://api.example.test/openapi.json");
    assert.deepEqual(result.config.api.bestPractices.documentationPaths, ["/docs"]);
    assert.equal(result.config.clarifications.answers.objectiveOracle, answers["QLQ-ORACLE"]);
    assert.equal(result.config.safety.allowDataMutation, false);
    assert.equal(result.config.safety.allowDestructive, false);
    assert.ok(informed.some((message) => /17 operation\(s\)/.test(message)));

    const saved = JSON.parse(await readFile(path.join(projectDir, ".qualitylab.json"), "utf8"));
    assert.equal(saved.intake.answers.environment, answers["QLI-ENVIRONMENT"]);
    assert.deepEqual(saved.intake.interview, result.interview);
    assert.equal(saved.intake.interview.entries.length, asked.length);
  } finally {
    await rm(projectDir, { recursive: true, force: true });
  }
});

test("Intake Agent rejects credential material before it reaches answers or transcript", async () => {
  const projectDir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-intake-secrets-"));
  try {
    const config = structuredClone(DEFAULT_CONFIG);
    config.web.baseURL = "https://app.example.test";
    Object.assign(config.intake.answers, {
      environment: "staging owned by QA",
      sourceAccess: "black-box",
      authorizationScope: "read-only public routes",
      requirements: "none provided",
      restApi: false,
      testIdentities: "anonymous only",
      testData: "no state changes",
    });
    const replies = ["user@example.test\tpass123", "five requests per second"];
    const informed = [];
    await runIntakeAgent({
      projectDir,
      config,
      interaction: {
        inform: (message) => informed.push(message),
        ask: async (prompt) => prompt.id === "QLI-CONSTRAINTS" ? replies.shift() : "",
      },
      services: {
        inspectRequirementEvidence: async () => ({ files: [], userStories: 0, acceptanceCriteria: 0, suggestions: { web: [], apiBase: [], openapi: [], swagger: [] } }),
        getManifest: async () => ({ surfaces: ["web_ui"] }),
        buildApplicationModel: async () => ({ requirements: { userStories: [], acceptanceCriteria: [] } }),
        buildClarificationQuestions: () => [],
      },
    });
    const savedText = await readFile(path.join(projectDir, ".qualitylab.json"), "utf8");
    assert.doesNotMatch(savedText, /pass123|user@example\.test/);
    assert.match(savedText, /five requests per second/);
    assert.ok(informed.some((message) => /Potential credential detected/));
  } finally {
    await rm(projectDir, { recursive: true, force: true });
  }
});

test("Intake Agent detects authentication and collects isolated credentials for every role", async () => {
  const projectDir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-intake-identities-"));
  try {
    const config = structuredClone(DEFAULT_CONFIG);
    config.web.baseURL = "https://app.example.test";
    Object.assign(config.intake.answers, {
      environment: "staging owned by QA",
      sourceAccess: "black-box",
      authorizationScope: "test identities and read-only journeys",
      requirements: "docs/qualitylab-requirements/stories.md",
      restApi: false,
      identities: "customer, admin",
      testData: "no state changes",
      constraints: "five requests per second",
    });
    const replies = {
      "QLI-AUTH-CUSTOMER-USERNAME": "customer@example.test",
      "QLI-AUTH-CUSTOMER-PASSWORD": "customer-password",
      "QLI-AUTH-ADMIN-USERNAME": "env:QL_ADMIN_USER",
      "QLI-AUTH-ADMIN-PASSWORD": "admin-password",
    };
    const asked = [];
    const result = await runIntakeAgent({
      projectDir,
      config,
      interaction: {
        inform() {},
        async ask(prompt) { asked.push({ id: prompt.id, type: prompt.type }); return replies[prompt.id] ?? ""; },
      },
      services: {
        inspectRequirementEvidence: async () => ({
          files: ["docs/qualitylab-requirements/stories.md"], userStories: 2, acceptanceCriteria: 3,
          suggestions: { web: [], apiBase: [], openapi: [], swagger: [] },
          authentication: { detected: true, signals: ["stories.md: login, role"], roles: ["customer", "admin"], loginPaths: ["/auth/login", "/admin/login"] },
        }),
        getManifest: async () => ({ surfaces: ["web_ui"] }),
        buildApplicationModel: async () => ({ requirements: { userStories: [], acceptanceCriteria: [] } }),
        buildClarificationQuestions: () => [],
      },
    });
    assert.deepEqual(asked.map((item) => item.id), Object.keys(replies));
    assert.equal(asked.find((item) => item.id === "QLI-AUTH-CUSTOMER-PASSWORD").type, "secret");
    assert.equal(asked.some((item) => item.id === "QLI-AUTHENTICATION"), false);
    assert.deepEqual(result.config.auth.identities.map((profile) => profile.name), ["customer", "admin"]);
    assert.equal(result.config.auth.identities[0].browserForm.loginPath, "/auth/login");
    assert.equal(result.config.auth.identities[1].browserForm.loginPath, "/admin/login");
    assert.equal(result.config.authorization.identities[1].authProfile, "admin");

    const configText = await readFile(path.join(projectDir, ".qualitylab.json"), "utf8");
    assert.doesNotMatch(configText, /customer-password|admin-password|customer@example\.test/);
    const localCredentials = JSON.parse(await readFile(path.join(projectDir, ".qualitylab", "intake-credentials.json"), "utf8"));
    assert.equal(localCredentials.identities.customer.username, "customer@example.test");
    assert.equal(localCredentials.identities.admin.password, "admin-password");
  } finally { await rm(projectDir, { recursive: true, force: true }); }
});
