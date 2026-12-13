import { resolveReportDir } from "./config.js";
import { openBrowser } from "./browser.js";
import { createHttpClient, resolveAuth } from "./http.js";
import { getManifest } from "./manifest.js";
import { startServers } from "./servers.js";
import { SUITES } from "./suites/index.js";
import { statusOf, summarize, writeReport } from "./report.js";
import { truncate } from "./util.js";
import { runFixtureHook } from "./fixtures.js";
import { authenticationProfiles, browserIdentityNames } from "./auth.js";
import { requestPolicy } from "./tools/request-pacing.js";

const PARALLEL_API_SUITES = new Set(["api", "api-best-practices", "contract", "reliability"]);
const PARALLEL_UI_SUITES = new Set(["ui", "e2e", "accessibility", "visual", "compatibility"]);

function canOverlapSurfaces(manifest, config) {
  const safety = config.safety || {};
  const writesAllowed = safety.allowDataMutation || safety.allowDestructive ||
    safety.mutationRules?.some((rule) => rule.effect === "allow" && rule.enabled !== false);
  return config.execution?.parallelSurfaces !== false && !writesAllowed &&
    !Object.keys(config.adapters || {}).length && !config.testData?.setup && !config.testData?.cleanup &&
    manifest.surfaces.includes("web_ui") && manifest.surfaces.includes("rest_api");
}

export async function createExecutionContext({ config, manifest, log = () => {}, runContext = null, browserName = null, identityState = null }) {
  if (!config.__projectDir && manifest?.root) Object.defineProperty(config, "__projectDir", { value: manifest.root, enumerable: false, configurable: true });
  const profiles = authenticationProfiles(config.auth || {});
  const configuredBrowserIdentities = browserIdentityNames(config.auth || {});
  const defaultIdentity = config.auth?.defaultIdentity || configuredBrowserIdentities[0] || profiles[0]?.name || null;
  const network = requestPolicy(config, manifest);
  identityState ||= { authByIdentity: new Map(), httpByIdentity: new Map(), pending: new Map() };
  const { authByIdentity, httpByIdentity, pending } = identityState;
  const sessions = new Map();
  const browserErrors = new Map();
  let activeIdentity = defaultIdentity;

  const identityKey = (identity) => identity || "__anonymous__";
  async function ensureIdentity(identity = activeIdentity, { anonymous = false } = {}) {
    const key = anonymous ? "__explicit_anonymous__" : identityKey(identity);
    if (!authByIdentity.has(key) && !pending.has(key)) {
      const unauthenticated = anonymous || !config.auth;
      const login = unauthenticated
        ? Promise.resolve({ token: null, headers: {}, source: "none", identity: null })
        : resolveAuth(config, { identity, network });
      pending.set(key, login.then((auth) => {
        authByIdentity.set(key, auth);
        httpByIdentity.set(key, createHttpClient({
          baseURL: config.api?.baseURL || config.web?.baseURL,
          token: auth.token,
          headers: auth.headers,
          timeoutMs: config.api?.timeoutMs ?? 15000,
          network,
        }));
        if (auth.token) log(`auth ${identity || "default"}: ${auth.source}`);
      }).catch((error) => {
        throw new Error(`Authentication failed for ${identity || "default"}: ${error.message}`);
      }).finally(() => pending.delete(key)));
    }
    await pending.get(key);
    return { auth: authByIdentity.get(key), http: httpByIdentity.get(key) };
  }
  await ensureIdentity(defaultIdentity);

  return {
    config,
    manifest,
    network,
    runContext,
    profiles,
    browserIdentities: configuredBrowserIdentities.length ? configuredBrowserIdentities : [defaultIdentity],
    defaultIdentity,
    parallelSurfaces: canOverlapSurfaces(manifest, config),
    get identity() {
      return activeIdentity;
    },
    get http() {
      return httpByIdentity.get(identityKey(activeIdentity));
    },
    get auth() {
      return authByIdentity.get(identityKey(activeIdentity));
    },
    get session() {
      return sessions.get(identityKey(activeIdentity)) || null;
    },
    get browserError() {
      return browserErrors.get(identityKey(activeIdentity)) || null;
    },
    setActiveIdentity(identity) {
      activeIdentity = identity || defaultIdentity;
    },
    async httpForIdentity(identity) {
      return (await ensureIdentity(identity)).http;
    },
    async anonymousHttp() {
      return (await ensureIdentity(null, { anonymous: true })).http;
    },
    fork() {
      return createExecutionContext({ config, manifest, log, runContext, browserName, identityState });
    },
    async ensureBrowser(identity = activeIdentity) {
      activeIdentity = identity || defaultIdentity;
      const key = identityKey(activeIdentity);
      if (sessions.has(key)) return sessions.get(key);
      if (browserErrors.has(key)) throw browserErrors.get(key);
      try {
        const resolved = await ensureIdentity(activeIdentity);
        const session = await openBrowser(config, resolved.auth, manifest, runContext, { ...(browserName ? { browserName } : {}), identity: activeIdentity });
        sessions.set(key, session);
        return session;
      } catch (error) {
        const browserError = new Error(`Playwright browser unavailable for ${activeIdentity || "anonymous"}: ${truncate(error.message)}`);
        browserErrors.set(key, browserError);
        throw browserError;
      }
    },
    async close() {
      await Promise.all([...new Set(sessions.values())].map((session) => session.close().catch(() => {})));
    },
  };
}

