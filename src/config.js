import { access, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";

export const DEFAULT_CONFIG = {
  name: null,
  profile: "standard",
  suites: null,
  web: {
    baseURL: null,
    screens: [],
    // 0 means crawl until the same-origin link graph is exhausted.
    maxPages: 0,
    timeoutMs: 15000,
    headless: true,
    ignoreConsole: [],
    styleExpectations: [],
  },
  api: {
    baseURL: null,
    openapi: null,
    discovery: "auto",
    includeMethods: [],
    excludePaths: [],
    includeNamespaces: [],
    excludeNamespaces: [],
    maxOperations: 0,
    timeoutMs: 15000,
    bestPractices: {
      requireOpenApi: true,
      requireDocumentationUi: true,
      requireVersioning: true,
      requireOperationIds: true,
      requireErrorResponses: true,
      requirePaginationMetadata: true,
      maximumPageSize: 100,
      maxCollectionOperations: 0,
      openapiPaths: [],
      documentationPaths: [],
    },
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
    tags: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
    failOn: "any",
    states: [],
  },
  visual: {
    baselineDir: ".qualitylab/visual-baselines",
    maxDiffPixelRatio: 0.01,
    threshold: 0.1,
    maskSelectors: [],
    updateBaselines: false,
  },
  mutation: {
    command: null,
    timeoutMs: 900000,
    minimumScore: 80,
    scorePattern: null,
  },
  performance: {
    maxNavigationMs: 3000,
    maxTransferBytes: 5000000,
  },
  reliability: {
    repetitions: 5,
    maxOperations: 10,
  },
  compatibility: {
    browsers: ["chromium", "firefox", "webkit"],
    maxLayoutDifferencePx: 12,
    viewports: [
      { name: "mobile", width: 390, height: 844 },
      { name: "tablet", width: 768, height: 1024 },
      { name: "desktop", width: 1440, height: 900 },
    ],
  },
  concurrency: {
    parallelRequests: 5,
  },
  boundary: {
    maxScreens: 12,
    maxInputsPerScreen: 12,
  },
  gherkin: {
    includeGeneratedTests: true,
    minimumScenarios: 0,
  },
  evals: {
    directory: "tests/agent_evals",
  },
  evaluation: {
    enabled: true,
    directory: ".qualitylab/registries",
    requireDataset: false,
    minimumRecall: null,
    failBelowMinimum: false,
  },
  service: {
    host: "127.0.0.1",
    port: 8787,
  },
  adapters: {},
  safety: {
    allowDestructive: false,
    allowDataMutation: false,
    allowedHosts: [],
    mutationRules: [],
  },
  testData: {
    setup: null,
    cleanup: null,
  },
  journeys: [],
  execution: {
    failOnSkipped: true,
    parallelSurfaces: true,
    requestsPerSecondPerHost: 0,
  },
  coverage: {
    enforce: false,
    minimumPageRatio: 0.8,
    minimumControlRatio: 0.8,
    minimumApiOperationRatio: 0.8,
    minimumRequirementRatio: 0.8,
    minimumIdentityRatio: 1,
    minimumBrowserRatio: 1,
    minimumAssertionExecutionRatio: 0.9,
    requireAuthenticatedWhenConfigured: true,
  },
  evidence: {
    screenshots: "focused",
    fullPageScreenshots: true,
    traces: true,
  },
  agentic: {
    enabled: true,
    maxIterations: 1,
  },
  intake: {
    interactive: true,
    requireAnswers: false,
    answers: {},
    interview: {
      version: 1,
      agent: "intake",
      status: "not-started",
      startedAt: null,
      completedAt: null,
      entries: [],
    },
  },
  clarifications: {
    interactive: true,
    requireAnswers: false,
    requireRequirements: false,
    answers: {},
  },
  generation: {
    provider: "codex",
    required: false,
    fallbackToDeterministic: true,
    minimumTests: 0,
    minimumBrowserTests: 0,
    browserActionTimeoutMs: 5000,
    codex: { executable: "codex", model: null, modelCandidates: [], maxModelAttempts: 10, timeoutMs: 900000, ignoreUserConfig: true },
    opencode: { executable: "opencode", model: null, timeoutMs: 900000 },
    claude: { executable: "claude", model: null, timeoutMs: 900000 },
    pi: { executable: "pi", model: null, timeoutMs: 900000 },
    command: { name: "external-harness", argv: [], healthcheckArgv: [], timeoutMs: 900000 },
    selection: null,
  },
  authorization: {
    identities: [],
    cases: [],
  },
  adversarial: {
    mode: "safe",
    maxScreens: 10,
  },
  security: {
    scanTests: false,
    excludePaths: [],
  },
  exploration: {
    testEveryLink: true,
    testEveryButton: true,
    maxLinksPerPage: 0,
    maxButtonsPerPage: 0,
    // Deprecated compatibility alias. maxButtonsPerPage takes precedence.
    maxActionsPerPage: 0,
    interactionTimeoutMs: 5000,
    settleMs: 250,
  },
  e2e: {
    startPaths: ["/"],
    blockedPaths: ["/logout", "/signout", "/sign-out", "/delete", "/reset"],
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
  if (env.QUALITYLAB_WEB_URL) applyWebTarget(config, env.QUALITYLAB_WEB_URL);
  if (env.QUALITYLAB_API_URL) config.api.baseURL = env.QUALITYLAB_API_URL;
  if (env.QUALITYLAB_OPENAPI) config.api.openapi = env.QUALITYLAB_OPENAPI;
  if (env.QUALITYLAB_REPORT_DIR) config.report.dir = env.QUALITYLAB_REPORT_DIR;
}

export function applyWebTarget(config, value) {
  if (!value) return config;
  let target;
  try { target = new URL(String(value)); }
  catch { throw new Error(`web target must be an absolute http(s) URL: ${value}`); }
  if (!['http:', 'https:'].includes(target.protocol)) throw new Error(`web target must use http or https: ${value}`);
  config.web ||= {};
  config.e2e ||= {};
  config.web.baseURL = target.origin;
  const startPath = `${target.pathname || "/"}${target.search || ""}`;
  if (startPath !== "/") {
    if (!Array.isArray(config.web.screens) || config.web.screens.length === 0) config.web.screens = [startPath];
    if (!Array.isArray(config.e2e.startPaths) || config.e2e.startPaths.length === 0 || (config.e2e.startPaths.length === 1 && config.e2e.startPaths[0] === "/")) {
      config.e2e.startPaths = [startPath];
    }
  }
  return config;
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
  Object.defineProperty(config, "__projectDir", { value: root, enumerable: false, configurable: true });
  if (config.web?.baseURL) applyWebTarget(config, config.web.baseURL);
  applyEnvironment(config);
  return config;
}

export async function writeConfig(projectDir, config) {
  const file = path.join(path.resolve(projectDir), ".qualitylab.json");
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  // The interview persists after every answer; atomic replacement prevents an interruption from corrupting prior answers.
  try {
    await writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, "utf8");
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return file;
}

export function resolveReportDir(projectDir, config) {
  return path.resolve(projectDir, config.report?.dir || DEFAULT_CONFIG.report.dir);
}
