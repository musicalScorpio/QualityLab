// The semantic layer and benchmark snapshot use a read-only ledger. Never instantiate
// QualityStore here: that constructor can create/migrate a database and change old runs.
import { DatabaseSync } from "node:sqlite";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { sha256 } from "../tools/hash.js";

export const RUN_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export async function openFrozenRun(projectDir, runId) {
  if (!RUN_ID.test(runId || "")) throw new Error("A valid QualityLab --run <ULID> is required");
  const root = await realpath(projectDir);
  const file = await regularFile(root, ".qualitylab/qualitylab.db");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const run = db.prepare("SELECT run_id, project_id, target_id, status, profile, started_at, finished_at, source_revision, seed, qualitylab_version, config_hash FROM runs WHERE run_id = ?").get(runId);
    if (!run || !run.finished_at || !["passed", "failed", "skipped"].includes(run.status)) {
      throw new Error("Select an existing finished QualityLab run");
    }
    return { root, db, run };
  } catch (error) {
    db.close();
    throw error;
  }
}

// Reject symlinks on every component, including intermediate directories. A registry
// symlink must never be opened through a filename that appears to be a discovery artifact.
export async function regularFile(root, relative) {
  const parts = relative.split("/");
  if (parts.some((p) => !p || p === "." || p === ".." || p.includes("\\"))) throw new Error("Unsafe artifact path");
  let current = root;
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]);
    const info = await lstat(current);
    if (info.isSymbolicLink() || (i === parts.length - 1 ? !info.isFile() : !info.isDirectory())) {
      throw new Error("Artifact must be a regular file inside the project");
    }
  }
  return current;
}

export async function readRegisteredArtifact({ root, db, run }, name, type, { limit = 32 * 1024 * 1024 } = {}) {
  // Callers use fixed, reviewed names, never arbitrary paths from a graph or the database.
  const relative = `.qualitylab/runs/${run.run_id}/${name}`;
  const file = await regularFile(root, relative);
  if ((await lstat(file)).size > limit) throw new Error(`Artifact exceeds size limit: ${name}`);
  const bytes = await readFile(file);
  const hash = sha256(bytes);
  const records = db.prepare("SELECT relative_path, type, sha256 FROM artifacts WHERE run_id = ? AND type = ?").all(run.run_id, type);
  if (!records.some((row) => row.relative_path.replaceAll("\\", "/") === relative && row.sha256 === hash)) {
    throw new Error(`Artifact is unregistered or changed since execution: ${name}`);
  }
  return { bytes, sha256: hash, artifact: name };
}

// Write only in new sidecar directories. Never overwrite authoritative run artifacts.
export async function privateDirectory(root, relative) {
  let current = root;
  for (const part of relative.split("/")) {
    if (!part || part === "." || part === ".." || part.includes("\\")) throw new Error("Unsafe output directory");
    current = path.join(current, part);
    await mkdir(current, { mode: 0o700 }).catch((error) => { if (error.code !== "EEXIST") throw error; });
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Unsafe output directory");
  }
  return current;
}

export async function writeExclusiveJson(file, value) {
  await writeFile(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx" });
}
