import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPlan, executePlan, testEnvironment, validateTapSummary, validateUnittestSummary } from "../tools/verify.mjs";

const temp = t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "qualitylab-gate-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const fakePlan = ["first", "second", "third"].map(id => ({ id, label: id, commands: [{ program: "fake", args: [id] }] }));
const results = dir => JSON.parse(readFileSync(path.join(dir, "summary.json"), "utf8"));

test("full mandatory verification plan runs every stage in order and uses per-run semantic reports", t => {
  const dir = temp(t);
  const plan = createPlan(dir);
  assert.deepEqual(plan.map(g => g.id), ["setup", "agents", "regression", "semantic", "golden", "independent", "mutation", "discovery"]);
  assert.ok(plan[3].commands[1].args.includes("test/semantic-discovery.test.js"));
  assert.ok(plan[7].commands[1].args.includes("semantic-evals/m2/adversarial/mutations.mjs"));
  assert.equal(plan[2].commands[0].env.QUALITYLAB_TEST_SEMANTIC, undefined);
  assert.match(plan[2].commands[0].env.QUALITYLAB_SEMANTIC_PYTHON, /intentionally-unavailable-python$/);
  assert.equal(plan[3].commands[1].env.QUALITYLAB_TEST_SEMANTIC, "1");
  assert.ok(plan[4].commands[1].args.includes(path.join(dir, "golden.json")));
  assert.ok(plan[6].commands[0].args.includes(path.join(dir, "projection-mutations.json")));
  assert.ok(plan[6].commands[1].args.includes(path.join(dir, "mutations.json")));
  const calls = [];
  const report = executePlan(fakePlan, { reportDir: dir, run: c => { calls.push(c.args[0]); return { passed: true, exitCode: 0 }; } });
  assert.deepEqual(calls, ["first", "second", "third"]);
  assert.equal(report.status, "passed");
  assert.deepEqual(results(dir).gates.map(g => g.status), ["passed", "passed", "passed"]);
});

test("gate failure fails closed and does not run downstream gates; a fresh invocation can recover", t => {
  const dir = temp(t);
  const calls = [];
  const report = executePlan(fakePlan, { reportDir: dir, run: c => { calls.push(c.args[0]); return { passed: c.args[0] !== "second", exitCode: c.args[0] === "second" ? 1 : 0 }; } });
  assert.deepEqual(calls, ["first", "second"]);
  assert.equal(report.status, "failed");
  assert.deepEqual(results(dir).gates.map(g => g.status), ["passed", "failed", "blocked"]);
  assert.equal(report.gates[2].commands.length, 0);
  const fresh = temp(t);
  const rerun = executePlan(fakePlan, { reportDir: fresh, run: () => ({ passed: true, exitCode: 0 }) });
  assert.equal(rerun.status, "passed");
  assert.equal(results(dir).status, "failed");
});

test("infrastructure exception, signal or missing success indication cannot produce a passing gate", t => {
  for (const run of [() => { throw new Error("synthetic infrastructure failure"); }, () => ({ exitCode: null, signal: "SIGKILL" }), () => ({ exitCode: 0 })]) {
    const dir = temp(t);
    const report = executePlan(fakePlan, { reportDir: dir, run });
    assert.equal(report.status, "failed");
    assert.deepEqual(report.gates.map(g => g.status), ["failed", "blocked", "blocked"]);
  }
});

test("Node and Python test summaries reject skipped, empty, incomplete or failing suites", () => {
  const tap = "# tests 2\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n";
  assert.equal(validateTapSummary(tap).pass, 2);
  for (const bad of [tap.replace("# skipped 0", "# skipped 1"), tap.replace("# tests 2", "# tests 0"), tap.replace("# fail 0", "# fail 1"), tap.replace("# cancelled 0", "# cancelled 1"), tap.replace("# todo 0", "# todo 1"), ""]) assert.throws(() => validateTapSummary(bad));
  assert.equal(validateUnittestSummary("Ran 2 tests in 0.1s\n\nOK\n").pass, 2);
  for (const log of ["Ran 0 tests in 0.1s\nOK", "Ran 2 tests in 0.1s\nOK (skipped=1)", "Ran 2 tests in 0.1s\nFAILED (errors=1)", "OK"]) assert.throws(() => validateUnittestSummary(log));
});

test("developer gate environment omits inherited model, GitHub and app credentials", () => {
  const env = testEnvironment({ PATH: "/bin", HOME: "/home/test", GH_TOKEN: "canary", OPENAI_API_KEY: "canary", APP_PASSWORD: "canary", QUALITYLAB_TEST_SEMANTIC: "1", PLAYWRIGHT_BROWSERS_PATH: "/browser" }, "/python");
  assert.equal(env.PATH, "/bin"); assert.equal(env.PLAYWRIGHT_BROWSERS_PATH, "/browser");
  assert.equal(env.QUALITYLAB_SEMANTIC_PYTHON, "/python");
  for (const k of ["GH_TOKEN", "OPENAI_API_KEY", "APP_PASSWORD", "QUALITYLAB_TEST_SEMANTIC"]) assert.ok(!(k in env));
});
