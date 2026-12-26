import { sha256 } from "../../../tools/hash.js";
import { roles, roleFor } from "../validate.js";
import { requestFor, validatePass, review } from "./discovery.js";
import { publicPacket } from "./packet.js";
import { limits, boundedInference } from "./ledger.js";

export const plans = Object.freeze({
  baseline: ["concept", "rule", "workflow"],
  single: ["single"],
  multi: ["concept", "relations"],
  reviewed: ["concept", "relations", "challenger"],
});

export async function extractPacket(input, session, ledger, strategy = "reviewed", budget = limits()) {
  const packet = publicPacket(input);
  if (!Object.hasOwn(plans,strategy) || plans[strategy].length > budget.passes) throw new Error("Invalid discovery schedule");
  const deadline = Date.now() + budget.ms;
  const groups = Object.fromEntries(roles.map(role => [role, []]));
  let objections = [], count = 0;
  const records = [];
  for (const role of plans[strategy]) {
    // The critic receives no producer identity, confidence or decision.
    const proposals = role === "challenger" ? roles.flatMap(key => groups[key]) : undefined;
    const request = requestFor(role, packet.evidence, proposals);
    const parse = output => validatePass(request, output);
    const start = Date.now();
    const result = await ledger.step(role, request, () =>
      boundedInference(session.infer, request, deadline, budget, parse));
    // Replay is subject to exactly the same validation as the original reply.
    const rows = parse(result);
    if (role === "challenger") objections = rows;
    else {
      count += rows.length;
      if (count > budget.candidates) throw new Error("Candidate ceiling exceeded");
      for (const row of rows) {
        groups[roleFor(row.type)].push(row);
      }
    }
    records.push({ role, input: sha256(request), output: sha256(rows), count: rows.length, elapsedMs: Date.now() - start });
  }
  return { ...review(packet,groups,objections), proposals: { strategy, groups, objections, records } };
}
