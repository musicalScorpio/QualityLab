// M2 public v1 catalog. Single edits frozen before scoring. Stale or ambiguous
// anchors block the gate. Keep names stable for comparisons across revisions.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const catalog = [
  ["tenant alias", "v1/contract.js", "contextFields.map(k => context[k])", 'contextFields.map(k => k === "tenant" ? "shared" : context[k])'],
  ["citation-free identity", "v1/contract.js", "fields.map(k => claim[k])", 'fields.map(k => k === "evidence" ? "" : claim[k])'],
  ["case folding", "v1/contract.js", "parts.map(normalized)", "parts.map(v => normalized(v).toLowerCase())"],
  ["duplicate evidence", "v1/contract.js", "new Set(packet.evidence.map(r => r.id)).size", "packet.evidence.length"],
  ["unbound reference", "v1/contract.js", "!byId.has(claim.evidence)", "false"],
  ["wrong pass", "v1/contract.js", "role !== name &&", "false &&"],
  ["injected envelope", "v1/contract.js", "!isEnvelope(envelope)", "!Array.isArray(envelope.candidates)"],
  ["authority escalation", "validate.js", 'item.authority !== "vocabulary"', "true"],
  ["automatic promotion", "validate.js", 'disposition = "hypothesis"', 'disposition = "supported"'],
  ["ignore objections", "validate.js", "&& !objections.length &&", "&&"],
  ["drop late dissent", "validate.js", "!prior || objections.length", "!prior"],
  ["orphan challenge", "validate.js", "c.index >= proposals.length", "c.index > proposals.length"],
  ["domain alias", "validate.js", "sha256([normalized, domain])", "sha256([normalized])"],
  ["domain bleed", "validate.js", '"exception", "unit", "domain"].some', '"exception", "unit"].some'],
  ["actor bleed", "validate.js", '["subject", "scope", "condition", "exception"', '["subject", "condition", "exception"'],
  ["condition bleed", "validate.js", '"scope", "condition", "exception", "unit", "domain"', '"scope", "exception", "unit", "domain"'],
  ["unit bleed", "validate.js", '"unit", "domain"].some', '"domain"].some'],
  ["conflict erasure", "validate.js", "if (conflicts(a, b))", "if (a.id === b.id && conflicts(a, b))"],
  ["inverted bounds", "validate.js", "Number(a.value) > Number(b.value)", "Number(a.value) < Number(b.value)"],
  ["hide coverage gaps", "validate.js", "new Set(accepted.filter", "new Set(decisions.filter"],
  ["observation promoted", "validate.js", '? "observed" : "supported"', '? "supported" : "supported"'],
  ["lost exception", "worker.cjs", 'exception, "count");', '"", "count");'],
  ["reversed relation", "worker.cjs", 'relation[1], "belongsTo", relation[2]', 'relation[2], "belongsTo", relation[1]'],
  ["wrong schema direction", "worker.cjs", 'item.operation + " " + item.direction', 'item.operation + " response"'],
  ["negation challenge removed", "worker.cjs", '["allowed", "obligatory", "transition"]', '["obligatory", "transition"]'],
  ["private provenance leaked", "evidence.js", "evidence.push({ id, ...fact })", "evidence.push({ id, ...fact, origin })"],
  ["one-ended route approval", "evidence.js", " || !policy.routes.includes(right.label)", ""],
  ["silent contract inclusion", "evidence.js", "if (!contracts.has(sha256(op))) continue;", ""],
  ["unreviewed values", "evidence.js", "const bounds = {};", "const bounds = { default: field.default };"],
  ["story promoted", "evidence.js", 'story ? "vocabulary" : source.authority', "source.authority"],
  ["tampered source", "evidence.js", "sha256(raw) !== item.sha256", "!item.sha256"],
  ["linked source", "evidence.js", "stat.nlink !== 1 || ", ""],
  ["unverified label", "evidence.js", "(story ? row.title : row.description) === record.label", "true"],
  ["injection screen removed", "evidence.js", "excluded.test(text) || ", ""],
  ["cross-role leakage", "index.js", "packet.evidence.filter(item => inputs[role].includes(item.kind))", "packet.evidence"],
  ["prior state leaked", "index.js", "const request = { role, evidence,", "const request = { ...packet, role, evidence,"],
  ["request byte budget", "index.js", "Buffer.byteLength(JSON.stringify(request))", "JSON.stringify(request).length"],
  ["changed receipt", "index.js", "sha256(frozen) !== expectedHash", "!expectedHash"],
  ["changed snapshot bytes", "index.js", "sha256(bytes) !== manifest.files[name]", "!manifest.files[name]"],
];

