import { resolveReportDir } from "./config.js";
import { openBrowser } from "./browser.js";
import { createHttpClient, resolveAuth } from "./http.js";
import { getManifest } from "./manifest.js";
import { startServers } from "./servers.js";
import { SUITES } from "./suites/index.js";
import { statusOf, summarize, writeReport } from "./report.js";
import { truncate } from "./util.js";

async function buildContext({ config, manifest, log }) {
  let auth = { token: null, headers: {}, source: "none" };
  if (config.auth) {
    try {
      auth = await resolveAuth(config);
      if (auth.token) log(`auth: ${auth.source}`);
    } catch (error) {
      log(`auth: failed (${error.message}); continuing anonymously`);
      auth = { token: null, headers: {}, source: "none" };
    }
  }

  const http = createHttpClient({
    baseURL: config.api?.baseURL || config.web?.baseURL,
    token: auth.token,
    headers: auth.headers,
    timeoutMs: config.api?.timeoutMs ?? 15000,
  });

  let session = null;
  let browserError = null;

  return {
    config,
    manifest,
    http,
    auth,
    get session() {
      return session;
    },
    get browserError() {
      return browserError;
    },
    async ensureBrowser() {
      if (session) return session;
      if (browserError) throw browserError;
      try {
        session = await openBrowser(config, auth, manifest);
        return session;
      } catch (error) {
        browserError = new Error(`Playwright browser unavailable: ${truncate(error.message)}`);
        throw browserError;
      }
    },
    async close() {
      if (session) await session.close();
    },
  };
}

export async function runQuality({ projectDir, config, manifest, suiteNames, log = () => {} }) {
  config.web.baseURL = config.web.baseURL || manifest.web?.baseURL || null;
  config.api.baseURL = config.api.baseURL || manifest.api?.baseURL || null;
  config.servers = Array.isArray(config.servers) && config.servers.length ? config.servers : manifest.servers || [];

  const selected = SUITES.filter((suite) => suiteNames.includes(suite.name));
  const unknown = suiteNames.filter((name) => !SUITES.some((suite) => suite.name === name));
  if (unknown.length) {
    throw new Error(`Unknown suite(s): ${unknown.join(", ")}. Use "list" to see suites.`);
  }

  const servers = await startServers(config, manifest.root, log);
  const ctx = await buildContext({ config, manifest, log });
  const startedAt = Date.now();
  const results = [];

  try {
    for (const suite of selected) {
      log(`running ${suite.name}`);
      const suiteStart = Date.now();
      let checks;
      const needsBrowser = suite.usesBrowser && manifest.surfaces.includes("web_ui");
      if (needsBrowser) {
        try {
          await ctx.ensureBrowser();
          checks = await suite.run(ctx);
        } catch (error) {
          checks = [{ name: `${suite.name} browser`, status: "failed", detail: error.message }];
        }
      } else {
        checks = await suite.run(ctx);
      }
      const status = checks.some((check) => check.status === "failed")
        ? "failed"
        : checks.every((check) => check.status === "skipped")
          ? "skipped"
          : "passed";
      results.push({ name: suite.name, status, durationMs: Date.now() - suiteStart, checks });
      log(`${suite.name}: ${status}`);
    }
  } finally {
    await ctx.close().catch(() => {});
    await servers.stop().catch(() => {});
  }

  const finishedAt = new Date().toISOString();
  const result = {
    name: manifest.name,
    project: manifest.root,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt,
    durationMs: Date.now() - startedAt,
    status: statusOf(results),
    summary: summarize(results),
    manifest: {
      surfaces: manifest.surfaces,
      screens: manifest.web?.screens?.length ?? 0,
      operations: manifest.api?.operations?.length ?? 0,
      warnings: manifest.warnings ?? [],
    },
    servers: servers.names,
    suites: results,
  };

  const reportDir = resolveReportDir(projectDir, config);
  const files = await writeReport(reportDir, result);
  return { ...result, reportDir, files };
}

export async function prepareManifest(projectDir, config, { refresh = true } = {}) {
  return getManifest(projectDir, config, { refresh });
}
