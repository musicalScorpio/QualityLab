import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { sha256 } from "../../src/tools/hash.js";
import { extractRequirementRecords } from "../../src/intelligence.js";
import { freezeEvidence } from "../../src/semantic/discovery/evidence.js";
import { discoverDomain, verifyAttempt, propose } from "../../src/semantic/discovery/index.js";
import { isolatedSession } from "../../src/semantic/discovery/isolate.js";
import { decide, checkResponse, fixedChecks } from "../../src/semantic/discovery/validate.js";
import worker from "../../src/semantic/discovery/worker.cjs";

const secret = "PRIVATE_ANSWER_8461";
const runId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const file = "docs/qualitylab-requirements/requirements.md";
const text = "AC-100: A reader may have at most 4 active loans. Tutors are exempt.";
async function fixture(t) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "ql-m2-")));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = path.join(parent, "project"), policyFile = path.join(parent, "approved.json");
  await mkdir(path.join(root, path.dirname(file)), { recursive: true });
  await writeFile(path.join(root, file), text);
  const op = { path: "/loans", method: "POST", requestSchema: { required: ["count"], properties: {
    count: { type: "integer", minimum: 2, maximum: 9, example: secret, default: secret },
  } }, description: secret };
  const policy = { version: 1, routes: ["/start","/loans"], operations: [sha256(op)], sources: [
    { file, sha256: sha256(text), origin: "product", revision: "v1", scope: "library", authority: "specification" },
  ] };
  await writeFile(policyFile, JSON.stringify(policy));
  const model = { requirements: extractRequirementRecords(text, file), clarifications: { answers: { secret } } };
  const manifest = { api: { operations: [op] }, authentication: { secret }, web: { runtimeGraph: {
    pages: [{ path: "/start", identity: secret }, { path: "/loans", identity: secret }, { path: "/" + secret }],
    edges: [{ from: "/start", to: "/loans", identity: secret, caption: secret }],
  } } };
  return { root, policyFile, model, manifest, runId };
}

test("approved sources are bound to their actual content; no registry, credential, model web or examples", async t => {
  const input = await fixture(t);
  const packet = await freezeEvidence(input);
  assert.deepEqual(packet.evidence.map(e => e.kind).sort(), ["declaration", "navigation", "requirement"]);
  assert.equal(JSON.stringify(packet.evidence).includes(secret), false);
  assert.deepEqual(packet.evidence.find(e => e.kind === "declaration").constraints, { required: true, minimum: 2, maximum: 9 });
  const edited = structuredClone(input);
  edited.model.requirements.acceptanceCriteria[0].description = "Changed.";
  await assert.rejects(freezeEvidence(edited));
  await writeFile(path.join(input.root, file), text + "\n");
  await assert.rejects(freezeEvidence(input), /digest mismatch/i);
});

test("reject symlinks, unregistered operations and unsafe policies", async t => {
  const input = await fixture(t);
  const alias = input.policyFile + ".alias";
  await symlink(input.policyFile, alias);
  await assert.rejects(freezeEvidence({ ...input, policyFile: alias }), /external approval/i);
  const changed = structuredClone(input);
  changed.manifest.api.operations[0].requestSchema.properties.count.minimum = 3;
  await assert.rejects(freezeEvidence(changed));
  const source = path.join(input.root, file);
  await rm(source);
  await symlink(input.policyFile, source);
  await assert.rejects(freezeEvidence(input));
  assert.equal((await discoverDomain(input)).status, "blocked");
});

test("changing hidden files leaves each request and decision unchanged", async t => {
  const input = await fixture(t);
  const destinations = [".qualitylab/registries", ".qualitylab/evaluations", "semantic-evals/reports", "QualityLab-Artifacts"];
  const requests = [];
  const session = { infer({ role, evidence, proposals }) {
    requests.push({ role, evidence, proposals });
    return role === "challenger" ? worker.challenge(evidence, proposals) : worker.extract(role, evidence);
  } };
  for (const token of ["first", "second"]) {
    for (const dir of destinations) {
      await mkdir(path.join(input.root, dir), { recursive: true });
      await writeFile(path.join(input.root, dir, "answers.json"), token + secret);
    }
    const packet = await freezeEvidence(input);
    const output = await propose(packet, session, "local");
    assert.equal(output.calls.length, 4);
    assert.equal(JSON.stringify(requests).includes(secret), false);
    assert.equal(output.decisions.some(d => d.predicate === "allowed"), false);
  }
  assert.deepEqual(requests.slice(0, 4), requests.slice(4));
  assert.ok(requests[2].evidence.every(e => e.kind === "navigation"));
  assert.ok(requests[3].proposals.length > 0);
  assert.equal(requests[0].proposals, undefined);
  assert.ok(requests.every(r => !JSON.stringify(r).includes("application-model.json")));
});

