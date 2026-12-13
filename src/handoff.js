import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { QUALITYLAB_AGENT } from "./reasoning.js";
import { sha256 } from "./tools/hash.js";

const SCHEMA_FILE = fileURLToPath(new URL("../agents/schemas/handoff.schema.json", import.meta.url));
const HANDOFF_SCHEMA = JSON.parse(readFileSync(SCHEMA_FILE, "utf8"));
const PROTOCOL = HANDOFF_SCHEMA.properties.protocol.const;
const STATUSES = new Set(HANDOFF_SCHEMA.properties.status.enum);
const ROLES = new Set(["orchestrator", ...QUALITYLAB_AGENT.roles.map((role) => role.id)]);
const REQUIRED_FIELDS = new Set(HANDOFF_SCHEMA.required);
const ALLOWED_FIELDS = new Set(Object.keys(HANDOFF_SCHEMA.properties));
const ARTIFACT_SCHEMA = HANDOFF_SCHEMA.properties.artifacts.items;
const ARTIFACT_FIELDS = new Set(Object.keys(ARTIFACT_SCHEMA.properties));
const PATH_PATTERN = new RegExp(ARTIFACT_SCHEMA.properties.path.pattern);
const HASH_PATTERN = new RegExp(ARTIFACT_SCHEMA.properties.sha256.pattern);
const QUALITY_GATE_SCHEMA = HANDOFF_SCHEMA.properties.quality_gates.items;
const QUALITY_GATE_FIELDS = new Set(Object.keys(QUALITY_GATE_SCHEMA.properties));
const QUALITY_GATE_STATUSES = new Set(QUALITY_GATE_SCHEMA.properties.status.enum);

function assertString(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Agent handoff ${label} must be a non-empty string`);
}

function assertStringArray(value, label) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`Agent handoff ${label} must be an array of strings`);
  }
}

function validateRelativePath(value) {
  assertString(value, "artifact path");
  if (value.includes("\\") || path.posix.isAbsolute(value) || !PATH_PATTERN.test(value)) throw new Error(`Agent handoff artifact path must be run-relative: ${value}`);
  const normalized = path.posix.normalize(value);
  if (normalized === ".." || normalized.startsWith("../") || normalized !== value) {
    throw new Error(`Agent handoff artifact path is not canonical: ${value}`);
  }
}

export function validateHandoff(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Agent handoff must be an object");
  for (const field of REQUIRED_FIELDS) if (!(field in value)) throw new Error(`Agent handoff is missing ${field}`);
  for (const field of Object.keys(value)) if (!ALLOWED_FIELDS.has(field)) throw new Error(`Agent handoff contains unknown field: ${field}`);
  if (value.protocol !== PROTOCOL) throw new Error(`Agent handoff protocol must be ${PROTOCOL}`);
  assertString(value.run_id, "run_id");
  if (!QUALITYLAB_AGENT.lifecycle.includes(value.phase)) throw new Error(`Agent handoff phase is invalid: ${value.phase}`);
  if (!ROLES.has(value.from_role)) throw new Error(`Agent handoff from_role is invalid: ${value.from_role}`);
  if (!ROLES.has(value.to_role)) throw new Error(`Agent handoff to_role is invalid: ${value.to_role}`);
  if (value.from_role === value.to_role) throw new Error("Agent handoff roles must be different");
  if (!STATUSES.has(value.status)) throw new Error(`Agent handoff status is invalid: ${value.status}`);
  if (!Array.isArray(value.artifacts)) throw new Error("Agent handoff artifacts must be an array");
  for (const artifact of value.artifacts) {
    if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) throw new Error("Agent handoff artifact must be an object");
    if (Object.keys(artifact).some((field) => !ARTIFACT_FIELDS.has(field))) throw new Error("Agent handoff artifact contains an unknown field");
    assertString(artifact.type, "artifact type");
    validateRelativePath(artifact.path);
    if (!HASH_PATTERN.test(artifact.sha256)) throw new Error(`Agent handoff artifact has an invalid SHA-256: ${artifact.path}`);
  }
  for (const field of ["assumptions", "blockers", "gaps"]) assertStringArray(value[field], field);
  if (!Array.isArray(value.quality_gates) || !value.quality_gates.length) throw new Error("Agent handoff requires at least one quality gate");
  for (const gate of value.quality_gates) {
    if (!gate || typeof gate !== "object" || Array.isArray(gate)) throw new Error("Agent handoff quality gate must be an object");
    if (Object.keys(gate).some((field) => !QUALITY_GATE_FIELDS.has(field))) throw new Error("Agent handoff quality gate contains an unknown field");
    assertString(gate.name, "quality gate name");
    if (!QUALITY_GATE_STATUSES.has(gate.status)) throw new Error(`Agent handoff quality gate status is invalid: ${gate.status}`);
    if (gate.detail != null && typeof gate.detail !== "string") throw new Error("Agent handoff quality gate detail must be a string or null");
  }
  if (value.status === "ready" && value.quality_gates.some((gate) => gate.status === "failed")) {
    throw new Error("A ready agent handoff cannot contain a failed quality gate");
  }
  return value;
}

export function artifactReferences(runContext, specifications) {
  return specifications.flatMap((specification) => {
    validateRelativePath(specification.path);
    const absolute = path.resolve(runContext.runDir, specification.path);
    if (!absolute.startsWith(`${runContext.runDir}${path.sep}`)) throw new Error(`Handoff artifact escapes run directory: ${specification.path}`);
    if (!existsSync(absolute)) {
      if (specification.optional === true) return [];
      throw new Error(`Required handoff artifact does not exist: ${specification.path}`);
    }
    if (!statSync(absolute).isFile()) throw new Error(`Handoff artifact is not a file: ${specification.path}`);
    return [{ type: specification.type, path: specification.path, sha256: sha256(readFileSync(absolute)) }];
  });
}

export function writeHandoff(runContext, handoff) {
  const validated = validateHandoff({ protocol: PROTOCOL, ...handoff });
  if (validated.run_id !== runContext.runId) throw new Error("Agent handoff run_id does not match the active run");
  const sequence = runContext.nextSequence("handoff");
  const filename = `${String(sequence).padStart(3, "0")}-${validated.from_role}-to-${validated.to_role}.json`;
  const relativePath = `handoffs/${filename}`;
  const artifactId = runContext.writeJson(relativePath, validated, "agent-handoff");
  runContext.event({
    phase: validated.phase,
    level: validated.status === "ready" ? "info" : "error",
    event: "agent_handoff_recorded",
    message: `${validated.from_role} to ${validated.to_role}: ${validated.status}`,
    data: { artifactId, path: relativePath, qualityGates: validated.quality_gates },
  });
  return { artifactId, relativePath, handoff: validated };
}
