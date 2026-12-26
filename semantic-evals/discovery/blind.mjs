import os from "node:os";
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { sha256 } from "../../src/tools/hash.js";

const dir = "semantic-evals/discovery";
const reports = "semantic-evals/reports";
mkdirSync(reports, { recursive: true });
const cases = readFileSync(dir + "/inputs.json");
const seal = JSON.parse(readFileSync(dir + "/seal.json"));
assert.equal(sha256(cases), seal.input);
const run = () => {
  const temp = realpathSync(mkdtempSync(os.tmpdir() + "/ql-blind-"));
  try {
    // Node restricts symlink creation to fully privileged processes. Prepare a
    // disposable link outside the producer and keep its read grant unchanged.
    const canary = resolve(temp, "marker");
    const alias = resolve(temp, "link");
    writeFileSync(canary, "private", { flag: "wx", mode: 0o600 });
    symlinkSync(canary, alias);
    const result = spawnSync(process.execPath, ["--permission", "--allow-child-process",
    "--allow-fs-read=" + resolve("src"), "--allow-fs-read=" + resolve(dir + "/candidate.mjs"),
    "--allow-fs-read=" + resolve("ontology/schemas/discovery-evidence-v1.schema.json"),
    "--allow-fs-read=" + resolve("ontology/schemas/candidate-knowledge-v1.schema.json"),
    "--allow-fs-read=" + resolve("node_modules"), "--allow-fs-read=" + temp,
    "--allow-fs-write=" + temp,
    dir + "/candidate.mjs"], { env: { TMPDIR: temp, QL_TEST_ALIAS: alias, PATH: "/usr/bin:/bin" }, input: cases, timeout: 60000, encoding: "utf8" });
  if (result.status !== 0) throw new Error("Candidate infrastructure failed: " + result.stderr.slice(0, 1200));
  return result.stdout;
  } finally { rmSync(temp, { force: true, recursive: true }); }
};
const raw = run();
assert.equal(run(), raw, "deterministic replay mismatch");
const outputHash = sha256(raw);
writeFileSync(reports + "/discovery-frozen.json", raw, { mode: 0o600 });
const answers = readFileSync(dir + "/expected.json");
assert.equal(sha256(answers), seal.answers);
const expected = JSON.parse(answers);
const output = readFileSync(reports + "/discovery-frozen.json");
assert.equal(sha256(output), outputHash);
const decisions = JSON.parse(output);
const accepted = decisions.filter(c => c.disposition === "supported");
const metrics = { input: seal.input, answers: seal.answers, outputHash, cases: expected.length,
  expected: 0, matched: 0, unexpected: 0, disputed: 0, replay: "identical" };
assert.equal(expected.length, JSON.parse(cases).length);
assert.ok(accepted.every(c => /^group\d+$/.test(c.domain) && Number(c.domain.slice(5)) < expected.length));
metrics.disputed = decisions.filter(c => c.disposition === "disputed").length;
for (const [i, keys] of expected.entries()) {
  const found = accepted.filter(c => c.domain === "group" + i && c.type !== "concept")
    .map(c => [c.subject, c.predicate, c.value, c.scope, c.condition, c.exception, c.unit].join("|").replace(/\|+$/, "")).sort();
  metrics.expected += keys.length;
  metrics.matched += keys.filter(k => found.includes(k)).length;
  metrics.unexpected += found.filter(k => !keys.includes(k)).length;
  assert.deepEqual(found, keys.toSorted(), "Synthetic case " + i);
}
assert.equal(metrics.disputed, 4);
assert.ok(accepted.some(c => c.type === "concept" && c.subject === "curator"));
assert.equal(metrics.matched, metrics.expected);
assert.equal(metrics.unexpected, 0);
writeFileSync(reports + "/discovery-golden.json", JSON.stringify(metrics, null, 2) + "\n");
console.log(metrics);
