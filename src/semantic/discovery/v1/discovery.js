import worker from "../worker.cjs";
import { roles, fields, decide, fixedChecks, checkResponse } from "../validate.js";
import { claimId, validatePacket, validateEnvelope } from "./contract.js";

export function requestFor(role, evidence, proposals) {
  const permitted = {
    concept: ["requirement", "declaration"],
    rule: ["requirement", "declaration"],
    workflow: ["navigation"],
  };
  const rows = permitted[role] ? evidence.filter(row => permitted[role].includes(row.kind)) : evidence;
  return { role, evidence: rows, ...(proposals && { proposals }) };
}

export function validatePass(request, result) {
  if (request.role === "challenger") return checkResponse(request.role, result);
  return validateEnvelope(request.role, { version: 1, candidates: result }, request.evidence);
}

export function review(packet, byRole, objections) {
  const decisions = decide(packet.evidence, byRole, objections).map(row => ({ ...row, id: claimId(packet, row) }));
  decisions.sort((a,b) => a.id.localeCompare(b.id));
  const checks = fixedChecks(packet, decisions);
  return { decisions, ...checks };
}

export function answers({ decisions, accepted, missingRules }) {
  const unique = values => [...new Map(values.map(value => [JSON.stringify(value),value])).values()];
  const pairs = type => unique(accepted.filter(c => c.type === type).map(c => [c.subject,c.value]));
  const questions = {
    concepts: unique(accepted.filter(c => c.type === "concept").map(c => c.subject)),
    relationships: pairs("relationship"),
    exceptions: unique(accepted.filter(c => c.type === "rule" && c.exception).map(c => [c.subject,c.exception])),
    observations: pairs("workflow"),
    disputed: unique(decisions.filter(c => c.disposition === "disputed").map(c => c.evidence)),
    gaps: missingRules,
  };
  // The evaluation protocol collapses provisional interpretations to unknown.
  const claims = decisions.map(row => ({
    ...Object.fromEntries([...fields,"domain"].map(key => [key,row[key]])),
    disposition: row.disposition === "hypothesis" ? "unknown" : row.disposition,
  }));
  return { claims, questions };
}

// Trusted synthetic producer. The application path runs each role in a new
// sandbox. This pure entry point has no project, ledger or evaluator handles.
export function deterministic(packet) {
  const { evidence } = validatePacket(packet);
  const groups = {};
  for (const role of roles) {
    const request = requestFor(role, evidence);
    groups[role] = validatePass(request, worker.extract(role, request.evidence));
  }
  const proposals = roles.flatMap(role => groups[role]);
  const critic = requestFor("challenger", evidence, proposals);
  return review(packet, groups, validatePass(critic, worker.challenge(evidence, proposals)));
}