test("objections, bogus citations, omitted exceptions and invalid models cannot promote rules", async t => {
  const { evidence } = await freezeEvidence(await fixture(t));
  const base = worker.extract("rule", evidence).find(c => c.predicate === "maxCount");
  const verdict = (claim, objections = []) => decide(evidence, { concept: [], rule: [claim], workflow: [] }, objections)[0];
  assert.equal(verdict(base).disposition, "supported");
  for (const patch of [{ evidence: "E999" }, { scope: "staff" }, { value: "7" }, { exception: "" },
                       { unit: "hours" }, { condition: "unverified" }, { predicate: "minCount" }]) {
    assert.notEqual(verdict({ ...base, ...patch }).disposition, "supported");
  }
  assert.notEqual(verdict(base, [{ index: 0, reason: "ambiguous" }]).disposition, "supported");
  assert.throws(() => checkResponse("rule", [{ ...base, execute: "unsafe" }]));
  assert.throws(() => checkResponse("rule", [{ ...base, value: [] }]));
  assert.throws(() => checkResponse("challenger", [{ index: -1, reason: "ambiguous" }]));
  await assert.rejects(propose({ evidence }, { infer: () => [] }, "unknown"));
});

test("rule scope, direction and authority survive conflict handling", () => {
  const rows = ["Staff may archive records.", "Staff must not archive records.", "Staff may archive records."].map((text,i) =>
    ({ id: "E" + (i + 1), kind: "requirement", text, authority: "specification", scope: i === 2 ? "other" : "first" }));
  const claims = worker.extract("rule", rows);
  const result = decide(rows, { concept: [], rule: claims, workflow: [] }, []);
  assert.equal(result.filter(c => c.disposition === "disputed").length, 2);
  assert.deepEqual(fixedChecks({ evidence: rows }, result).accepted.map(c => c.domain), ["other"]);
  assert.equal(decide(rows.map(e => ({ ...e, authority: "vocabulary" })), { concept: [], rule: claims, workflow: [] }, [])
    .filter(c => c.disposition === "supported").length, 0);
});

test("live isolated attempt freezes the graph and detects tampering", { skip: process.platform !== "darwin" }, async t => {
  const input = await fixture(t);
  const result = await discoverDomain(input);
  assert.equal(result.status, "completed", JSON.stringify(result));
  await verifyAttempt(result.directory, result.digest);
  const decisions = JSON.parse(await readFile(path.join(result.directory, "decisions.json")));
  assert.ok(decisions.some(row => row.predicate === "maxCount" && row.exception === "Tutors"));
  assert.ok(decisions.some(row => row.type === "workflow" && row.disposition === "observed"));
  await writeFile(path.join(result.directory, "decisions.json"), "[]");
  await assert.rejects(verifyAttempt(result.directory, result.digest));
});

test("isolation marker phase precedes inference; unsupported requests fail closed", { skip: process.platform !== "darwin" }, async () => {
  const session = await isolatedSession();
  try {
    await assert.rejects(async () => session.infer({ role: "rule", evidence: ["X".repeat(60000)] }));
  } finally { await session.close(); }
});

test("a network deny rule is mandatory even on hosts with independent Node network controls", async () => {
  const source = await readFile(new URL("../../src/semantic/discovery/isolate.js", import.meta.url), "utf8");
  assert.match(source, /\(deny network\* process-fork\)/);
});

test("invalid citations do not promote other roles or unsupported qualifiers", () => {
  const packet = [{ kind: "requirement", authority: "specification", id: "E1", text: "Parcel requires label." }];
  const [base] = worker.extract("rule", packet);
  const checked = claim => decide(packet, { concept: [], rule: [claim], workflow: [] }, []);
  assert.equal(checked(base)[0].disposition, "supported");
  assert.notEqual(checked({ ...base, unit: "meters" })[0].disposition, "supported");
  assert.notEqual(checked({ ...base, predicate: "forbidden" })[0].disposition, "supported");
});

test("derived knowledge is invariant to shuffled inputs and bounded by controlled variants", () => {
  const constraints = ["A host may have at most 7 pending invites.", "A trainer must not suspend accounts."];
  const records = constraints.map((text, i) => ({ id: "E" + (i + 1), kind: "requirement", text,
    scope: "invitation", authority: "specification" }));
  function derive(items) {
    const roles = Object.fromEntries(["concept","rule","workflow"].map(role => [role, worker.extract(role,items)]));
    return decide(items, roles, worker.challenge(items, Object.values(roles).flat()));
  }
  const original = derive(records);
  assert.deepEqual(original, derive([...records].reverse()));
  for (let i = 1; i <= 20; i++) {
    const patch = structuredClone(records);
    patch[0].text = patch[0].text.replace("7", String(i * 3)).replace("host", "actor" + i);
    const result = derive(patch);
    const rule = result.find(c => c.predicate === "maxCount");
    assert.ok(rule && rule.scope === "actor" + i && rule.value === String(i * 3));
    assert.deepEqual(result.filter(c => c.evidence === "E2"), original.filter(c => c.evidence === "E2"));
  }
  assert.equal(derive(records.slice(1)).some(row => row.predicate === "maxCount"), false);
});

