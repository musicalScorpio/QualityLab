import { readFileSync } from "node:fs";
import { sha256 } from "./tools/hash.js";
import { authenticationProfiles } from "./auth.js";

const DEFINITION_URL = new URL("../agents/qualitylab.agent.json", import.meta.url);
const DEFINITION_TEXT = readFileSync(DEFINITION_URL, "utf8");
const AGENTS_ROOT_URL = new URL("../agents/", import.meta.url);

export function validateAgentDefinition(definition) {
  if (!definition || typeof definition !== "object" || Array.isArray(definition)) throw new Error("QualityLab agent definition must be an object");
  if (!Number.isInteger(definition.version) || definition.version < 1) throw new Error("QualityLab agent definition requires a positive integer version");
  if (typeof definition.id !== "string" || !definition.id.trim()) throw new Error("QualityLab agent definition requires an id");
  for (const field of ["sharedContract", "orchestratorDefinition", "toolRegistry", "handoffSchema"]) {
    if (typeof definition[field] !== "string" || !definition[field].trim()) throw new Error(`QualityLab agent definition requires ${field}`);
  }
  if (!Array.isArray(definition.roles) || !definition.roles.length) throw new Error("QualityLab agent definition requires roles");
  const requiredRoles = ["intake", "discovery", "strategist", "generator", "executor", "observer", "evaluator", "reporter"];
  const roleIds = new Set(definition.roles.map((role) => role?.id));
  for (const role of requiredRoles) if (!roleIds.has(role)) throw new Error(`QualityLab agent definition is missing role: ${role}`);
  for (const role of definition.roles) if (typeof role.definition !== "string" || !role.definition.trim()) throw new Error(`QualityLab agent role ${role.id || "unknown"} requires a definition file`);
  if (!Array.isArray(definition.lifecycle) || !definition.lifecycle.includes("EVALUATING") || !definition.lifecycle.includes("REPORTING")) throw new Error("QualityLab agent definition requires the complete lifecycle");
  if (!definition.profiles || typeof definition.profiles !== "object") throw new Error("QualityLab agent definition requires profiles");
  if (!definition.suitePolicies || typeof definition.suitePolicies !== "object") throw new Error("QualityLab agent definition requires suitePolicies");
  for (const [profile, suites] of Object.entries(definition.profiles)) {
    if (!Array.isArray(suites) || !suites.length) throw new Error(`Agent profile ${profile} must contain suites`);
    if (new Set(suites).size !== suites.length) throw new Error(`Agent profile ${profile} contains duplicate suites`);
    for (const suite of suites) if (!definition.suitePolicies[suite]) throw new Error(`Agent profile ${profile} references suite without policy: ${suite}`);
  }
  for (const [suite, policy] of Object.entries(definition.suitePolicies)) {
    if (!policy || typeof policy.reason !== "string" || !policy.reason.trim()) throw new Error(`Agent suite policy ${suite} requires a reason`);
    if (!policy.requires || typeof policy.requires !== "object" || Array.isArray(policy.requires)) throw new Error(`Agent suite policy ${suite} requires a prerequisites object`);
  }
  if (!Array.isArray(definition.requiredArtifacts) || !definition.requiredArtifacts.includes("reasoning/decision-record.json")) throw new Error("QualityLab agent definition must require a reasoning decision artifact");
  return definition;
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function resourceText(relativePath) {
  const resource = new URL(relativePath, AGENTS_ROOT_URL);
  if (!resource.href.startsWith(AGENTS_ROOT_URL.href)) throw new Error(`Agent resource escapes agents directory: ${relativePath}`);
  return readFileSync(resource, "utf8");
}

export const QUALITYLAB_AGENT = deepFreeze(validateAgentDefinition(JSON.parse(DEFINITION_TEXT)));
export const AGENT_RESOURCE_FILES = Object.freeze([
  QUALITYLAB_AGENT.sharedContract,
  QUALITYLAB_AGENT.toolRegistry,
  QUALITYLAB_AGENT.handoffSchema,
  QUALITYLAB_AGENT.orchestratorDefinition,
  ...QUALITYLAB_AGENT.roles.map((role) => role.definition),
]);
export const AGENT_DEFINITION_HASH = sha256([
  ["qualitylab.agent.json", DEFINITION_TEXT],
  ...AGENT_RESOURCE_FILES.map((file) => [file, resourceText(file)]),
]);

function configuredAdapter(config, name) {
  const adapter = config.adapters?.[name];
  return Boolean(adapter && (adapter.command || adapter.commands));
}

function signalsFor(model, config) {
  const surfaces = [...new Set(model.surfaces || [])];
  const sourceFiles = Number(model.sourceInventory?.sourceFiles) || 0;
  const migrationFiles = model.sourceInventory?.migrationFiles?.length || 0;
  const roles = [...new Set([
    ...(model.roles || []),
    ...(config.authorization?.identities || []).flatMap((identity) => [identity.name, ...(identity.roles || [])]),
    ...authenticationProfiles(config.auth || {}).flatMap((profile) => [profile.name, ...(profile.roles || [])]),
  ].filter(Boolean))].sort();
  const acceptanceCriteria = model.requirements?.acceptanceCriteria?.length || 0;
  const userStories = model.requirements?.userStories?.length || 0;
  return {
    surfaces,
    sourceAvailable: sourceFiles > 0,
    sourceFiles,
    migrationsAvailable: migrationFiles > 0,
    migrationFiles,
    aiDetected: model.ai?.detected === true,
    aiMarkers: model.ai?.markers || [],
    roles,
    rolesDetected: roles.length > 0,
    authenticationConfigured: Boolean(config.auth),
    requirementsAvailable: acceptanceCriteria > 0 || userStories > 0,
    acceptanceCriteria,
    userStories,
    generationProvider: config.generation?.provider || "codex",
    generationAvailable: (config.generation?.provider || "codex") !== "none",
    configuredAdapters: Object.keys(config.adapters || {}).filter((name) => configuredAdapter(config, name)).sort(),
  };
}

function tokenAvailable(token, signals, config) {
  if (signals.surfaces.includes(token)) return true;
  if (token === "source") return signals.sourceAvailable;
  if (token === "migrations") return signals.migrationsAvailable;
  if (token.startsWith("adapter:")) return configuredAdapter(config, token.slice("adapter:".length));
  return false;
}

function evaluateRequirements(requires = {}, signals, config) {
  const unmet = [];
  if (requires.anySurface?.length && !requires.anySurface.some((surface) => signals.surfaces.includes(surface))) unmet.push(`requires one surface: ${requires.anySurface.join(", ")}`);
  if (requires.allSurfaces?.length) for (const surface of requires.allSurfaces) if (!signals.surfaces.includes(surface)) unmet.push(`requires surface: ${surface}`);
  if (requires.anyOf?.length && !requires.anyOf.some((token) => tokenAvailable(token, signals, config))) unmet.push(`requires one of: ${requires.anyOf.join(", ")}`);
  if (requires.source && !signals.sourceAvailable) unmet.push("requires source code");
  if (requires.ai && !signals.aiDetected) unmet.push("requires detected AI behavior");
  if (requires.roles && !signals.rolesDetected) unmet.push("requires discovered roles");
  if (requires.adapter && !configuredAdapter(config, requires.adapter)) unmet.push(`requires configured ${requires.adapter} adapter`);
  if (requires.generation && !signals.generationAvailable) unmet.push("requires a generation provider");
  if (requires.journeys && !config.journeys?.length) unmet.push("requires configured browser journeys");
  return { applicable: unmet.length === 0, unmet };
}

function gapsFor(signals, decisions, config) {
  const gaps = [];
  if (!signals.surfaces.length) gaps.push({ id: "GAP-SURFACE", severity: "high", message: "No runnable application surface was discovered." });
  if (!signals.requirementsAvailable) gaps.push({ id: "GAP-REQUIREMENTS", severity: "medium", message: "No measurable user stories or acceptance criteria were discovered." });
  if (signals.rolesDetected && !signals.authenticationConfigured) gaps.push({ id: "GAP-AUTH", severity: "high", message: "Roles were detected but authentication identities or login configuration are missing." });
  if (!signals.sourceAvailable) gaps.push({ id: "GAP-SOURCE", severity: "info", message: "Source-dependent static, unit, component, integration, mutation, and data checks are not applicable." });
  if (signals.aiDetected && !signals.surfaces.includes("rest_api")) gaps.push({ id: "GAP-AI-ORACLE", severity: "medium", message: "AI markers were detected without a REST surface for deterministic application evals." });
  for (const decision of decisions.filter((item) => item.disposition === "selected-explicit" && item.unmet.length)) {
    gaps.push({ id: `GAP-FORCED-${decision.suite.toUpperCase()}`, severity: "high", message: `Explicit suite ${decision.suite} is missing prerequisites: ${decision.unmet.join("; ")}` });
  }
  if ((config.generation?.provider || "codex") === "command" && !config.generation?.command?.argv?.length) gaps.push({ id: "GAP-HARNESS", severity: "high", message: "The command generation provider is selected but generation.command.argv is empty." });
  return gaps;
}

export function suitesForProfile(profile, config) {
  const base = QUALITYLAB_AGENT.profiles[profile] || QUALITYLAB_AGENT.profiles.standard;
  return config.journeys?.length ? [...base, "journeys"] : base;
}

export function reasonAboutTesting(model, { profile = "standard", suites = null, config = {} } = {}) {
  const explicit = Boolean(suites?.length);
  const requested = explicit ? suites : suitesForProfile(profile, config);
  const signals = signalsFor(model, config);
  const decisions = [...new Set(requested)].map((suite) => {
    const policy = QUALITYLAB_AGENT.suitePolicies[suite];
    if (!policy) return { suite, disposition: explicit ? "selected-explicit" : "selected", applicable: true, reason: "No agent policy exists; selection is preserved for validation by the suite registry.", evidence: [], unmet: [] };
    const requirement = evaluateRequirements(policy.requires, signals, config);
    return {
      suite,
      disposition: explicit ? "selected-explicit" : requirement.applicable ? "selected" : "not-applicable",
      applicable: requirement.applicable,
      reason: policy.reason,
      evidence: [
        `surfaces=${signals.surfaces.join(",") || "none"}`,
        `sourceFiles=${signals.sourceFiles}`,
        `roles=${signals.roles.length}`,
        `ai=${signals.aiDetected}`,
      ],
      unmet: requirement.unmet,
    };
  });
  const selectedSuites = decisions.filter((decision) => explicit || decision.applicable).map((decision) => decision.suite);
  const recommendations = Object.entries(QUALITYLAB_AGENT.suitePolicies).flatMap(([suite, policy]) => {
    const requirement = evaluateRequirements(policy.requires, signals, config);
    return requirement.applicable ? [{ suite, reason: policy.reason }] : [];
  });
  const reasoning = {
    version: 1,
    generatedAt: new Date().toISOString(),
    agent: { id: QUALITYLAB_AGENT.id, version: QUALITYLAB_AGENT.version, definitionHash: AGENT_DEFINITION_HASH },
    profile,
    explicitSelection: explicit,
    signals,
    decisions,
    selectedSuites,
    notApplicableSuites: decisions.filter((decision) => !explicit && !decision.applicable).map((decision) => decision.suite),
    recommendedSuites: recommendations,
  };
  reasoning.gaps = gapsFor(signals, decisions, config);
  return reasoning;
}

export function reasoningMarkdown(reasoning) {
  const lines = [
    "# QualityLab testing reasoning",
    "",
    `- Agent: \`${reasoning.agent.id}\` v${reasoning.agent.version}`,
    `- Agent definition SHA-256: \`${reasoning.agent.definitionHash}\``,
    `- Profile: \`${reasoning.profile}\``,
    `- Surfaces: ${reasoning.signals.surfaces.join(", ") || "none"}`,
    `- Source files: ${reasoning.signals.sourceFiles}`,
    `- Requirements: ${reasoning.signals.userStories} user stories, ${reasoning.signals.acceptanceCriteria} acceptance criteria`,
    `- Roles: ${reasoning.signals.roles.join(", ") || "none"}`,
    `- AI detected: ${reasoning.signals.aiDetected}`,
    "",
    "## Suite decisions",
    "",
    "| Suite | Decision | Reason | Missing prerequisites |",
    "| --- | --- | --- | --- |",
  ];
  for (const item of reasoning.decisions) lines.push(`| ${item.suite} | ${item.disposition} | ${item.reason.replaceAll("|", "\\|")} | ${(item.unmet.join("; ") || "none").replaceAll("|", "\\|")} |`);
  lines.push("", "## Gaps requiring configuration or clarification", "");
  if (!reasoning.gaps.length) lines.push("No planning gaps were detected.");
  for (const gap of reasoning.gaps) lines.push(`- **${gap.id} (${gap.severity})** — ${gap.message}`);
  lines.push("");
  return `${lines.join("\n")}\n`;
}