function executionLanes(suites, { parallelSurfaces, config }) {
  if (!parallelSurfaces) return { serial: suites };
  const api = suites.filter((suite) => PARALLEL_API_SUITES.has(suite.name));
  const ui = suites.filter((suite) => PARALLEL_UI_SUITES.has(suite.name) &&
    !(suite.name === "accessibility" && config.a11y?.states?.length) &&
    !(suite.name === "visual" && config.visual?.updateBaselines));
  if (!api.length || !ui.length) return { serial: suites };
  const concurrent = new Set([...ui, ...api]);
  return { ui, api, serial: suites.filter((suite) => !concurrent.has(suite)) };
}

export async function runQuality({ projectDir, config, manifest, suiteNames, log = () => {}, runContext = null }) {
  config.web.baseURL = config.web.baseURL || manifest.web?.baseURL || null;
  config.api.baseURL = config.api.baseURL || manifest.api?.baseURL || null;
  config.servers = Array.isArray(config.servers) && config.servers.length ? config.servers : manifest.servers || [];

  const selected = SUITES.filter((suite) => suiteNames.includes(suite.name));
  const unknown = suiteNames.filter((name) => !SUITES.some((suite) => suite.name === name));
  if (unknown.length) {
    throw new Error(`Unknown suite(s): ${unknown.join(", ")}. Use "list" to see suites.`);
  }

  const servers = await startServers(config, manifest.root, log);
  const startedAt = Date.now();
  const results = [];
  let ctx = null;
  let cleanupError = null;

  try {
    ctx = await createExecutionContext({ config, manifest, log, runContext });
    await runFixtureHook(ctx, "setup", { log });
    async function executeSuite(ctx, suite) {
      log(`running ${suite.name}`);
      if (ctx.session) ctx.session.setActiveSuite(suite.name);
      runContext?.event({ phase: "EXECUTING", suite: suite.name, event: "suite_started", message: suite.name });
      const suiteStart = Date.now();
      let checks;
      const needsBrowser = suite.usesBrowser && !suite.ownsBrowserSession && manifest.surfaces.includes("web_ui");
      if (needsBrowser) {
        checks = [];
        const identities = ctx.browserIdentities;
        for (const identity of identities) {
          ctx.setActiveIdentity(identity);
          try {
            await ctx.ensureBrowser(identity);
            ctx.session.setActiveSuite(identities.length > 1 ? `${suite.name}-${identity}` : suite.name);
            const identityChecks = await suite.run(ctx);
            checks.push(...identityChecks.map((check) => ({
              ...check,
              name: identities.length > 1 ? `[${identity}] ${check.name}` : check.name,
              identity: check.identity || identity || null,
            })));
          } catch (error) {
            checks.push({ name: identities.length > 1 ? `[${identity}] ${suite.name} browser` : `${suite.name} browser`, status: "failed", detail: error.message, identity: identity || null, classification: "test-design-or-setup" });
          }
        }
      } else if (suite.usesIdentities && ctx.profiles.length) {
        checks = [];
        for (const profile of ctx.profiles) {
          ctx.setActiveIdentity(profile.name);
          try {
            await ctx.httpForIdentity(profile.name);
            const identityChecks = await suite.run(ctx);
            checks.push(...identityChecks.map((check) => ({
              ...check,
              name: ctx.profiles.length > 1 ? `[${profile.name}] ${check.name}` : check.name,
              identity: check.identity || profile.name,
            })));
          } catch (error) {
            checks.push({ name: `[${profile.name}] ${suite.name} authentication`, status: "failed", detail: error.message, identity: profile.name, classification: "test-design-or-setup" });
          }
        }
      } else {
        ctx.setActiveIdentity(ctx.defaultIdentity);
        checks = await suite.run(ctx);
      }
      const status = checks.some((check) => check.status === "failed") || (config.execution?.failOnSkipped !== false && checks.some((check) => check.status === "skipped"))
        ? "failed"
        : checks.every((check) => check.status === "skipped")
          ? "skipped"
          : "passed";
      results.push({ name: suite.name, status, durationMs: Date.now() - suiteStart, checks });
      runContext?.event({ phase: "EXECUTING", suite: suite.name, level: status === "failed" ? "error" : "info", event: "suite_finished", message: `${suite.name}: ${status}`, data: { checks: checks.length, status } });
      log(`${suite.name}: ${status}`);
    }
    const lanes = executionLanes(selected, ctx);
    if (lanes.ui) {
      const api = await ctx.fork();
      const executeLane = async (lane, laneContext, suites) => {
        runContext?.event({ phase: "EXECUTING", event: "execution_lane_started", message: `Started ${lane} lane`, data: { lane, suites: suites.map(({ name }) => name) } });
        for (const suite of suites) {
          try {
            await executeSuite(laneContext, suite);
          } catch (error) {
            results.push({ name: suite.name, status: "failed", durationMs: 0, checks: [{ name: `${suite.name} setup`, status: "failed", detail: error.message, classification: "test-design-or-setup" }] });
            runContext?.event({ phase: "EXECUTING", suite: suite.name, level: "error", event: "suite_finished", message: `${suite.name}: failed` });
          }
        }
      };
      try {
        const completed = await Promise.allSettled([executeLane("UI", ctx, lanes.ui), executeLane("API", api, lanes.api)]);
        for (const task of completed) if (task.status === "rejected") throw task.reason;
      } finally {
        await api.close();
      }
    }
    for (const suite of lanes.serial) await executeSuite(ctx, suite);
    const order = new Map(selected.map(({ name }, index) => [name, index]));
    results.sort((left, right) => order.get(left.name) - order.get(right.name));
  } finally {
    if (ctx) {
      ctx.setActiveIdentity(ctx.defaultIdentity);
      try { await runFixtureHook(ctx, "cleanup", { log }); }
      catch (error) { cleanupError = error; }
    }
    if (ctx) await ctx.close().catch(() => {});
    await servers.stop().catch(() => {});
  }

  if (cleanupError) {
    results.push({
      name: "test-data-cleanup",
      status: "failed",
      durationMs: 0,
      checks: [{ name: "test-data cleanup", status: "failed", detail: cleanupError.message, classification: "test-design-or-setup" }],
    });
  }

  const finishedAt = new Date().toISOString();
  const result = {
    runId: runContext?.runId || null,
    name: manifest.name,
    project: manifest.root,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt,
    durationMs: Date.now() - startedAt,
    status: statusOf(results),
    summary: summarize(results),
    targets: {
      web: config.web?.baseURL || null,
      api: config.api?.baseURL || null,
    },
    manifest: {
      surfaces: manifest.surfaces,
      screens: manifest.web?.screens?.length ?? 0,
      operations: manifest.api?.operations?.length ?? 0,
      warnings: manifest.warnings ?? [],
    },
    servers: servers.names,
    plan: config.runPlan ? {
      profile: config.runPlan.profile,
      requestedSuites: config.runPlan.requestedSuites,
      suites: config.runPlan.suites,
      notApplicableSuites: config.runPlan.notApplicableSuites,
      plannedCases: config.runPlan.cases?.length || 0,
      coverageTargets: config.runPlan.coverageTargets,
    } : null,
    suites: results,
    execution: {
      authentication: (() => {
        const profileResults = ctx ? [...ctx.profiles].map((profile) => {
          ctx.setActiveIdentity(profile.name);
          const session = ctx.session;
          return {
            identity: profile.name,
            roles: profile.roles || [profile.name],
            browserAuthenticated: Boolean(session?.authentication?.authenticated),
            tokenEstablished: Boolean(ctx.auth?.token),
            method: session?.authentication?.method || (ctx.auth?.token ? ctx.auth.source : "none"),
            ...(session?.authentication?.signInControl ? { signInControl: session.authentication.signInControl } : {}),
          };
        }) : [];
        return {
          configured: Boolean(config.auth),
          profiles: profileResults,
          browserAuthenticated: profileResults.some((profile) => profile.browserAuthenticated),
          allBrowserIdentitiesAuthenticated: profileResults.filter((profile) => browserIdentityNames(config.auth || {}).includes(profile.identity)).every((profile) => profile.browserAuthenticated),
          tokenEstablished: profileResults.some((profile) => profile.tokenEstablished),
          method: profileResults.length > 1 ? "multiple" : profileResults[0]?.method || "none",
        };
      })(),
      browser: ctx ? [...new Set([...ctx.browserIdentities].map((identity) => { ctx.setActiveIdentity(identity); return ctx.session?.browserName; }).filter(Boolean))][0] || null : null,
    },
  };

  const reportDir = resolveReportDir(projectDir, config);
  const files = await writeReport(reportDir, result);
  return { ...result, reportDir, files };
}

export async function prepareManifest(projectDir, config, { refresh = true } = {}) {
  return getManifest(projectDir, config, { refresh });
}
