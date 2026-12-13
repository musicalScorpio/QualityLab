import path from "node:path";
import { buildClarificationQuestions } from "../clarifications.js";
import { applyWebTarget, writeConfig } from "../config.js";
import { buildApplicationModel } from "../intelligence.js";
import { applyIntakeAnswers } from "../intake.js";
import { intakeQuestion } from "../intake-questions.js";
import { documentationLocation, inspectOpenApi, inspectRequirementEvidence, looksLikeApiDocumentationUrl, normalizeHttpUrl } from "../interview.js";
import { getManifest } from "../manifest.js";
import { importRequirements } from "../requirements.js";
import { hasAnswer } from "../tools/answers.js";
import { assertEnvironmentVariableName, assertSafeInterviewAnswer, sanitizeObject } from "../tools/secrets.js";
import { readIntakeCredentials, writeIdentityCredentials } from "../credentials.js";
import { authenticationProfiles } from "../auth.js";

// Service injection keeps the agent independently testable while production uses the same shared modules as the orchestrator.
const DEFAULT_SERVICES = Object.freeze({
  applyIntakeAnswers,
  applyWebTarget,
  buildApplicationModel,
  buildClarificationQuestions,
  documentationLocation,
  getManifest,
  importRequirements,
  inspectOpenApi,
  inspectRequirementEvidence,
  looksLikeApiDocumentationUrl,
  normalizeHttpUrl,
  writeConfig,
  readIntakeCredentials,
  writeIdentityCredentials,
});

function isNone(value) {
  return /^none\b/i.test(String(value || "").trim());
}

function roleNames(value) {
  if (isNone(value)) return [];
  return [...new Set(String(value).split(",").map((item) => item.trim().toLowerCase()).filter((item) => /^[a-z][a-z0-9_-]{0,63}$/.test(item)))];
}

function ensureInterview(config) {
  const existing = config.intake.interview;
  config.intake.interview = {
    version: 1,
    agent: "intake",
    status: "in-progress",
    startedAt: existing?.startedAt || new Date().toISOString(),
    completedAt: null,
    entries: Array.isArray(existing?.entries) ? existing.entries : [],
  };
  return config.intake.interview;
}

export class IntakeAgent {
  constructor({
    projectDir,
    config,
    interaction,
    refresh = true,
    log = () => {},
    services = {},
  }) {
    if (!interaction || typeof interaction.ask !== "function") throw new Error("IntakeAgent requires an interaction adapter");
    this.projectDir = path.resolve(projectDir);
    this.config = config;
    this.interaction = interaction;
    this.refresh = refresh;
    this.log = log;
    this.services = { ...DEFAULT_SERVICES, ...services };
    this.config.intake ||= { interactive: true, requireAnswers: false, answers: {} };
    this.config.intake.answers = sanitizeObject(this.config.intake.answers || {});
    this.config.clarifications ||= { interactive: true, requireAnswers: false, answers: {} };
    this.config.clarifications.answers = sanitizeObject(this.config.clarifications.answers || {});
    if (this.config.intake.interview) this.config.intake.interview = sanitizeObject(this.config.intake.interview);
    this.interview = ensureInterview(this.config);
  }

  question(id, context = {}) {
    return intakeQuestion(id, { projectDir: this.projectDir, ...context });
  }

  inform(message) {
    if (typeof this.interaction.inform === "function") this.interaction.inform(message);
    else this.log(message);
  }

  async persist() {
    // Prose answers can configure declared targets, but never elevate mutation or destructive safety flags.
    this.services.applyIntakeAnswers(this.config, this.config.intake.answers);
    await this.services.writeConfig(this.projectDir, this.config);
  }

  recordAnswer(prompt, answer, source) {
    // The transcript is append-only for live prompts and idempotent for resumed, preconfigured answers.
    const prior = this.interview.entries.find(
      (entry) => entry.id === prompt.id && entry.answerKey === prompt.answerKey,
    );
    if (prior && source === "preconfigured") return;
    this.interview.entries.push({
      sequence: this.interview.entries.length + 1,
      id: prompt.id,
      answerKey: prompt.answerKey,
      phase: prompt.phase || "intake",
      type: prompt.type,
      required: prompt.required === true,
      question: prompt.question,
      reason: prompt.reason,
      answer,
      source,
      answeredAt: new Date().toISOString(),
    });
  }

