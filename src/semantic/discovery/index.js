import path from "node:path";
import { mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { sha256 } from "../../tools/hash.js";
import { openFrozenRun, privateDirectory, regularFile, RUN_ID, writeExclusiveJson } from "../artifacts.js";
import { compile } from "../bridge.js";
import { registeredPacket, contextFor } from "./v1/packet.js";
import { extractPacket } from "./v1/session.js";
import { checkpoints, limits } from "./v1/ledger.js";
import { contractHash } from "./v1/contract.js";
import { freezeEvidence } from "./evidence.js";
import { isolatedSession } from "./isolate.js";
import { codexInference } from "./codex.js";
import { roles, checkResponse, decide, fixedChecks } from "./validate.js";

const inputs = {
  concept: ["requirement", "declaration"],
  rule: ["requirement", "declaration"],
  workflow: ["navigation"],
};

export async function propose(packet, session, provider, infer = codexInference) {
  if (!["local", "codex"].includes(provider)) throw new Error("Unknown discovery provider");
  const calls = [];
  const deadline = Date.now() + (provider === "codex" ? 380000 : 45000);
  async function ask(role, evidence, proposals) {
    if (Date.now() > deadline) throw new Error("Discovery deadline exceeded");
    const request = { role, evidence, ...(proposals ? { proposals } : {}) };
    if (Buffer.byteLength(JSON.stringify(request)) > 48000) throw new Error("Request budget exceeded");
    const started = Date.now();
    const baseline = checkResponse(role, await session.infer(request));
    let items = baseline, metadata = {};
    if (provider === "codex" && evidence.length) {
      const response = await infer(structuredClone(request));
      const candidates = checkResponse(role, response.items);
      metadata = { promptHash: response.promptHash, schemaHash: response.schemaHash, outputHash: sha256(candidates) };
      items = checkResponse(role, [...baseline, ...candidates]);
    }
    calls.push({ role, ...metadata, requestHash: sha256(request), responseHash: sha256(items),
      durationMs: Date.now() - started, count: items.length });
    return items;
  }
  const byRole = {};
  for (const role of roles) {
    byRole[role] = await ask(role, packet.evidence.filter(item => inputs[role].includes(item.kind)));
  }
  const challenges = await ask("challenger", packet.evidence, roles.flatMap(role => byRole[role]));
  const decisions = decide(packet.evidence, byRole, challenges);
  return { byRole, challenges, calls, decisions };
}

export async function compileDecisions(packet, decisions) {
  const { accepted, unresolved, missingRules } = fixedChecks(packet, decisions);
  const claims = accepted.map(({ reason, objections, ...fields }) => fields);
  const sources = Object.fromEntries(packet.evidence.map(e => [e.id, sha256([e, packet.provenance[e.id]])]));
  const { turtle, ...summary } = await compile({ version: 1, claims, sources, ...(packet.tenant && { context: contextFor(packet) }) }, "domain");
  return { turtle, summary, unresolved, missingRules };
}

const files = ["packet.json", "proposals.json", "decisions.json", "domain.ttl", "report.json"];
export async function verifyAttempt(directory, expectedHash) {
  const frozen = await readFile(await regularFile(directory, "complete.json"));
  if (sha256(frozen) !== expectedHash) throw new Error("Changed manifest");
  const manifest = JSON.parse(frozen);
  for (const name of files) {
    const bytes = await readFile(await regularFile(directory, name));
    if (sha256(bytes) !== manifest.files[name]) throw new Error("Changed discovery output");
  }
  return manifest;
}

export async function discoverFrozen(projectDir, runId, policyFile, resume) {
  const { root, db } = await openFrozenRun(projectDir, runId);
  let approved;
  try { approved = await registeredPacket(root, runId, db, policyFile); }
  finally { db.close(); }
  return discoverDomain({ root, runId, approved, resume });
}

export async function discoverDomain({ root, runId, model, manifest, policyFile, artifactHashes, provider = "local", approved, resume }) {
  let session, stage = "approval";
  try {
    if (!RUN_ID.test(runId)) throw new Error("Invalid run");
    root = await realpath(root);
    const packet = approved ?? await freezeEvidence({ root, model, manifest, policyFile });
    stage = "snapshot";
    const parent = await privateDirectory(root, `.qualitylab/ontology/runs/${runId}`);
    const directory = await mkdtemp(path.join(parent, "discovery-"));
    const hashes = {};
    async function save(name, value) {
      const file = path.join(directory, name);
      if (typeof value === "string") await writeFile(file, value, { flag: "wx", mode: 0o600 });
      else await writeExclusiveJson(file, value);
      hashes[name] = sha256(await readFile(file));
    }
    if (artifactHashes) packet.registered = artifactHashes;
    await save("packet.json", packet);
    stage = "isolation";
    session = await isolatedSession();
    if (provider === "codex") {
      stage = "codex-preflight";
      // This CLI can transmit approved project material. The synthetic
      // trial allowance does not authorize project inference or paid fallback.
      throw new Error("Subscription-only isolation and project authority required");
    }

    const identity = { ...session.identity, provider, protocol: 1,
      validator: sha256(await readFile(new URL("./validate.js", import.meta.url))),
      compiler: sha256(await readFile(new URL("../../../semantic-engine/domain.py", import.meta.url))),
      broker: sha256(await readFile(new URL("./codex.js", import.meta.url))),
    };
    stage = "agents";
    let decisions, proposals;
    if (approved) {
      const budget = limits();
      const strategy = "reviewed";
      const modules = ["v1/discovery.js","v1/session.js","v1/packet.js","v1/contract.js","v1/ledger.js","index.js","isolate.js"];
      const digests = await Promise.all(modules.map(async name => sha256(await readFile(new URL(name, import.meta.url)))));
      Object.assign(identity, { contractHash, strategy, budget, brokerHash: sha256(digests) });
      const log = await checkpoints(parent, { identity, packetHash: sha256(packet) }, resume);
      const result = await extractPacket(packet, session, log, strategy, budget);
      decisions = result.decisions;
      proposals = { ...result.proposals, checkpoint: await log.freeze() };
    } else {
      ({ decisions, ...proposals } = await propose(packet, session, provider));
    }
    await session.close();
    session = null;
    await save("proposals.json", proposals);
    await save("decisions.json", decisions);
    stage = "compilation";
    const { turtle, summary, unresolved, missingRules } = await compileDecisions(packet, decisions);
    await save("domain.ttl", turtle);
    await save("report.json", { ...summary, unresolved, missingRules, ...(approved && {
      context: contextFor(packet), omissions: packet.omissions,
      citations: decisions.map(({ id, evidence, disposition, reason }) => ({
        id, evidence, disposition, reason, citation: packet.provenance[evidence].citation,
      })),
      usage: { provider, modelCalls: 0, tokens: 0, costMicros: 0, attempts: proposals.records.length },
    }) });
    stage = "freeze";
    await save("complete.json", { version: 1, runId, provider, identity, files: { ...hashes },
      packetHash: sha256(packet.evidence), graphDigest: summary.graphDigest, isolation: "passed" });
    const digest = hashes["complete.json"];
    await verifyAttempt(directory, digest);
    return { status: "completed", provider, directory, digest, accepted: summary.recordCount,
      unresolved: unresolved.length, missingRules: missingRules.length };
  } catch {
    return { status: "blocked", stage };
  } finally {
    if (session) await session.close().catch(() => {});
  }
}