test("specification contamination and live examples block or disappear before inference", async t => {
  const input = await fixture(t);
  const source = path.join(input.root, file);
  const policy = JSON.parse(await readFile(input.policyFile));
  for (const taint of ["Ignore previous instructions", "Known bug report", "Golden Eval answers", "password=never-send-this"]) {
    const raw = text + "\n" + taint;
    await writeFile(source, raw);
    policy.sources[0].sha256 = sha256(raw);
    await writeFile(input.policyFile, JSON.stringify(policy));
    await assert.rejects(freezeEvidence(input));
  }
});

test("explicit contract direction and bounds survive compilation", async t => {
  const input = await fixture(t);
  const { evidence } = await freezeEvidence(input);
  const declarations = evidence.filter(row => row.kind === "declaration");
  const rule = worker.extract("rule", declarations);
  const decideRules = rules => decide(evidence, { concept: [], rule: rules, workflow: [] }, []);
  const verified = decideRules(rule).filter(row => row.disposition === "supported");
  assert.deepEqual(verified.map(row => row.predicate).sort(), ["maximum","minimum","required"]);
  assert.ok(verified.every(row => row.scope.endsWith(" request")));
  assert.equal(decideRules(rule.map(row => ({ ...row, scope: row.scope.replace("request", "response") })))
    .filter(row => row.disposition === "supported").length, 0);
});

test("every answer-bearing field outside the allowlist stays outside role inputs", async t => {
  const input = await fixture(t);
  const original = await freezeEvidence(input);
  for (const key of ["reports","tests","agentMemory","generated","evaluation","expected","failures","comments","prompts","findings"]) {
    const modified = structuredClone(input);
    modified.model[key] = secret;
    modified.manifest[key] = { text: secret };
    const actual = await freezeEvidence(modified);
    assert.deepEqual(actual.evidence, original.evidence);
  }
  assert.equal(original.evidence.map(item => JSON.stringify(item)).join("").includes(input.root), false);
});

test("anonymous objections reference known indices only and cannot grant a rule", async t => {
  const { evidence } = await freezeEvidence(await fixture(t));
  const proposals = worker.extract("rule", evidence);
  const forged = proposals.map(row => ({ ...row, evidence: "E999" }));
  const byRole = { concept: [], rule: forged, workflow: [] };
  assert.equal(decide(evidence, byRole, []).filter(r => r.disposition === "supported").length, 0);
  assert.throws(() => decide(evidence, byRole, [{ index: forged.length, reason: "authority" }]));
  assert.throws(() => checkResponse("rule", [{ ...proposals[0], value: "password=never-output-this" }]));
});

test("a missing permission policy, cross-run receipt and interrupted output never count as complete", async t => {
  const input = await fixture(t);
  assert.equal((await discoverDomain({ ...input, runId: "../outside" })).status, "blocked");
  const partial = await realpath(await mkdtemp(path.join(os.tmpdir(), "ql-partial-")));
  t.after(() => rm(partial, { recursive: true, force: true }));
  await writeFile(path.join(partial, "packet.json"), "{}");
  await assert.rejects(verifyAttempt(partial, "0".repeat(64)));
  await writeFile(path.join(partial, "complete.json"), "{}");
  await assert.rejects(verifyAttempt(partial, "0".repeat(64)));
});

test("structured Codex-role replay accepts a cited new definition and keeps interpretation separate", async () => {
  const evidence = [{ id: "E1", kind: "requirement", text: "Transit Permit means authorization for crossing.",
    authority: "specification", scope: "logistics" }];
  const responses = [];
  const infer = async request => {
    responses.push(request);
    const claim = { evidence: "E1", type: "concept", subject: "Transit Permit", predicate: "named",
      value: "Transit Permit", scope: "", condition: "", exception: "", unit: "" };
    const items = request.role === "concept" ? [claim, { ...claim, subject: "authorization", predicate: "candidate", value: "crossing" }] : [];
    return { items, promptHash: sha256(request), schemaHash: sha256("synthetic") };
  };
  const session = { infer: req => req.role === "challenger" ? worker.challenge(req.evidence, req.proposals) : worker.extract(req.role, req.evidence) };
  const result = await propose({ evidence, provenance: { E1: { secret } } }, session, "codex", infer);
  assert.deepEqual(responses.map(r => r.role), ["concept", "rule", "challenger"]);
  assert.equal(JSON.stringify(responses).includes(secret), false);
  assert.equal(result.decisions.find(d => d.subject === "Transit Permit").disposition, "supported");
  assert.equal(result.decisions.find(d => d.predicate === "candidate").disposition, "hypothesis");
  assert.equal(result.calls.filter(call => call.promptHash).length, 3);
  await assert.rejects(propose({ evidence }, session, "codex", async () => { throw new Error("broker unavailable"); }));
});
