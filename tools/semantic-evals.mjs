// Opt-in M1.1 developer gates. Normal npm test never needs a Python runtime.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const local = path.join(root, ".venv-semantic", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const python = process.env.QUALITYLAB_SEMANTIC_PYTHON || (existsSync(local) ? local : process.platform === "win32" ? "python" : "python3");
const mode = process.argv[2] || "gate";
const py = (...args) => [python, args];
const node = (...args) => [process.execPath, args];
const golden = [
  py("-m", "unittest", "discover", "-s", "semantic-evals", "-p", "test_harness.py", "-v"),
  py("semantic-evals/run_golden.py"),
];
const independent = [
  py("-m", "unittest", "discover", "-s", "semantic-evals/independent", "-p", "test_*.py", "-v"),
  node("--test", "semantic-evals/independent/projection-checks.mjs"),
];
const mutation = [
  node("semantic-evals/projection-mutations.mjs"),
  py("semantic-evals/mutations.py", "--report", "semantic-evals/reports/mutations.json"),
];
const discovery = [
  node("--test", "semantic-evals/discovery/contracts.mjs"),
  node("semantic-evals/discovery/blind.mjs"),
  node("semantic-evals/discovery/mutations.mjs"),
];
const synthetic = [
  node("--test", "semantic-evals/m2/adversarial/contracts.mjs"),
  node("semantic-evals/m2/adversarial/mutations.mjs"),
  node("semantic-evals/m2/oracle/check.mjs"),
  node("semantic-evals/m2/oracle/score.mjs"),
];
const stages = {
  synthetic,
  discovery,
  golden,
  independent,
  mutation,
  gate: [node("tools/semantic-checks.mjs"), ...golden, ...independent, ...mutation, ...discovery, ...synthetic],
};
if (!Object.hasOwn(stages, mode)) {
  console.error("Usage: node tools/semantic-evals.mjs [golden|independent|mutation|discovery|synthetic|gate]");
  process.exit(2);
}
for (const [command, args] of stages[mode]) {
  console.log("Semantic evaluation gate:", args.join(" "));
  const result = spawnSync(command, args, {
    cwd: root,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
    stdio: "inherit",
  });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) process.exit(result.status ?? 1);
}
