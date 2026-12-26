// Evaluation-only. This broker never runs discovery, contacts an application
// or reads a target file until the independent gates and scope are present.
import path from "node:path";
import { openFrozenRun } from "../../src/semantic/artifacts.js";
import { registeredPacket } from "../../src/semantic/discovery/v1/packet.js";
import { sha256 } from "../../src/tools/hash.js";

export function prerequisites({ publicScore, independent, trials, isolation, scope } = {}) {
  const blockers = [];
  if (publicScore?.passed !== true) blockers.push("synthetic quality");
  if (independent?.passed !== true) blockers.push("sealed independent evaluation");
  if (isolation?.passed !== true) blockers.push("worker containment");
  if (trials?.passed !== true || trials.calls !== 18 || trials.retries !== 0 ||
      trials.overageMicros !== 0 || trials.provider !== "codex") blockers.push("matched subscription trials");
  if (!scope || !path.isAbsolute(scope.root ?? "") || !path.isAbsolute(scope.policy ?? "") ||
      !scope.runId || !scope.revision || !scope.tenant || !scope.role ||
      scope.requests !== 0 || scope.resets !== 0 || scope.mode !== "frozen-read-only") {
    blockers.push("approved offline scope");
  }
  return blockers;
}

// Internal helper for the trusted release evaluator. This preflight can return
// eligibility, never a live grant. Traffic requires separate operator scope.
export async function assessPilot(review) {
  const blocked = reasons => ({ status:"blocked", reasons, requests:0, resets:0, modelCalls:0 });
  const reasons = prerequisites(review);
  if (reasons.length) return blocked(reasons);
  const { root, runId, policy, tenant, role, revision } = review.scope;
  let active;
  try {
    active = await openFrozenRun(root,runId);
    const packet = await registeredPacket(active.root,runId,active.db,policy);
    if (tenant !== packet.tenant || role !== packet.role || revision !== packet.revision) return blocked(["scope mismatch"]);
    const authoritative = packet.evidence.filter(item =>
      item.kind === "declaration" || (item.kind === "requirement" && item.authority === "specification"));
    if (!authoritative.length) return blocked(["insufficient approved intent"]);
    return { status:"eligible-offline", runId, digest:sha256(packet), intent:authoritative.length,
      requests:0, resets:0, modelCalls:0 };
  } catch {
    return blocked(["missing or unverified registered inputs"]);
  } finally { active?.db.close(); }
}
