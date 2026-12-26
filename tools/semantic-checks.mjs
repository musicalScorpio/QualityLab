// Portable opt-in test driver. The Python venv is never needed by npm test.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const local = path.join(root, ".venv-semantic", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const python = process.env.QUALITYLAB_SEMANTIC_PYTHON || (existsSync(local) ? local : process.platform === "win32" ? "python" : "python3");
for (const [command, args, env] of [
  [python, ["-m", "unittest", "discover", "-s", "semantic-engine/tests", "-v"], { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }],
  [process.execPath, ["--test", "test/semantic.test.js", "test/semantic-discovery.test.js"], { ...process.env, QUALITYLAB_TEST_SEMANTIC: "1" }],
]) {
  const result = spawnSync(command, args, { cwd: root, env, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
