import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { discoverApp } from "./discover.js";

export const MANIFEST_PATH = ".qualitylab/app.json";

export async function writeManifest(projectDir, manifest) {
  const file = path.join(path.resolve(projectDir), MANIFEST_PATH);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return file;
}

export async function readManifest(projectDir) {
  try {
    return JSON.parse(await readFile(path.join(path.resolve(projectDir), MANIFEST_PATH), "utf8"));
  } catch {
    return null;
  }
}

export async function getManifest(projectDir, config, { refresh = true } = {}) {
  if (!refresh) {
    const existing = await readManifest(projectDir);
    if (existing) return existing;
  }
  const manifest = await discoverApp(projectDir, config);
  await writeManifest(projectDir, manifest);
  return manifest;
}