const root = fileURLToPath(new URL("../../../", import.meta.url));
const source = "src/semantic/discovery/";
const suite = "semantic-evals/m2/adversarial/";
const files = [
  suite + "contracts.mjs", suite + "reporter.mjs",
  "src/tools/hash.js", "src/tools/secrets.js", "src/intelligence.js",
  "src/semantic/artifacts.js", "src/semantic/project.js", "src/semantic/bridge.js",
  "ontology/schemas/candidate-knowledge-v1.schema.json", "ontology/schemas/discovery-evidence-v1.schema.json",
  ...["evidence.js", "index.js", "isolate.js", "codex.js", "validate.js", "worker.cjs", "v1/contract.js", "v1/ledger.js", "v1/packet.js", "v1/session.js", "v1/discovery.js"].map(file => source + file),
];

async function snapshot() {
  const tree = new Map();
  for (const name of files) {
    const file = path.join(root, name);
    assert.ok((await lstat(file)).isFile(), name);
    tree.set(name, await readFile(file, "utf8"));
  }
  return tree;
}

function mutate(tree, [name, file, before, after]) {
  const key = source + file;
  const text = tree.get(key);
  assert.equal(text.split(before).length, 2, "Expected one source anchor for " + name);
  assert.notEqual(before, after, name);
  return new Map(tree).set(key, text.replace(before, () => after));
}

async function trial(tree) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "m2-curated-"));
  try {
    // Only a reviewed dependency and the public contract files enter this copy.
    await mkdir(path.join(dir, "node_modules"));
    await symlink(path.join(root, "node_modules/ajv"), path.join(dir, "node_modules/ajv"), "dir");
    await writeFile(path.join(dir, "package.json"), '{"type":"module"}');
    for (const [file, text] of tree) {
      const target = path.join(dir, file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, text, { flag: "wx" });
    }
    const result = spawnSync(process.execPath, [
      "--test", "--test-reporter=" + path.join(dir, suite, "reporter.mjs"), suite + "contracts.mjs",
    ], { cwd: dir, env: { TMPDIR: dir }, timeout: 20000, encoding: "utf8" });
    if (result.error) throw result.error;
    if (result.signal) throw new Error("Suite terminated by " + result.signal);
    const report = JSON.parse(result.stdout);
    assert.deepEqual(report.invalid, [], "Invalid tests or infrastructure error");
    assert.equal(result.status, report.assertions.length ? 1 : 0, "Unexpected process exit");
    return report;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const snapshotHash = tree => createHash("sha256").update(JSON.stringify([...tree])).digest("hex");
async function main() {
  const original = await snapshot();
  const report = { version: 1, total: catalog.length, killed: 0, baseline: 0,
    source: snapshotHash(original), catalog: createHash("sha256").update(JSON.stringify(catalog)).digest("hex"), results: [] };
  try {
    assert.ok(catalog.length);
    assert.equal(new Set(catalog.map(([name]) => name)).size, catalog.length);
    const baseline = await trial(original);
    assert.deepEqual(baseline.assertions, [], "Baseline failed");
    assert.ok(baseline.passed.length);
    report.baseline = baseline.passed.length;
    for (const entry of catalog) {
      const [name, file] = entry;
      try {
        const result = await trial(mutate(original, entry));
        assert.deepEqual([...result.passed, ...result.assertions].sort(), baseline.passed.toSorted(), "Different test inventory");
        const status = result.assertions.length ? "killed" : "survived";
        if (status === "killed") report.killed++;
        report.results.push({ name, file, status, assertions: result.assertions });
      } catch (error) {
        report.results.push({ name, file, status: "invalid", error: error.message });
      }
    }
    if (report.killed !== catalog.length) process.exitCode = report.results.some(r => r.status === "invalid") ? 2 : 1;
  } finally {
    assert.equal(snapshotHash(await snapshot()), report.source, "Discovery source changed during mutation testing");
    console.log(JSON.stringify(report));
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 2;
});
