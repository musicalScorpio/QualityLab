#!/usr/bin/env node
// Developer-only gate runner. It never opens an application project, holdout
// registry or LLM harness; the existing tests use synthetic/local fixtures.
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const root = fileURLToPath(new URL("../", import.meta.url));
const node = process.execPath;
const localPython = path.join(root, ".venv-semantic", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const python = process.env.QUALITYLAB_SEMANTIC_PYTHON ? path.resolve(process.env.QUALITYLAB_SEMANTIC_PYTHON) : localPython;
const npm = process.env.npm_execpath;
const minute = 60_000;

// Pass OS/runtime configuration, not inherited provider credentials. Tests
// use their own synthetic values. This is hygiene, not an OS sandbox.
export function testEnvironment(env, interpreter) {
  const allowed = new Set(["PATH", "HOME", "USER", "LOGNAME", "USERPROFILE", "SYSTEMROOT", "WINDIR", "COMSPEC", "TMP", "TEMP", "TMPDIR", "LANG", "LC_ALL", "TZ", "LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH", "PLAYWRIGHT_BROWSERS_PATH", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS", "CODEX_PROXY_CERT", "FONTCONFIG_PATH", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"]);
  const clean = Object.fromEntries(Object.entries(env).filter(([key]) => allowed.has(key.toUpperCase()) || /^LC_[A-Z_]+$/.test(key)));
  clean.QUALITYLAB_SEMANTIC_PYTHON = interpreter;
  clean.PYTHONDONTWRITEBYTECODE = "1";
  return clean;
}

// A zero exit alone is insufficient if a Node regression run discovered no
// tests or silently skipped/cancelled them. The TAP summary is runner-owned.
export function validateTapSummary(output) {
  const last = name => [...output.matchAll(new RegExp(`^# ${name} (\\d+)\\s*$`, "gm"))].at(-1)?.[1];
  const counts = Object.fromEntries(["tests", "pass", "fail", "cancelled", "skipped", "todo"].map(name => [name, Number(last(name) ?? NaN)]));
  if (!Object.values(counts).every(Number.isSafeInteger) || counts.tests <= 0 || counts.pass !== counts.tests || ["fail", "cancelled", "skipped", "todo"].some(name => counts[name] !== 0)) {
    throw new Error("Node tests must report a nonempty, entirely passing TAP summary with no skips, cancellations or todos");
  }
  return counts;
}

export function validateUnittestSummary(output) {
  const counted = [...output.matchAll(/^Ran (\d+) tests? in /gm)].at(-1);
  const ok = /^OK\s*$/m.test(output);
  if (!counted || Number(counted[1]) <= 0 || !ok) throw new Error("Python unittest must run a nonempty suite with no failures, skips or expected failures");
  return { tests: Number(counted[1]), pass: Number(counted[1]) };
}

const step = (id, label, commands, options = {}) => ({ id, label, commands, ...options });
const command = (program, args, options = {}) => ({ program, args, timeout: 20 * minute, ...options });
const n = (args, options) => command(node, args, options);
const py = (args, options) => command(python, args, options);

export function createPlan(reportDir, environment = process.env) {
  const clean = testEnvironment(environment, python);
  const semantic = { ...clean, QUALITYLAB_TEST_SEMANTIC: "1" };
  const regression = { ...clean, QUALITYLAB_SEMANTIC_PYTHON: path.join(reportDir, "intentionally-unavailable-python") };
  const bootstrapPython = environment.QUALITYLAB_BOOTSTRAP_PYTHON || (process.platform === "win32" ? "python" : "python3");
  return [
    step("setup", "Provision dependencies and browser", [
      n([npm || "", "ci", "--no-audit", "--no-fund"], { env: environment, timeout: 10 * minute }),
      ...(!existsSync(python) && !environment.QUALITYLAB_SEMANTIC_PYTHON ? [command(bootstrapPython, ["-m", "venv", path.dirname(path.dirname(localPython))], { env: environment, timeout: 5 * minute })] : []),
      py(["-c", "import sys; assert sys.version_info >= (3, 10), 'Python 3.10+ required'; print(sys.version)"], { env: clean }),
      // Do not install into an operator-supplied interpreter (which may be shared).
      ...(environment.QUALITYLAB_SEMANTIC_PYTHON ? [] : [py(["-m", "pip", "install", "--disable-pip-version-check", "-r", "semantic-engine/requirements.txt"], { env: environment, timeout: 10 * minute })]),
      py(["-m", "pip", "check"], { env: clean }),
      py(["-c", "from importlib.metadata import version; from pathlib import Path; pins=[line.strip().split('==') for line in Path('semantic-engine/requirements.txt').read_text().splitlines() if line.strip() and not line.startswith('#')]; assert all(version(name)==expected for name,expected in pins), 'Semantic dependency versions must match requirements.txt'; print('Semantic dependency pins verified')"], { env: clean }),
      n(["tools/verify-browser.mjs"], { env: { ...environment, QUALITYLAB_VERIFY_INSTALL_BROWSER_DEPS: environment.QUALITYLAB_VERIFY_INSTALL_BROWSER_DEPS || "0" }, timeout: 10 * minute }),
    ]),
    step("agents", "Agent definitions and suite registry", [n(["tools/validate-agent-definitions.mjs"], { env: clean })]),
    step("regression", "Complete default QualityLab regression (no semantic opt-in)", [n(["--test", "--test-concurrency=1", "--test-reporter=tap"], { env: regression, validate: validateTapSummary })]),
    step("semantic", "Semantic compiler units and Node/Python integration", [
      py(["-m", "unittest", "discover", "-s", "semantic-engine/tests", "-v"], { env: clean, validate: validateUnittestSummary }),
      n(["--test", "--test-concurrency=1", "--test-reporter=tap", "test/semantic.test.js", "test/semantic-discovery.test.js"], { env: semantic, validate: validateTapSummary }),
    ]),
    step("golden", "Independent golden evaluator and exact competency queries", [
      py(["-m", "unittest", "discover", "-s", "semantic-evals", "-p", "test_harness.py", "-v"], { env: clean, validate: validateUnittestSummary }),
      py(["semantic-evals/run_golden.py", "--report", path.join(reportDir, "golden.json")], { env: clean }),
    ]),
    step("independent", "Independent adversarial and metamorphic tests", [
      py(["-m", "unittest", "discover", "-s", "semantic-evals/independent", "-p", "test_*.py", "-v"], { env: clean, validate: validateUnittestSummary }),
      n(["--test", "--test-reporter=tap", "semantic-evals/independent/projection-checks.mjs"], { env: clean, validate: validateTapSummary }),
    ]),
    step("mutation", "Curated projector and compiler mutations", [
      n(["semantic-evals/projection-mutations.mjs", "--report", path.join(reportDir, "projection-mutations.json")], { env: clean }),
      py(["semantic-evals/mutations.py", "--report", path.join(reportDir, "mutations.json")], { env: clean }),
    ]),
    step("discovery", "Synthetic discovery contracts, evaluator controls and mutations", [
      n(["--test", "--test-reporter=tap", "semantic-evals/m2/adversarial/contracts.mjs"], { env: clean, validate: validateTapSummary }),
      n(["semantic-evals/m2/adversarial/mutations.mjs"], { env: clean }),
      n(["semantic-evals/m2/oracle/check.mjs"], { env: clean }),
      ...(process.platform === "darwin" ? [n(["tools/semantic-evals.mjs","discovery"], { env: clean })] : []),
    ]),
  ];
}

function runCommand(spec, logPath) {
  const fd = openSync(logPath, "wx", 0o600);
  let result;
  try {
    result = spawnSync(spec.program, spec.args, { cwd: root, env: spec.env, stdio: ["ignore", fd, fd], timeout: spec.timeout, killSignal: "SIGKILL" });
  } finally { closeSync(fd); }
  const output = readFileSync(logPath, "utf8");
  const status = result.status;
  const details = { exitCode: status, signal: result.signal ?? null };
  if (result.error) details.error = result.error.code || "execution_error";
  if (status !== 0 || result.error || result.signal) {
    console.error(output.split("\n").slice(-35).join("\n"));
    return { ...details, passed: false };
  }
  try {
    if (spec.validate) details.counts = spec.validate(output);
    console.log(output.split("\n").slice(-12).join("\n").trimEnd());
    return { ...details, passed: true };
  } catch (error) { return { ...details, passed: false, error: error.message }; }
}

// The full plan is declared before execution. Every transition is persisted;
// pending gates become blocked on first failure. Never mark a partial run PASS.
export function executePlan(plan, { reportDir, run = runCommand, now = () => new Date(), progress = () => {}, metadata = {} }) {
  const summaryPath = path.join(reportDir, "summary.json");
  const report = { schemaVersion: 1, ...metadata, startedAt: now().toISOString(), status: "running", gates: plan.map(({ id, label }) => ({ id, label, status: "pending", commands: [] })) };
  const save = () => {
    const temp = path.join(reportDir, ".summary.tmp");
    writeFileSync(temp, JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
    renameSync(temp, summaryPath);
  };
  save();
  let blocked = false;
  for (const [index, gate] of plan.entries()) {
    const result = report.gates[index];
    if (blocked) { result.status = "blocked"; save(); continue; }
    result.status = "running";
    result.startedAt = now().toISOString();
    save();
    progress(result);
    for (const [i, spec] of gate.commands.entries()) {
      const log = `${gate.id}-${i + 1}.log`;
      const startedAt = now().toISOString();
      let outcome;
      try { outcome = run(spec, path.join(reportDir, log)); }
      catch (error) { outcome = { passed: false, error: error.message }; }
      result.commands.push({ index: i + 1, log, startedAt, finishedAt: now().toISOString(), ...outcome });
      save();
      if (outcome.passed !== true) { blocked = true; break; }
    }
    result.status = blocked ? "failed" : "passed";
    result.finishedAt = now().toISOString();
    save();
    progress(result);
  }
  report.status = blocked ? "failed" : "passed";
  report.finishedAt = now().toISOString();
  save();
  return report;
}

function main() {
  if (process.argv.length > 2) throw new Error("Usage: npm run verify (no gate skipping or partial-pass options)");
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 13)) throw new Error("Node.js >=22.13 required");
  if (!npm) throw new Error("Use npm run verify so the installed npm CLI is available");
  const dir = path.join(root, "verification-reports", `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const revision = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
  const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
  const report = executePlan(createPlan(dir), { reportDir: dir, metadata: { revision: revision.status === 0 ? revision.stdout.trim() : null, dirty: dirty.status === 0 ? Boolean(dirty.stdout.trim()) : null, node: process.version, platform: process.platform, arch: process.arch }, progress: g => console.log(`\n[${g.status.toUpperCase()}] ${g.id}: ${g.label}`) });
  console.log(`\nVerification ${report.status.toUpperCase()}: ${path.relative(root, path.join(dir, "summary.json"))}`);
  process.exitCode = report.status === "passed" ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(`Verification failed: ${error.message}`); process.exitCode = 1; }
}
