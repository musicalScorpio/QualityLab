import { readFile } from "node:fs/promises";
import { sha256 } from "../../../tools/hash.js";
import { freezeEvidence } from "../evidence.js";
import { validatePacket } from "./contract.js";

export function contextFor(input) {
  return Object.fromEntries(["project","tenant","role","revision"].map(k => [k, input[k]]));
}

export function publicPacket(packet) {
  return validatePacket({ version: 1, ...contextFor(packet), evidence: packet.evidence });
}

// A matching registration authenticates bytes, not the authority of their
// contents. Require a separate approval policy and an app-scoped identity.
export async function registeredPacket(root, runId, db, policyFile) {
  const { readRegisteredArtifact, RUN_ID } = await import("../../artifacts.js");
  if (!RUN_ID.test(runId) || typeof policyFile !== "string") throw new Error("Invalid application run");
  const run = db.prepare("SELECT run_id, project_id FROM runs WHERE run_id=? AND finished_at IS NOT NULL AND status IN ('passed','failed','skipped')").get(runId);
  if (!run) throw new Error("Unknown evidence run");
  const active = { root, db, run };
  const model = await readRegisteredArtifact(active, "application-model.json", "application-model");
  const inventory = await readRegisteredArtifact(active, "application-manifest.json", "application-manifest");
  const projection = await freezeEvidence({ root, model: JSON.parse(model.bytes), manifest: JSON.parse(inventory.bytes), policyFile });
  const bytes = await readFile(policyFile);
  if (sha256(bytes) !== projection.policyHash) throw new Error("Changed policy");
  const policy = JSON.parse(bytes);
  const project = sha256(run.project_id);
  const context = policy.context;
  if (!context || context.project !== project || !context.tenant || !context.role || !context.revision) throw new Error("Missing approved project identity");
  if (projection.unapprovedSources) throw new Error("Ambiguous unapproved requirements");
  const validated = publicPacket({ ...context, evidence: projection.evidence });
  for (const item of validated.evidence) {
    const reference = projection.provenance[item.id];
    const artifact = [model, inventory].find(file => file.artifact === reference.artifact);
    if (!artifact) throw new Error("Unregistered citation");
    const pointer = reference.pointer;
    if (!pointer?.startsWith("/") || reference.sha256 !== sha256(JSON.parse(artifact.bytes))) throw new Error("Invalid broker provenance");
    reference.registeredDigest = artifact.sha256;
    reference.excerptDigest = sha256(item);
    reference.citation = sha256([1,contextFor(validated),artifact.sha256,pointer,reference.excerptDigest]);
  }
  return { ...projection, ...validated, runId, registered:{ model: model.sha256, manifest: inventory.sha256 } };
}