  async askText({
    answerKey,
    id,
    question,
    reason,
    required = false,
    defaultValue = null,
    phase = "intake",
    answerStore = this.config.intake.answers,
  }) {
    const prompt = { id, answerKey, phase, type: "text", question, reason, required, defaultValue };
    if (hasAnswer(answerStore[answerKey])) {
      try {
        assertSafeInterviewAnswer(answerStore[answerKey]);
        this.recordAnswer(prompt, answerStore[answerKey], "preconfigured");
        await this.persist();
        return answerStore[answerKey];
      } catch (error) {
        delete answerStore[answerKey];
        this.inform(error.message);
      }
    }
    while (true) {
      const entered = String(await this.interaction.ask(prompt) ?? "").trim();
      const value = entered || defaultValue;
      if (value) {
        try {
          assertSafeInterviewAnswer(value);
        } catch (error) {
          this.inform(error.message);
          continue;
        }
        answerStore[answerKey] = value;
        this.recordAnswer(prompt, value, entered ? "operator" : "detected-default");
        await this.persist();
        return value;
      }
      if (!required) {
        answerStore[answerKey] = "none provided";
        this.recordAnswer(prompt, answerStore[answerKey], "operator-empty");
        await this.persist();
        return answerStore[answerKey];
      }
      this.inform("An answer is required before the interview can continue.");
    }
  }

  async askYesNo({ answerKey, id, question, reason, defaultValue = false }) {
    const prompt = { id, answerKey, phase: "intake", type: "boolean", question, reason, required: true, defaultValue };
    if (typeof this.config.intake.answers[answerKey] === "boolean") {
      const answer = this.config.intake.answers[answerKey];
      this.recordAnswer(prompt, answer, "preconfigured");
      await this.persist();
      return answer;
    }
    while (true) {
      const entered = String(await this.interaction.ask(prompt) ?? "").trim().toLowerCase();
      if (!entered) {
        this.config.intake.answers[answerKey] = defaultValue;
        this.recordAnswer(prompt, defaultValue, "detected-default");
        await this.persist();
        return defaultValue;
      }
      if (["y", "yes", "true"].includes(entered)) {
        this.config.intake.answers[answerKey] = true;
        this.recordAnswer(prompt, true, "operator");
        await this.persist();
        return true;
      }
      if (["n", "no", "false"].includes(entered)) {
        this.config.intake.answers[answerKey] = false;
        this.recordAnswer(prompt, false, "operator");
        await this.persist();
        return false;
      }
      this.inform("Please answer yes or no.");
    }
  }

  async askCredential({ role, field, type = "text" }) {
    const safeRole = role.replace(/[^A-Za-z0-9_]/g, "_");
    const answerKey = `identity_${safeRole}_${field}`;
    const prompt = {
      id: `QLI-AUTH-${safeRole.toUpperCase()}-${field.toUpperCase()}`,
      answerKey,
      phase: "intake",
      type,
      required: true,
      question: `Enter the approved test ${field === "username" ? "username or email" : field === "token" ? "API token" : "password"} for the ${role} identity. Enter env:VARIABLE_NAME to keep it in an environment variable.`,
      reason: `QualityLab detected authenticated behavior and needs a separate ${role} identity for executable role-specific journeys. Direct values are stored only in the local git-ignored intake credential file.`,
    };
    const storedAnswer = this.config.intake.answers[answerKey];
    if (typeof storedAnswer === "string" && storedAnswer.startsWith("env:")) {
      const name = assertEnvironmentVariableName(storedAnswer.slice(4));
      this.recordAnswer(prompt, `env:${name}`, "preconfigured");
      await this.persist();
      return { env: name };
    }
    if (["stored locally", "[REDACTED]"].includes(storedAnswer)) {
      const credentials = await this.services.readIntakeCredentials(this.projectDir);
      if (typeof credentials.identities?.[role]?.[field] === "string") {
        this.recordAnswer(prompt, "stored locally", "preconfigured");
        await this.persist();
        return { secret: `identities.${role}.${field}` };
      }
    }
    while (true) {
      const entered = String(await this.interaction.ask(prompt) ?? "").trim();
      if (!entered) {
        this.inform(`${field === "username" ? "Username" : field === "token" ? "API token" : "Password"} is required for the ${role} identity.`);
        continue;
      }
      if (/^env:/i.test(entered)) {
        try {
          const name = assertEnvironmentVariableName(entered.slice(4));
          this.config.intake.answers[answerKey] = `env:${name}`;
          this.recordAnswer(prompt, `env:${name}`, "operator");
          await this.persist();
          return { env: name };
        } catch (error) {
          this.inform(error.message);
          continue;
        }
      }
      await this.services.writeIdentityCredentials(this.projectDir, role, { [field]: entered });
      this.config.intake.answers[answerKey] = "stored locally";
      this.recordAnswer(prompt, "stored locally", "operator-local-secret");
      await this.persist();
      return { secret: `identities.${role}.${field}` };
    }
  }

