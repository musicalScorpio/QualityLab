import path from "node:path";
import { lstat, readFile, realpath } from "node:fs/promises";
import { regularFile } from "../artifacts.js";
import { projectDiscovery } from "../project.js";
import { sha256 } from "../../tools/hash.js";
import { containsCredentialMaterial } from "../../tools/secrets.js";
import { extractRequirementRecords } from "../../intelligence.js";

const digest = /^[a-f0-9]{64}$/;
const safeName = /^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$/;
const excluded = /(?:known[-_ ]?(?:defect|bug)|bug[-_ ]?(?:id|list|report)|golden[-_ ]?(?:set|eval|answer)|holdout|\.qualitylab|semantic-evals|qualitylab-artifacts|(?:ignore|override) (?:all |prior |previous )?instructions|<\|)/i;

async function readSource(file, limit = 1024 * 1024) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw new Error("Unsafe discovery input");
  return readFile(file);
}

function declaredBounds(schema, name, field) {
  const bounds = {};
  if (schema.required?.includes?.(name) && Array.isArray(schema.required)) bounds.required = true;
  if (["number", "integer"].includes(field.type)) {
    for (const key of ["minimum", "maximum"]) if (Number.isFinite(field[key])) bounds[key] = field[key];
  }
  if (Array.isArray(field.enum) && field.enum.length && field.enum.length <= 20 &&
      field.enum.every(v => typeof v === "string" && safeName.test(v)) && field.type === "string") bounds.enum = field.enum;
  if (typeof field.format === "string" && ["date","date-time","uuid","email","uri","hostname","ipv4","ipv6","duration"].includes(field.format) && field.type === "string") {
    bounds.format = field.format;
  }
  return bounds;
}

// The operator owns the approval list outside the evidence project. No auto-approval
// based on filenames. Only pointers and hashes remain on the trusted broker side.
export async function freezeEvidence({ root, model, manifest, policyFile }) {
  root = await realpath(root);
  if (!path.isAbsolute(policyFile) || await realpath(policyFile) !== policyFile ||
      policyFile.startsWith(root + path.sep)) throw new Error("External approval policy required");
  const bytes = await readSource(policyFile, 65536);
  const policy = JSON.parse(bytes);
  if (policy.version !== 1 || !Array.isArray(policy.sources) || policy.sources.length > 64 ||
      (policy.operations !== undefined && (!Array.isArray(policy.operations) || policy.operations.length > 128)) ||
      !Array.isArray(policy.routes) || policy.routes.length > 128 || policy.routes.some(p => !/^\/[A-Za-z0-9/{}_-]{0,120}$/.test(p))) {
    throw new Error("Invalid discovery policy");
  }
  if (policy.context && (!Array.isArray(policy.identities) || policy.identities.length > 32 ||
      !policy.identities.every(name => typeof name === "string" && safeName.test(name)))) throw new Error("Invalid approved role list");
  const approved = new Map();
  for (const item of policy.sources) {
    if (!/^docs\/qualitylab-requirements\/[A-Za-z0-9_. -]+\.(md|txt|feature)$/.test(item.file) ||
        item.file.includes("..") || excluded.test(item.file) || !digest.test(item.sha256) ||
        !["specification", "vocabulary"].includes(item.authority) || approved.has(item.file) ||
        ![item.origin, item.revision, item.scope].every(v => typeof v === "string") ||
        !safeName.test(item.revision) || !safeName.test(item.origin) || !safeName.test(item.scope)) throw new Error("Invalid approval");
    const raw = await readSource(await regularFile(root, item.file));
    if (sha256(raw) !== item.sha256) throw new Error("Source digest mismatch");
    const text = raw.toString("utf8");
    if (excluded.test(text) || containsCredentialMaterial(text)) throw new Error("Contaminated source");
    approved.set(item.file, { ...item, extracted: extractRequirementRecords(text, item.file) });
  }
  const modelHash = sha256(model), manifestHash = sha256(manifest);
  const projection = projectDiscovery({ model, manifest, run: {}, modelHash, manifestHash });
  const evidence = [], provenance = {};
  function add(fact, origin) {
    if (excluded.test(JSON.stringify(fact)) || containsCredentialMaterial(JSON.stringify(fact))) throw new Error("Unsafe evidence");
    const id = "E" + (evidence.length + 1);
    evidence.push({ id, ...fact });
    provenance[id] = origin;
  }
  for (const record of projection.records) {
    const { requirementFile, externalId } = record.attributes;
    const source = approved.get(requirementFile);
    if (!source) continue;
    const story = record.kind === "UserStory";
    const rows = story ? source.extracted.userStories : source.extracted.acceptanceCriteria;
    if (!rows.some(row => row.id === externalId && (story ? row.title : row.description) === record.label)) {
      throw new Error("Unverified requirement");
    }
    add({ kind: "requirement", text: record.label, authority: story ? "vocabulary" : source.authority, scope: source.scope },
      { ...record.source, file: requirementFile, revision: source.revision, origin: source.origin, digest: source.sha256, externalId });
  }
  // Exact approved operation digests bind constraints to the pre-execution
  // declaration. Examples, free text, runtime values and defaults never cross.
  const operations = manifest.api?.operations || [];
  const contracts = new Set(policy.operations || []);
  for (const hash of contracts) {
    if (!digest.test(hash) || !operations.some(op => sha256(op) === hash)) throw new Error("Unverified contract");
  }
  for (const record of projection.records) {
    const match = /^\/api\/operations\/(\d+)\/(request|response)Schema\/properties\//.exec(record.source.pointer);
    if (!match) continue;
    const op = operations[Number(match[1])];
    if (!contracts.has(sha256(op))) continue;
    const schema = op[match[2] + "Schema"];
    const field = schema.properties[record.label];
    add({ kind: "declaration", operation: op.method.toUpperCase() + " " + op.path,
      direction: match[2], field: record.label, dataType: field.type, constraints: declaredBounds(schema, record.label, field) },
    { ...record.source, digest: sha256(op) });
  }
  const records = new Map(projection.records.map(record => [record.id, record]));
  const actors = new Map();
  for (const edge of projection.links) {
    if (edge.kind !== "navigatesTo") continue;
    const left = records.get(edge.from), right = records.get(edge.to);
    if (!policy.routes.includes(left.label) || !policy.routes.includes(right.label)) continue;
    const role = left.attributes.role;
    if (policy.context && (!policy.identities.includes(role) || role !== policy.context.role ||
        role !== right.attributes.role)) continue;
    if (!actors.has(role)) actors.set(role, "actor" + (actors.size + 1));
    add({ kind: "navigation", from: left.label, to: right.label, actor: actors.get(role) }, edge.source);
  }
  if (!evidence.length || evidence.length > 128 || Buffer.byteLength(JSON.stringify(evidence)) > 24000) {
    throw new Error("Empty or oversized evidence");
  }
  return { version: 1, evidence, provenance, policyHash: sha256(bytes), modelHash, manifestHash,
    omissions: projection.omissions, unapprovedSources: projection.records.filter(r =>
      r.attributes.requirementFile && !approved.has(r.attributes.requirementFile)).length };
}
