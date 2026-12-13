import { constants } from "node:fs";
import { access } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

export async function pathExists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

export async function executableExists(executable, { cwd = process.cwd(), env = process.env } = {}) {
  if (typeof executable !== "string" || !executable) return false;
  const candidates = executable.includes(path.sep)
    ? [path.resolve(cwd, executable)]
    : String(env.PATH || "").split(path.delimiter).filter(Boolean).map((directory) => path.join(directory, executable));
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return true;
    } catch { /* try the next PATH entry */ }
  }
  return false;
}
