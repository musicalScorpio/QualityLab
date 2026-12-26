// Evaluator-side rehearsal only. There is deliberately no billing or
// provider client in this module. Freeze every attempt before comparison.
import { performance } from "node:perf_hooks";
import { sha256 } from "../../src/tools/hash.js";
import { plans, extractPacket } from "../../src/semantic/discovery/v1/session.js";
import { limits } from "../../src/semantic/discovery/v1/ledger.js";
import { publicPacket } from "../../src/semantic/discovery/v1/packet.js";
import worker from "../../src/semantic/discovery/worker.cjs";

export const ceiling = Object.freeze({ calls:18, retries:0, overageMicros:0, repeats:3 });
export const schedule = Object.freeze(Array.from({length:ceiling.repeats}, (_,round) =>
  Object.keys(plans).map(strategy => Object.freeze({ strategy, repeat:round+1,
    calls: strategy === "baseline" ? 0 : plans[strategy].length })) ).flat());

export function eligibility() {
  const planned = schedule.reduce((n,r) => n+r.calls,0);
  if (planned !== ceiling.calls) throw new Error("Unapproved trial schedule");
  return { status:"blocked", ceiling, planned, calls:0, retries:0, overageMicros:0,
    reasons:["Subscription-only billing and zero provider retries cannot be enforced by the installed CLI",
      "No verified restricted provider transport"] };
}

export async function rehearse(input) {
  const packet = publicPacket(input);
  const digest = sha256(packet);
  const budget = limits({ passes:3 });
  const receipts = [];
  const hashes = new Set();
  for (const trial of schedule) {
    const start = performance.now();
    const simulated = {
      infer: ({role,evidence,proposals}) => role === "challenger"
        ? worker.challenge(evidence,proposals) : worker.extract(role,evidence),
    };
    const ledger = { step: (_role, _request, run) => run() };
    const { decisions, proposals, accepted, unresolved, missingRules } =
      await extractPacket(packet,simulated,ledger,trial.strategy,budget);
    const output = sha256(decisions);
    hashes.add(output);
    receipts.push({ ...trial, simulatedPasses:proposals.records.length, packet:digest, output,
      elapsedMs:performance.now()-start, accepted:accepted.length, unresolved:unresolved.length,
      gaps:missingRules.length, providerCalls:0, tokens:0, costMicros:0 });
  }
  return { mode:"deterministic rehearsal", receipts, distinctOutputs:hashes.size, live:eligibility() };
}
