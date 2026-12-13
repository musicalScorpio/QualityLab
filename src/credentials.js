import { lstat, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { valueAtPath } from "./util.js";

export const INTAKE_CREDENTIAL_FILE = path.join(".qualitylab", "intake-credentials.json");
const GITIGNORE_ENTRY = "/.qualitylab/intake-credentials.json";

function credentialFile(projectDir) {
  return path.join(path.resolve(projectDir), INTAKE_CREDENTIAL_FILE);
}

export async function readIntakeCredentials(projectDir) {
  try {
    return JSON.parse(await readFile(credentialFile(projectDir), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return { version: 1, identities: {} };
    throw new Error(`Cannot read local intake credentials: ${error.message}`);
  }
}

export async function writeIdentityCredentials(projectDir, identity, values) {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(String(identity || ""))) throw new Error("Credential identity must contain only letters, numbers, underscores, or hyphens");
  if (!values || Object.keys(values).some((key) => !["username", "password", "token"].includes(key)) || Object.values(values).some((value) => typeof value !== "string" || !value.length)) throw new Error("Credential values must be non-empty username, password, or token strings");
  const file = credentialFile(projectDir);
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  const credentialDirectory = path.dirname(file);
  const ignoreFile = path.join(path.resolve(projectDir), ".gitignore");
  for (const candidate of [credentialDirectory, ignoreFile]) {
    try {
      if ((await lstat(candidate)).isSymbolicLink()) throw new Error(`Refusing to write credentials through symbolic link ${candidate}`);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  let ignoreText = "";
  try { ignoreText = await readFile(ignoreFile, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (!ignoreText.split(/\r?\n/).includes(GITIGNORE_ENTRY)) {
    const prefix = ignoreText && !ignoreText.endsWith("\n") ? "\n" : "";
    await writeFile(ignoreFile, `${ignoreText}${prefix}${GITIGNORE_ENTRY}\n`, "utf8");
  }
  const current = await readIntakeCredentials(projectDir);
  current.identities ||= {};
  current.identities[identity] = { ...(current.identities[identity] || {}), ...values };
  await mkdir(credentialDirectory, { recursive: true });
  await writeFile(temporary, `${JSON.stringify(current, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, file);
  return file;
}

export async function resolveCredentialReference(reference, { projectDir, env = process.env, label = "credential" } = {}) {
  if (reference && typeof reference === "object" && typeof reference.env === "string") {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(reference.env)) throw new Error(`Invalid ${label} environment-variable reference`);
    const value = env[reference.env];
    if (!value) throw new Error(`Missing ${label} environment variable ${reference.env}`);
    return value;
  }
  if (reference && typeof reference === "object" && typeof reference.secret === "string") {
    if (!/^identities\.[A-Za-z][A-Za-z0-9_-]{0,63}\.(?:username|password|token)$/.test(reference.secret)) throw new Error(`Invalid local ${label} reference`);
    if (!projectDir) throw new Error(`Cannot resolve ${label}; project root is unavailable`);
    const value = valueAtPath(await readIntakeCredentials(projectDir), reference.secret);
    if (typeof value !== "string" || !value.length) throw new Error(`Missing ${label} in ${INTAKE_CREDENTIAL_FILE}`);
    return value;
  }
  if (typeof reference === "string") return reference;
  throw new Error(`Invalid ${label} reference`);
}

export async function resolveCredentialReferences(value, options = {}) {
  if (Array.isArray(value)) return Promise.all(value.map((item, index) => resolveCredentialReferences(item, { ...options, label: `${options.label || "credential"}[${index}]` })));
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 1 && ["env", "secret"].includes(keys[0])) return resolveCredentialReference(value, options);
    const entries = await Promise.all(Object.entries(value).map(async ([key, item]) => [key, await resolveCredentialReferences(item, { ...options, label: `${options.label || "credential"}.${key}` })]));
    return Object.fromEntries(entries);
  }
  return value;
}