  async inspectAuthentication({ requirementEvidence, apiEvidence, roles }) {
    const detected = Boolean(
      this.config.auth
      || requirementEvidence.authentication?.detected
      || apiEvidence?.authentication?.detected,
    );
    if (detected) {
      this.config.intake.answers.hasAuthentication = true;
      this.inform("Authentication was detected from requirements or the API contract. QualityLab will collect one approved test identity at a time.");
      await this.persist();
    }
    const enabled = detected || await this.askYesNo(this.question("QLI-AUTHENTICATION", { defaultValue: false }));
    if (!enabled) return;
    const configuredProfiles = authenticationProfiles(this.config.auth || {});
    const identityNames = roles.length ? roles : configuredProfiles.length ? configuredProfiles.map((profile) => profile.name) : ["default"];
    const apiLogin = apiEvidence?.authentication?.loginCandidates?.[0] || null;
    const profiles = [];
    for (const role of identityNames) {
      const configuredProfile = configuredProfiles.find((profile) => profile.name === role)
        || (configuredProfiles.length === 1 && identityNames.length === 1 ? configuredProfiles[0] : null);
      if (configuredProfile) {
        profiles.push({ ...configuredProfile, name: role, roles: configuredProfile.roles?.length ? configuredProfile.roles : [role] });
        this.inform(`Reusing the configured credential references and authentication flow for ${role}.`);
        continue;
      }
      const needsUserPassword = Boolean(this.config.web?.baseURL || apiLogin);
      const username = needsUserPassword ? await this.askCredential({ role, field: "username" }) : null;
      const password = needsUserPassword ? await this.askCredential({ role, field: "password", type: "secret" }) : null;
      const profile = { name: role, roles: [role] };
      if (this.config.web?.baseURL) {
        const roleLoginPath = role === "admin" ? "/admin/login" : role === "default" || role === "customer" || role === "user" ? "/auth/login" : `/${role}/login`;
        profile.browserForm = {
          loginPath: roleLoginPath,
          loginPaths: requirementEvidence.authentication?.loginPaths || [],
          fields: [
            { selector: "input[type=email], input[id=email i], input[name=email i], input[id=username i], input[name=username i], input[autocomplete=username], input[placeholder*='mail' i], input[placeholder*='user' i]", credential: username },
            { selector: "input[type=password]", credential: password },
          ],
          submitSelector: "button[type=submit], input[type=submit]",
        };
      }
      const roleApiLogin = apiEvidence?.authentication?.loginCandidates?.find((candidate) => candidate.path.toLowerCase().includes(role.toLowerCase())) || apiLogin;
      if (roleApiLogin) {
        profile.login = {
          method: roleApiLogin.method,
          url: roleApiLogin.path,
          body: { [roleApiLogin.userField]: username, [roleApiLogin.passwordField]: password },
          tokenPath: roleApiLogin.tokenPath,
        };
      }
      if (this.config.api?.baseURL && !roleApiLogin) profile.tokenCredential = await this.askCredential({ role, field: "token", type: "secret" });
      profiles.push(profile);
    }
    this.config.auth = { version: 1, defaultIdentity: profiles[0].name, identities: profiles };
    this.config.authorization = {
      ...(this.config.authorization || {}),
      identities: profiles.map((profile) => ({ name: profile.name, roles: profile.roles, authProfile: profile.name })),
    };
    await this.persist();
  }

  async inspectRequirements() {
    let evidence = await this.services.inspectRequirementEvidence(this.projectDir);
    const answer = await this.askText(this.question("QLI-REQUIREMENTS", {
      requirementFiles: evidence.files,
    }));
    if (!evidence.files.length && !isNone(answer)) {
      const sources = String(answer).split(",").map((value) => value.trim()).filter(Boolean);
      await this.services.importRequirements(this.projectDir, sources, (message) => this.inform(message));
      evidence = await this.services.inspectRequirementEvidence(this.projectDir);
      this.config.intake.answers.requirements = evidence.files.join(", ") || answer;
      await this.persist();
    }
    if (evidence.files.length) {
      this.inform(
        `Understood requirements: ${evidence.userStories} requirement(s), ${evidence.acceptanceCriteria} measurable acceptance scenario(s).`,
      );
      if (!evidence.acceptanceCriteria) this.inform("No measurable acceptance scenarios were detected; QualityLab will ask for objective oracles after discovery.");
    } else {
      this.inform("No requirement document was imported; business-specific assertions will remain limited.");
    }
    return evidence;
  }

