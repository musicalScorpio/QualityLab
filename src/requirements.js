import { copyFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { pathExists } from "./tools/files.js";

export async function importRequirements(projectDir, sources = [], log = () => {}) {
  if (!sources.length) return [];
  const destination = path.join(path.resolve(projectDir), "docs", "qualitylab-requirements");
  await mkdir(destination, { recursive: true });
  const imported = [];
  for (const value of sources) {
    if (!value) throw new Error("A requirement input requires a file path");
    const source = path.resolve(value);
    let info;
    try { info = await stat(source); } catch { throw new Error(`Requirement file does not exist: ${source}`); }
    if (!info.isFile()) throw new Error(`Requirement input must be a file: ${source}`);
    if (source.startsWith(`${destination}${path.sep}`)) {
      imported.push(source);
      continue;
    }
    const parsed = path.parse(source);
    let target = path.join(destination, parsed.base);
    let suffix = 2;
    while (await pathExists(target)) target = path.join(destination, `${parsed.name}-${suffix++}${parsed.ext}`);
    await copyFile(source, target);
    imported.push(target);
    log(`imported requirements ${target}`);
  }
  return imported;
}
