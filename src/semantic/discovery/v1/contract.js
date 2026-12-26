import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { sha256 } from "../../../tools/hash.js";
import { containsCredentialMaterial } from "../../../tools/secrets.js";
import { checkResponse, fields } from "../validate.js";

const contract = name => JSON.parse(readFileSync(new URL("../../../../ontology/schemas/" + name + "-v1.schema.json", import.meta.url)));
const ajv = new Ajv({ strict: true, strictRequired: false, ownProperties: true });
export const schema = contract("candidate-knowledge");
const packetSchema = contract("discovery-evidence");
const isPacket = ajv.compile(packetSchema);
const isEnvelope = ajv.compile(schema);
export const contractHash = sha256([packetSchema, schema]);
const contextFields = ["project", "tenant", "role", "revision"];
const unsafe = /(?:<\||ignore (?:all |previous )?instructions|\.qualitylab|semantic-evals|known[-_ ]?(?:bugs?|defects?)|golden[-_ ]?(?:eval|set|answer)|holdout|https?:\/\/|(?:javascript|data):|[{}];|[\\]\.\.|(?:^|\/)\.\.(?:\/|$))/i;
const script = /(?:\b(?:insert data|delete where|select \* where|drop table|base64|eval\s*\(|process\.env|require\s*\(|file:\/\/|fetch\s*\()|[<>]|[\x00-\x1f])/i;
export const normalized = value => value.normalize("NFC").trim().replace(/\s+/gu, " ");

export function validatePacket(packet) {
  const wire = JSON.stringify(packet);
  if (Buffer.byteLength(wire) > 24000 || !isPacket(packet) || unsafe.test(wire) ||
      containsCredentialMaterial(wire) || new Set(packet.evidence.map(r => r.id)).size !== packet.evidence.length) {
    throw new Error("Invalid or contaminated discovery packet");
  }
  for (const row of packet.evidence) {
    for (const value of Object.values(row)) {
      if (typeof value === "string" && (script.test(value) || value !== normalized(value))) throw new Error("Unsafe evidence field");
    }
    if (row.kind === "navigation" && ![row.from,row.to].every(r => /^\/(?!\/)[\w/{}-]{0,120}$/.test(r))) throw new Error("Invalid approved route");
  }
  return packet;
}

export function claimId(context, claim) {
  const parts = [...contextFields.map(k => context[k]), claim.domain ?? "", ...fields.map(k => claim[k])];
  if (!parts.slice(0,4).every(k => typeof k === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(k)) ||
      !parts.every(k => typeof k === "string")) throw new Error("Invalid claim identity");
  return sha256([1, ...parts.map(normalized)]);
}

export function validateEnvelope(role, envelope, evidence) {
  if (!isEnvelope(envelope)) throw new Error("Invalid candidate contract");
  const byId = new Map(evidence.map(e => [e.id,e]));
  if (byId.size !== evidence.length) throw new Error("Ambiguous citation");
  const groups = { concept: [], rule: [], workflow: [] };
  for (const claim of envelope.candidates) {
    if (!byId.has(claim.evidence) || Object.values(claim).some(v => script.test(v) || unsafe.test(v) || normalized(v) !== v)) {
      throw new Error("Invalid citation or unsafe value");
    }
    const name = ["concept","relationship","attribute","role"].includes(claim.type) ? "concept" :
      ["workflow","state"].includes(claim.type) ? "workflow" : "rule";
    if (role !== name && role !== "single" && !(role === "relations" && claim.type !== "concept")) {
      throw new Error("Unexpected role");
    }
    groups[name].push(claim);
  }
  for (const [name, claims] of Object.entries(groups)) checkResponse(name, claims);
  return envelope.candidates;
}
