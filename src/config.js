import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export const DEFAULT_CONFIG = {
  name: null,
  suites: ["api", "ui", "e2e", "accessibility", "fuzzing", "adversarial"],
  web: {
    baseURL: null,
    screens: [],
    maxPages: 25,
    timeoutMs: 15000,
    headless: true,
    ignoreConsole: [],
  },
  api: {
    baseURL: null,
    openapi: null,
    timeoutMs: 15000,
  },
  discovery: {
    frontendDir: null,
    backendDir: null,
  },
  auth: null,
  fuzz: {
    runs: 25,
    maxInputLength: 256,
    maxOperations: 10,
  },
  a11y: {
    tags: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
    failOn: "any",
  },
  visual: {
    baselineDir: ".qualitylab/visual-baselines",
    maxDiffPixelRatio: 0.01,
    threshold: 0.1,
    maskSelectors: [],
  },
  adversarial: {
    maxScreens: 10,
  },
  servers: [],
  report: {
    dir: ".qualitylab/reports",
  },
};

const CONFIG_FILES = [".qualitylab.json", "qualitylab.config.json"];

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function deepMerge(base, override) {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return override === undefined ? structuredClone(base) : structuredClone(override);
  }
  const result = { ...base };
  for (const [key, value] of Object.entries(override)) {
    result[key] = isPlainObject(value) && isPlainObject(result[key])
      ? deepMerge(result[key], value)
      : structuredClone(value);
  }
  return result;
}

function applyEnvironment(config) {
  const env = process.env;
  if (env.QUALITYLAB_WEB_URL) config.web.baseURL = env.QUALITYLAB_WEB_URL;
  if (env.QUALITYLAB_API_URL) config.api.baseURL = env.QUALITYLAB_API_URL;
  if (env.QUALITYLAB_OPENAPI) config.api.openapi = env.QUALITYLAB_OPENAPI;
  if (env.QUALITYLAB_AUTH_TOKEN) {
    config.auth = { ...(config.auth || {}), token: env.QUALITYLAB_AUTH_TOKEN };
  }
  if (env.QUALITYLAB_REPORT_DIR) config.report.dir = env.QUALITYLAB_REPORT_DIR;
}

export async function findConfigFile(projectDir) {
  for (const name of CONFIG_FILES) {
    const candidate = path.join(projectDir, name);
    try {
      await access(candidate);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return null;
}

export async function loadConfig(projectDir) {
  const root = path.resolve(projectDir);
  let raw = {};
  for (const name of CONFIG_FILES) {
    try {
      raw = JSON.parse(await readFile(path.join(root, name), "utf8"));
      break;
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw new Error(`Cannot read ${name}: ${error.message}`);
    }
  }
  const config = deepMerge(DEFAULT_CONFIG, raw);
  applyEnvironment(config);
  return config;
}

export async function writeConfig(projectDir, config) {
  const file = path.join(path.resolve(projectDir), ".qualitylab.json");
  await writeFile(file, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  return file;
}

export function resolveReportDir(projectDir, config) {
  return path.resolve(projectDir, config.report?.dir || DEFAULT_CONFIG.report.dir);
}
