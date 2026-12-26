import { sha256 } from "../../tools/hash.js";
import { containsCredentialMaterial } from "../../tools/secrets.js";
import worker from "./worker.cjs";

export const roles = ["concept", "rule", "workflow"];
const kinds = { concept: ["concept", "relationship", "attribute", "role"], rule: ["rule", "question"], workflow: ["workflow", "state"] };
export const fields = ["evidence", "type", "subject", "predicate", "value", "scope", "condition", "exception", "unit"];
const validString = value => typeof value === "string" && !containsCredentialMaterial(value) && value.length <= 256 && !/[\x00-\x1f<>]/.test(value);

export function roleFor(type) {
  const role = roles.find(name => kinds[name].includes(type));
  if (!role) throw new Error("Unknown candidate type");
  return role;
}

export function checkResponse(role, response) {
  if (!Array.isArray(response) || response.length > 128) throw new Error("Invalid proposal count");
  for (const row of response) {
    if (!row || typeof row !== "object") throw new Error("Malformed response");
    if (role === "challenger") {
      if (Object.keys(row).length !== 2 || !Number.isSafeInteger(row.index) || row.index < 0 ||
          !["authority", "exception", "negation", "ambiguous", "uncited"].includes(row.reason)) throw new Error("Invalid challenge");
    } else if (Object.keys(row).length !== fields.length || !fields.every(k => Object.hasOwn(row, k) && validString(row[k])) ||
               !kinds[role]?.includes(row.type) || !row.subject || !row.value || !row.predicate) {
      throw new Error("Invalid proposal");
    }
  }
  return response;
}

// Reconstruct critical qualifiers independently of candidate generation. A
// model or parser regression cannot authorize a different actor, bound or polarity.
function independentlyGrounded(item, claim) {
  if (item.kind === "navigation") return claim.type === "workflow" && claim.scope === item.actor &&
    claim.subject === item.from && claim.value === item.to && claim.predicate === "navigatesTo";
  if (item.kind === "declaration") {
    if (claim.type === "attribute") return claim.subject === item.operation && claim.scope === item.direction &&
      claim.value === item.field && claim.unit === item.dataType;
    return claim.subject === item.field && claim.scope === item.operation + " " + item.direction &&
      claim.unit === item.dataType && Object.hasOwn(item.constraints, claim.predicate) &&
      JSON.stringify(item.constraints[claim.predicate]) === claim.value;
  }
  if (item.kind !== "requirement") return false;
  if (claim.type !== "rule") return item.text.includes(claim.subject) && item.text.includes(claim.value);
  const { subject, predicate, scope, condition, exception, value, unit } = claim;
  const sentence = item.text.replace(/^(?:A|An|Each|Every) /, "");
  const bound = { maxCount: "at most", minCount: "at least", exactCount: "exactly" }[predicate];
  if (bound) {
    const tail = " have " + bound + " " + value + " " + subject + (condition ? " " + condition : "") + ".";
    const main = [scope + " may", scope + " must"].map(actor => actor + tail);
    const suffixes = exception ? [" is exempt.", " are exempt."].map(end => " " + exception + end) : [""];
    return unit === "count" && main.some(start => suffixes.some(end => start + end === sentence));
  }
  if (predicate === "forbidden") return sentence === subject + " must not " + value + ".";
  if (predicate === "allowed") return sentence === subject + " may " + value + ".";
  if (predicate === "obligatory") return sentence === subject + " must " + value + ".";
  if (predicate === "requires") return sentence === subject + " requires " + value +
    (condition ? " when " + condition.replace(" = ", " is ") : "") + ".";
  if (["transition", "forbidTransition"].includes(predicate)) {
    return sentence === subject + (predicate === "transition" ? " may" : " must not") + " transition from " + condition + " to " + value + ".";
  }
  const comparison = { lt: "less than", gt: "greater than", eq: "equal to" }[predicate];
  return Boolean(comparison) && sentence === scope + "." + subject + " must be " + comparison + " " + value + " in " + unit + ".";
}