  async inspectApi(requirementEvidence) {
    const apiSuggested = Boolean(
      this.config.api?.baseURL
      || requirementEvidence.suggestions.apiBase.length
      || requirementEvidence.suggestions.openapi.length
      || requirementEvidence.suggestions.swagger.length,
    );
    const enabled = await this.askYesNo(this.question("QLI-REST-API", {
      defaultValue: apiSuggested,
    }));
    if (!enabled) return null;

    let apiBase;
    while (!apiBase) {
      const answer = await this.askText(this.question("QLI-API-BASE", {
        defaultValue: this.config.api?.baseURL || requirementEvidence.suggestions.apiBase[0] || null,
      }));
      const normalized = this.services.normalizeHttpUrl(answer, "API base URL").replace(/\/$/, "");
      if (!this.services.looksLikeApiDocumentationUrl(normalized)) apiBase = normalized;
      else {
        this.inform("That URL appears to be API documentation, not the API base. Enter the API origin/base URL; Swagger and OpenAPI are collected separately.");
        delete this.config.intake.answers.apiBaseURL;
        this.config.api.baseURL = new URL(normalized).origin;
      }
    }
    this.config.api.baseURL = apiBase;
    await this.persist();

    let apiEvidence = null;
    let openapi = await this.askText(this.question("QLI-OPENAPI", {
      defaultValue: this.config.api?.openapi || requirementEvidence.suggestions.openapi[0] || null,
    }));
    while (openapi && !isNone(openapi)) {
      try {
        const inspection = await this.services.inspectOpenApi(openapi);
        apiEvidence = inspection;
        this.config.api.openapi = inspection.url;
        this.config.intake.answers.openapiURL = inspection.url;
        await this.persist();
        this.inform(
          `Understood API contract: ${inspection.specification}, ${inspection.title || "untitled"}, version ${inspection.version || "unspecified"}, ${inspection.operations} operation(s).`,
        );
        break;
      } catch (error) {
        this.inform(`Could not understand that OpenAPI document: ${error.message}`);
        const retryPrompt = this.question("QLI-OPENAPI-RETRY");
        const retry = String(await this.interaction.ask(retryPrompt) ?? "").trim();
        openapi = retry || null;
        const answer = openapi || "none available";
        this.config.intake.answers.openapiURL = answer;
        this.recordAnswer(retryPrompt, answer, retry ? "operator" : "operator-empty");
        await this.persist();
      }
    }

    const swagger = await this.askText(this.question("QLI-SWAGGER", {
      defaultValue: requirementEvidence.suggestions.swagger[0] || null,
    }));
    if (!isNone(swagger)) {
      const location = this.services.documentationLocation(swagger, this.config.api.baseURL);
      this.config.api.bestPractices ||= {};
      this.config.api.bestPractices.documentationPaths = [...new Set([...(this.config.api.bestPractices.documentationPaths || []), location])];
      this.config.intake.answers.swaggerURL = this.services.normalizeHttpUrl(swagger, "Swagger UI URL");
      await this.persist();
    }
    return apiEvidence;
  }

  async run() {
    this.inform("QualityLab adaptive intake agent");
    this.inform("Every question and answer is saved internally after each response. Safety permissions still require explicit configuration.");
    await this.persist();
    await this.askText(this.question("QLI-ENVIRONMENT"));
    await this.askText(this.question("QLI-SOURCE"));
    await this.askText(this.question("QLI-SCOPE"));

    const requirementEvidence = await this.inspectRequirements();
    if (!this.config.web?.baseURL) {
      const target = await this.askText(this.question("QLI-WEB-TARGET", {
        defaultValue: requirementEvidence.suggestions.web[0] || null,
      }));
      if (!isNone(target)) {
        this.services.applyWebTarget(this.config, this.services.normalizeHttpUrl(target, "Web target"));
      }
      await this.persist();
    }
    const apiEvidence = await this.inspectApi(requirementEvidence);

    const detectedRoles = requirementEvidence.authentication?.roles || [];
    const identities = await this.askText(this.question("QLI-IDENTITIES", {
      defaultValue: detectedRoles.length ? detectedRoles.join(", ") : null,
    }));
    const roles = roleNames(identities);
    if (!roles.length && !isNone(identities)) this.inform("No valid role names were detected; QualityLab will use one default test identity if authentication is present.");
    await this.inspectAuthentication({ requirementEvidence, apiEvidence, roles });
    await this.askText(this.question("QLI-DATA"));
    await this.askText(this.question("QLI-CONSTRAINTS"));

    const manifest = await this.services.getManifest(this.projectDir, this.config, { refresh: this.refresh });
    const model = await this.services.buildApplicationModel(this.projectDir, manifest);
    for (const question of this.services.buildClarificationQuestions(model, this.config)) {
      await this.askText({
        id: question.id,
        answerKey: question.answerKey,
        phase: "post-discovery-clarification",
        question: question.question,
        reason: question.reason,
        required: question.required,
        answerStore: this.config.clarifications.answers,
      });
    }
    const completedAt = new Date().toISOString();
    this.config.intake.completedAt = completedAt;
    this.interview.status = "completed";
    this.interview.completedAt = completedAt;
    await this.persist();
    return { config: this.config, interview: this.interview, requirementEvidence, manifest, model };
  }
}

export async function runIntakeAgent(options) {
  return new IntakeAgent(options).run();
}
