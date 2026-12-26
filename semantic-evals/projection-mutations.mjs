// Curated JS projection mutations. Only disposable copies are changed.
// The independent projection test suite must reject each contract violation.
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync, lstatSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
const target = "src/semantic/project.js";
const testFile = "semantic-evals/independent/projection-checks.mjs";
const files = [target, "src/tools/hash.js", "src/tools/secrets.js", testFile];
const hash = value => createHash("sha256").update(value).digest("hex");
const mutations = [
  ["method-coercion", 'typeof value === "string" && ["GET",', '["GET",'],
  ["array-property-map", 'typeof properties !== "object" || Array.isArray(properties)', 'typeof properties !== "object"'],
  ["route-dot-segments", ' && !value.split("/").some((p) => p === ".." || p === ".")', ''],
  ["unapproved-requirement", 'if (!approvedFile(item?.file))', 'if (false)'],
  ["credential-in-requirement", ' && !containsCredentialMaterial(value)', ''],
  ["role-collapsed-screen", 'const key = JSON.stringify([p, identity]);', 'const key = JSON.stringify([p]);'],
  ["static-as-observed", 'add("Screen", [p, "unspecified"], p, "discovered"', 'add("Screen", [p, "unspecified"], p, "observed"'],
  ["collapse-api-direction", '[m, p, direction, name]', '[m, p, name]'],
];

function trial(mutant) {
  const workspace = mkdtempSync(path.join(tmpdir(), "ql-projection-mutant-"));
  const result = { id: mutant?.[0] ?? "baseline", status: "invalid" };
  try {
    for (const relative of files) {
      const source = path.join(root, relative);
      if (!lstatSync(source).isFile()) throw new Error("Unsafe or missing test resource");
      const destination = path.join(workspace, relative);
      mkdirSync(path.dirname(destination), { recursive: true });
      copyFileSync(source, destination);
    }
    writeFileSync(path.join(workspace, "package.json"), '{"type":"module"}\n');
    const source = path.join(workspace, target);
    if (mutant) {
      const [, before, after] = mutant;
      let body = readFileSync(source, "utf8");
      if (body.split(before).length !== 2) throw new Error("Mutation must match exactly once");
      body = body.replace(before, after);
      // Explicit string coercion for the original malformed HTTP case; removing
      // the type guard alone would throw, rather than restore false acceptance.
      if (mutant[0] === "method-coercion") body = body.replaceAll("value.toUpperCase()", "String(value).toUpperCase()");
      writeFileSync(source, body);
    }
    const env = Object.fromEntries(["PATH", "SYSTEMROOT", "WINDIR", "LANG", "LC_ALL"].filter(key => process.env[key]).map(key => [key, process.env[key]]));
    env.HOME = workspace;
    const syntax = spawnSync(process.execPath, ["--check", source], { cwd: workspace, env, timeout: 10000, encoding: "utf8" });
    if (syntax.status !== 0) throw new Error("Syntax check failed");
    const run = spawnSync(process.execPath, ["--test", "--test-reporter=tap", testFile], {
      cwd: workspace, env, timeout: 30000, encoding: "utf8",
    });
    const output = run.stdout || "";
    const tests = Number(output.match(/^# tests (\d+)$/m)?.[1] ?? 0);
    const failures = Number(output.match(/^# fail (\d+)$/m)?.[1] ?? 0);
    result.tests = tests;
    result.failures = failures;
    result.failedTests = output.split("\n").filter(line => line.startsWith("not ok "));
    if (run.error?.code === "ETIMEDOUT") result.status = "timeout";
    else if (tests === 0 || run.error || run.signal) result.status = "invalid";
    else if (run.status === 0 && failures === 0) result.status = mutant ? "survived" : "passed";
    else if (run.status === 1 && failures > 0 && /ERR_ASSERTION/.test(output)) result.status = mutant ? "killed" : "failed";
    else result.status = "invalid";
  } catch (error) {
    result.error = error.message;
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
  return result;
}

const original = hash(readFileSync(path.join(root, target)));
const baseline = trial(null);
const results = baseline.status === "passed" ? mutations.map(trial) : [];
const counts = Object.fromEntries(["killed", "survived", "invalid", "timeout"].map(status => [status, results.filter(r => r.status === status).length]));
const unchanged = original === hash(readFileSync(path.join(root, target)));
const passed = baseline.status === "passed" && unchanged && counts.killed === mutations.length;
const report = { version: 1, scope: "curated evidence projection mutations", passed, originalSourceSha256: original, originalSourceUnchanged: unchanged,
  baseline, configuredMutants: mutations.length, executedMutants: results.length, counts,
  mutationScorePercent: 100 * counts.killed / mutations.length, mutants: results };
// The unified gate passes a run-specific output path; preserve the original
// default path for the individual mutation command.
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--report" || !args[1])) throw new Error("Usage: projection-mutations.mjs [--report <path>]");
const destination = args.length ? path.resolve(args[1]) : path.join(root, "semantic-evals/reports/projection-mutations.json");
const directory = path.dirname(destination);
mkdirSync(directory, { recursive: true });
const staging = path.join(directory, ".projection-mutations-" + process.pid);
writeFileSync(staging, JSON.stringify(report, null, 2) + "\n");
renameSync(staging, destination);
console.log(JSON.stringify(report, null, 2));
process.exitCode = passed ? 0 : 1;