function conflicts(a, b) {
  if (a.id === b.id || a.type !== "rule" || b.type !== "rule" ||
      ["subject", "scope", "condition", "exception", "unit", "domain"].some(key => a[key] !== b[key])) return false;
  const lower = ["minCount", "minimum", "exactCount"], upper = ["maxCount", "maximum", "exactCount"];
  if (lower.includes(a.predicate) && upper.includes(b.predicate) && Number(a.value) > Number(b.value)) return true;
  if (a.predicate === b.predicate && ["minCount","maxCount","minimum","maximum","enum"].includes(a.predicate)) return a.value !== b.value;
  return a.value === b.value && ((a.predicate === "forbidden" && ["allowed", "obligatory"].includes(b.predicate)) ||
    (a.predicate === "transition" && b.predicate === "forbidTransition") ||
    (a.predicate === "lt" && ["gt", "eq"].includes(b.predicate)) || (a.predicate === "gt" && b.predicate === "eq"));
}

export function decide(evidence, byRole, challenges) {
  if (new Set(evidence.map(e => e.id)).size !== evidence.length) throw new Error("Duplicate evidence");
  const sources = new Map(evidence.map(item => [item.id, item]));
  const proposals = roles.flatMap(role => checkResponse(role, byRole[role]));
  checkResponse("challenger", challenges);
  if (challenges.some(c => c.index >= proposals.length)) throw new Error("Unknown challenge target");
  const decisions = new Map();
  for (const [index, claim] of proposals.entries()) {
    const item = sources.get(claim.evidence);
    const role = roles.find(name => kinds[name].includes(claim.type));
    const known = item && worker.extract(role, [item]).some(candidate => fields.every(key => candidate[key] === claim[key]));
    const objections = challenges.filter(c => c.index === index).map(c => c.reason);
    const domain = item?.scope || "";
    let disposition = "rejected", reason = "invalid-evidence";
    // Proposed entity labels outside the grammar can be grounded directly
    // in explicit definition headers. Authority still comes from the broker.
    const declaredName = item?.kind === "requirement" && claim.type === "concept" &&
      claim.predicate === "named" && claim.subject === claim.value &&
      !claim.scope && !claim.condition && !claim.exception && !claim.unit &&
      /^[a-zA-Z][\w -]{0,79}$/.test(claim.subject) &&
      [" is defined as ", " means "].some(separator => item.text.startsWith(claim.subject + separator));
    if ((known || declaredName) && independentlyGrounded(item, claim) && !objections.length && (claim.type === "concept" || item.authority !== "vocabulary")) {
      disposition = claim.type === "workflow" ? "observed" : "supported";
      reason = item.kind;
    } else if (item && claim.type !== "workflow" && item.kind === "requirement" &&
        [claim.subject, claim.value].every(word => item.text.toLowerCase().includes(word.toLowerCase()))) {
      disposition = "hypothesis";
      reason = objections.length ? "challenged" : "unverified-interpretation";
    }
    const normalized = Object.fromEntries(fields.map(key => [key, claim[key]]));
    const id = sha256([normalized, domain]);
    const prior = decisions.get(id);
    if (!prior || objections.length) decisions.set(id, { id, ...normalized, domain, disposition, reason, objections });
  }
  const rows = [...decisions.values()].sort((a, b) => a.id.localeCompare(b.id));
  const supported = rows.filter(row => row.disposition === "supported");
  for (const a of supported) {
    for (const b of supported) {
      if (conflicts(a, b)) {
        a.disposition = b.disposition = "disputed";
        a.reason = b.reason = "conflicting-evidence";
      }
    }
  }
  return rows;
}

export function fixedChecks(packet, decisions) {
  const accepted = decisions.filter(d => ["observed", "supported"].includes(d.disposition));
  const covered = new Set(accepted.filter(d => d.type === "rule").map(d => d.evidence));
  return {
    accepted,
    unresolved: decisions.filter(d => !accepted.includes(d)),
    missingRules: packet.evidence.filter(e => e.kind === "requirement" && e.authority === "specification" && !covered.has(e.id)).map(e => e.id),
  };
}
