// The subprocess receives only normalized, allowlisted evidence via stdin. It gets
// neither the target project path nor operator credentials/environment variables.
import { spawn } from "node:child_process";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openFrozenRun, privateDirectory, readRegisteredArtifact, writeExclusiveJson } from "./artifacts.js";
import { projectDiscovery } from "./project.js";
import { sha256 } from "../tools/hash.js";

const repoDir = fileURLToPath(new URL("../../", import.meta.url));
const engineFile = path.join(repoDir, "semantic-engine", "cli.py");
const MAX_OUTPUT = 32 * 1024 * 1024;

async function pythonExecutable() {
  const local = path.join(repoDir, ".venv-semantic", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  if (process.env.QUALITYLAB_SEMANTIC_PYTHON) return path.resolve(process.env.QUALITYLAB_SEMANTIC_PYTHON);
  try { await access(local); return local; } catch { return process.platform === "win32" ? "python" : "python3"; }
}

export async function compile(document, mode = "evidence") {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "qualitylab-semantic-"));
  try {
    const executable = await pythonExecutable();
    return await new Promise((resolve, reject) => {
      // A minimal environment avoids leaking model, API, registry and auth context.
      // This is input isolation, not an OS sandbox. The local compiler is trusted code.
      const env = { PATH: process.env.PATH || "", HOME: cwd, TMPDIR: cwd, PYTHONNOUSERSITE: "1", PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" };
      if (process.platform === "win32") Object.assign(env, { SYSTEMROOT: process.env.SYSTEMROOT, TEMP: cwd, TMP: cwd });
      const child = spawn(executable, [engineFile, ...(mode === "domain" ? ["--domain"] : [])], { cwd, env, shell: false, stdio: ["pipe", "pipe", "pipe"] });
      let output = [], size = 0, failure = null;
      const timer = setTimeout(() => { failure = new Error("Semantic compiler timed out"); child.kill("SIGKILL"); }, 120000);
      child.stdout.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_OUTPUT) { failure = new Error("Semantic output exceeds limit"); child.kill("SIGKILL"); }
        else output.push(chunk);
      });
      child.stderr.resume(); // Never echo possibly sensitive or untrusted compiler diagnostics.
      child.stdin.on("error", () => {});
      child.on("error", () => { clearTimeout(timer); reject(new Error("Cannot start the optional semantic Python environment")); });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (failure || code !== 0) return reject(failure || new Error("Semantic compilation failed; check optional Python dependencies and evidence validity"));
        try {
          const result = JSON.parse(Buffer.concat(output).toString("utf8"));
          if (result.status !== "validated" || typeof result.turtle !== "string" || typeof result.graphDigest !== "string") throw new Error();
          resolve(result);
        } catch { reject(new Error("Invalid semantic compiler response")); }
      });
      child.stdin.end(JSON.stringify(document));
    });
  } finally { await rm(cwd, { recursive: true, force: true }); }
}

export async function buildSemanticSnapshot(projectDir, runId) {
  const frozen = await openFrozenRun(projectDir, runId);
  let document, root;
  try {
    root = frozen.root;
    const model = await readRegisteredArtifact(frozen, "application-model.json", "application-model");
    const manifest = await readRegisteredArtifact(frozen, "application-manifest.json", "application-manifest");
    document = projectDiscovery({
      run: frozen.run, model: JSON.parse(model.bytes), manifest: JSON.parse(manifest.bytes),
      modelHash: model.sha256, manifestHash: manifest.sha256,
    });
  } finally { frozen.db.close(); }
  const result = await compile(document);
  const { turtle, ...summary } = result;
  // Content-addressed snapshots are separate from immutable execution evidence.
  // A unique temporary directory and exclusive completion marker avoid partial snapshots
  // being interpreted as valid, even if a process dies while writing.
  const parent = await privateDirectory(root, `.qualitylab/ontology/runs/${runId}`);
  const dir = await mkdtemp(path.join(parent, "snapshot-"));
  try {
    await writeExclusiveJson(path.join(dir, "evidence.json"), document);
    await writeFile(path.join(dir, "application.ttl"), turtle, { flag: "wx", mode: 0o600 });
    await writeExclusiveJson(path.join(dir, "summary.json"), { ...summary, runId, turtleSha256: sha256(turtle) });
    return { ...summary, runId, directory: dir };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
