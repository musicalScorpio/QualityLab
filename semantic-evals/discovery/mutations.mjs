// Every mutation runs against a fresh disposable checkout of the relevant
// implementation. Infrastructure errors, stale anchors and skipped tests fail.
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { sha256 } from "../../src/tools/hash.js";

const catalog = [
  ["trust changed source", "evidence.js", "sha256(raw) !== item.sha256", "false"],
  ["accept substituted text", "evidence.js", "!rows.some(", "false && !rows.some("],
  ["accept unapproved operation", "evidence.js", "!operations.some(", "false && !operations.some("],
  ["allow policy link", "evidence.js", "await realpath(policyFile) !== policyFile", "false"],
  ["forward hidden model", "evidence.js", "evidence.push({ id, ...fact })", "evidence.push({ id, ...fact, model })"],
  ["ignore challenge", "validate.js", "!objections.length", "true"],
  ["ignore authority", "validate.js", 'item.authority !== "vocabulary"', "true"],
  ["ignore conflicts", "validate.js", "if (conflicts(a, b))", "if (false)"],
  ["drop domain separation", "validate.js", 'item?.scope || ""', '""'],
  ["accept unbound claims", "validate.js", "(known || declaredName) && independentlyGrounded(item, claim)", "true"],
  ["accept extra model fields", "validate.js", "Object.keys(row).length !== fields.length", "false"],
  ["invent authorization", "worker.cjs", 'propose("workflow", item.from', 'propose("rule", item.from'],
  ["bypass transfer cap", "isolate.js", "> 48000", "> 100000"],
  ["disable network denial", "isolate.js", "deny network* process-fork", "deny process-fork"],
  ["ignore output tampering", "index.js", "sha256(bytes) !== manifest.files[name]", "false"],
];
const temp = await mkdtemp(path.join(os.tmpdir(), "ql-m2-mutations-"));
const source = "src/semantic/discovery/";
const tests = "semantic-evals/discovery/contracts.mjs";
const report = { baseline: false, killed: 0, survived: 0, invalid: 0, timeout: 0, results: [] };
function run() {
  return spawnSync(process.execPath, ["--test", "--test-reporter=tap", tests], {
    cwd: temp, encoding: "utf8", timeout: 30000, env: {
      PATH: process.env.PATH, HOME: temp, TMPDIR: os.tmpdir(), QUALITYLAB_SEMANTIC_PYTHON:
        process.env.QUALITYLAB_SEMANTIC_PYTHON || path.resolve(".venv-semantic/bin/python"),
    },
  });
}
try {
  for (const dir of ["src", "semantic-engine", "ontology"]) {
    await cp(dir, path.join(temp, dir), { recursive: true, filter: p => !p.includes("__pycache__") });
  }
  await symlink(path.resolve("node_modules"), path.join(temp, "node_modules"), "dir");
  await cp("package.json", path.join(temp, "package.json"));
  await mkdir(path.dirname(path.join(temp, tests)), { recursive: true });
  await cp(tests, path.join(temp, tests));
  const baseline = run();
  if (baseline.status !== 0 || !/# fail 0/.test(baseline.stdout) || !/# skipped 0/.test(baseline.stdout)) {
    throw new Error("Mutation baseline unavailable\n" + baseline.stdout.slice(-1100) + baseline.stderr.slice(0,300));
  }
  report.baseline = true;
  for (const [name, file, before, after] of catalog) {
    const original = await readFile(source + file, "utf8");
    const copy = path.join(temp, source, file);
    const digest = sha256(original);
    let status = "invalid", failed = [];
    if (original.split(before).length === 2) {
      const mutant = original.replace(before, after);
      await writeFile(copy, mutant);
      if (spawnSync(process.execPath, ["--check", copy]).status === 0) {
        const trial = run();
        failed = [...trial.stdout.matchAll(/^not ok \d+ - (.+)$/gm)].map(m => m[1]);
        if (trial.error?.code === "ETIMEDOUT") status = "timeout";
        else if (trial.status === 0) status = "survived";
        else if (trial.status === 1 && failed.length && trial.stdout.includes("ERR_ASSERTION")) status = "killed";
      }
      await writeFile(copy, original);
    }
    assert.equal(sha256(await readFile(source + file)), digest);
    report[status]++;
    report.results.push({ name, file, digest, status, failed });
    console.log(name, status);
  }
  await writeFile("semantic-evals/reports/discovery-mutations.json", JSON.stringify(report, null, 2) + "\n");
  assert.equal(report.killed, catalog.length, JSON.stringify(report));
} finally {
  await rm(temp, { recursive: true, force: true });
}
