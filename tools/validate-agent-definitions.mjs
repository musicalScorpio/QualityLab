#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AGENT_DEFINITION_HASH,
  AGENT_RESOURCE_FILES,
  QUALITYLAB_AGENT,
  validateAgentDefinition,
} from "../src/reasoning.js";
import { SUITES } from "../src/suites/index.js";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const AGENTS_ROOT = path.join(ROOT, "agents");
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const REQUIRED_HEADINGS = [
  /^## Mission$/m,
  /^## Inputs and preconditions$/m,
  /^## Allowed tools$/m,
  /^## (?:Outputs|Outputs and handoff)$/m,
  /^## Quality gates$/m,
  /^## .*(?:Failure|Stop|Fallback)/mi,
];

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`Cannot parse ${path.relative(ROOT, file)}: ${error.message}`);
  }
}

function resolveInside(base, relative, label) {
  if (typeof relative !== "string" || !relative.trim() || path.isAbsolute(relative)) throw new Error(`${label} must be a repository-relative path`);
  const resolved = path.resolve(base, relative);
  if (!resolved.startsWith(`${base}${path.sep}`)) throw new Error(`${label} escapes ${path.relative(ROOT, base) || "."}: ${relative}`);
  return resolved;
}

function assertUnique(values, label) {
  const duplicates = values.filter((value, index) => values.indexOf(value) !== index);
  if (duplicates.length) throw new Error(`${label} contains duplicates: ${[...new Set(duplicates)].join(", ")}`);
}

function section(text, heading) {
  const marker = `## ${heading}`;
  const start = text.indexOf(marker);
  if (start < 0) return "";
  const contentStart = text.indexOf("\n", start) + 1;
  const nextHeading = text.indexOf("\n## ", contentStart);
  return text.slice(contentStart, nextHeading < 0 ? text.length : nextHeading);
}

export function validateAgentAssets() {
  validateAgentDefinition(QUALITYLAB_AGENT);
  if (!HASH_PATTERN.test(AGENT_DEFINITION_HASH)) throw new Error("Composite agent definition hash is invalid");
  assertUnique(AGENT_RESOURCE_FILES, "Agent resources");

  const definitions = [
    { id: "orchestrator", definition: QUALITYLAB_AGENT.orchestratorDefinition },
    ...QUALITYLAB_AGENT.roles,
  ];
  assertUnique(definitions.map((role) => role.id), "Agent role IDs");
  assertUnique(definitions.map((role) => role.definition), "Agent definition paths");

  const registryPath = resolveInside(AGENTS_ROOT, QUALITYLAB_AGENT.toolRegistry, "Tool registry");
  const registry = readJson(registryPath);
  if (!Number.isInteger(registry.version) || registry.version < 1 || !Array.isArray(registry.tools) || !registry.tools.length) {
    throw new Error("Tool registry requires a positive version and non-empty tools array");
  }
  assertUnique(registry.tools.map((tool) => tool.id), "Tool IDs");
  const allowedRoles = new Set(definitions.map((role) => role.id));
  const toolIds = new Set(registry.tools.map((tool) => tool.id));
  for (const tool of registry.tools) {
    if (!/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/.test(tool.id)) throw new Error(`Invalid tool ID: ${tool.id}`);
    if (!Array.isArray(tool.allowedRoles) || !tool.allowedRoles.length) throw new Error(`Tool ${tool.id} requires allowedRoles`);
    for (const role of tool.allowedRoles) if (!allowedRoles.has(role)) throw new Error(`Tool ${tool.id} allows unknown role: ${role}`);
    const implementation = resolveInside(ROOT, tool.implementation, `Tool ${tool.id} implementation`);
    if (!existsSync(implementation) || !statSync(implementation).isFile()) throw new Error(`Tool ${tool.id} implementation does not exist: ${tool.implementation}`);
  }

  for (const role of definitions) {
    const file = resolveInside(AGENTS_ROOT, role.definition, `Role ${role.id} definition`);
    if (!existsSync(file) || !statSync(file).isFile()) throw new Error(`Role ${role.id} definition does not exist: ${role.definition}`);
    if (role.runtime) {
      const runtime = resolveInside(ROOT, role.runtime, `Role ${role.id} runtime`);
      if (!existsSync(runtime) || !statSync(runtime).isFile()) throw new Error(`Role ${role.id} runtime does not exist: ${role.runtime}`);
    }
    const text = readFileSync(file, "utf8");
    for (const heading of REQUIRED_HEADINGS) if (!heading.test(text)) throw new Error(`Role ${role.id} is missing required heading ${heading}`);
    const declared = section(text, "Allowed tools")
      .split("\n")
      .filter((line) => /^\s*-\s/.test(line))
      .flatMap((line) => [...line.matchAll(/`([a-z][a-z0-9-]*\.[a-z][a-z0-9-]*)`/g)].map((match) => match[1]));
    if (!declared.length) throw new Error(`Role ${role.id} does not declare any allowed tools`);
    for (const toolId of declared) {
      if (!toolIds.has(toolId)) throw new Error(`Role ${role.id} references unregistered tool: ${toolId}`);
      const tool = registry.tools.find((candidate) => candidate.id === toolId);
      if (!tool.allowedRoles.includes(role.id)) throw new Error(`Role ${role.id} is not authorized for tool: ${toolId}`);
    }
  }

  const schemaPath = resolveInside(AGENTS_ROOT, QUALITYLAB_AGENT.handoffSchema, "Handoff schema");
  const schema = readJson(schemaPath);
  if (schema.properties?.protocol?.const !== "qualitylab-agent-handoff-v1") throw new Error("Handoff schema protocol is invalid");
  if (schema.additionalProperties !== false || !Array.isArray(schema.required)) throw new Error("Handoff schema must be strict and declare required fields");
  if (schema.properties?.artifacts?.items?.additionalProperties !== false || schema.properties?.quality_gates?.items?.additionalProperties !== false) {
    throw new Error("Handoff schema artifact and quality-gate records must reject additional properties");
  }
  for (const field of ["protocol", "run_id", "phase", "from_role", "to_role", "status", "artifacts", "quality_gates"]) {
    if (!schema.required.includes(field)) throw new Error(`Handoff schema does not require ${field}`);
  }

  const executableSuites = SUITES.map((suite) => suite.name).sort();
  const policySuites = Object.keys(QUALITYLAB_AGENT.suitePolicies).sort();
  assertUnique(executableSuites, "Executable suite names");
  if (JSON.stringify(executableSuites) !== JSON.stringify(policySuites)) {
    throw new Error(`Suite policy mismatch: executable=${executableSuites.join(",")} policies=${policySuites.join(",")}`);
  }

  return {
    status: "passed",
    agentId: QUALITYLAB_AGENT.id,
    definitionVersion: QUALITYLAB_AGENT.version,
    definitionHash: AGENT_DEFINITION_HASH,
    specialistRoles: QUALITYLAB_AGENT.roles.length,
    definitionFiles: definitions.length,
    tools: registry.tools.length,
    suites: executableSuites.length,
    resources: AGENT_RESOURCE_FILES.length,
  };
}

function isDirectExecution() {
  return process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isDirectExecution()) {
  try {
    console.log(JSON.stringify(validateAgentAssets(), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ status: "failed", error: error.message }, null, 2));
    process.exitCode = 1;
  }
}
