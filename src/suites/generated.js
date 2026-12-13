import { expect } from "playwright/test";
import { valueAtPath } from "../util.js";
import { fail, ignoredConsoleError, ok } from "./helpers.js";
import { operationSafety } from "../safety.js";
import { guardReadOnlyBrowserRequests, verifyReadOnlyBrowserAction } from "../tools/browser-action-safety.js";
import { locatorFor, performBrowserAction } from "../tools/browser-steps.js";

function equal(actual, expected) { return JSON.stringify(actual) === JSON.stringify(expected); }
function pairs(values) { return Object.fromEntries((values || []).map((item) => [item.name, item.value])); }
function selectorFallbacks(selector) {
  const value = String(selector || "");
  const candidates = [];
  const testId = value.match(/\[(?:data-test|data-testid)=['"]?([^'"\]]+)/i)?.[1];
  if (testId) {
    candidates.push(`[data-test=${JSON.stringify(testId)}]`, `[data-testid=${JSON.stringify(testId)}]`);
    const semantic = testId.replace(/^(?:input|button|link|field)-/, "");
    const safeId = semantic.replace(/[^a-zA-Z0-9_-]/g, "");
    candidates.push(`[name=${JSON.stringify(semantic)}]`, safeId ? `#${safeId}` : null);
  }
  const name = value.match(/\[name=['"]?([^'"\]]+)/i)?.[1];
  if (name) candidates.push(`[name=${JSON.stringify(name)}]`, `[data-test=${JSON.stringify(name)}]`, `[data-testid=${JSON.stringify(name)}]`);
  return [...new Set(candidates.filter((item) => item && item !== value))];
}

async function resolveLocator(page, selector, { required = true, waitMs = 0 } = {}) {
  const attempts = [selector, ...selectorFallbacks(selector)];
  const diagnostics = [];
  for (const candidate of attempts) {
    let locator;
    try {
      locator = locatorFor(page, candidate);
      const count = await locator.count();
      diagnostics.push(`${candidate}: ${count}`);
      if (count === 1) return { locator, selector: candidate, repaired: candidate !== selector };
      if (count > 1) {
        const visible = [];
        for (let index = 0; index < Math.min(count, 20); index += 1) if (await locator.nth(index).isVisible().catch(() => false)) visible.push(index);
        if (visible.length === 1) return { locator: locator.nth(visible[0]), selector: candidate, repaired: candidate !== selector || count > 1 };
      }
    } catch (error) {
      diagnostics.push(`${candidate}: ${error.message}`);
    }
  }
  if (!required) return { locator: locatorFor(page, selector), selector, repaired: false, missing: true };
  if (waitMs > 0) {
    await locatorFor(page, selector).first().waitFor({ state: "attached", timeout: waitMs }).catch(() => {});
    return resolveLocator(page, selector);
  }
  const error = new Error(`Test design failure: selector ${JSON.stringify(selector)} did not resolve uniquely (${diagnostics.join("; ")})`);
  error.classification = "test-design-or-setup";
  throw error;
}

async function runHttp(ctx, test) {
  const request = test.request;
  const method = String(request.method || "GET").toUpperCase();
  const safety = operationSafety(ctx.config, { surface: "api", method, path: request.path, mutatesState: ["POST", "PUT", "PATCH", "DELETE"].includes(method), destructive: method === "DELETE" });
  if (!safety.allowed) throw new Error(`${method} is blocked: ${safety.reason}`);
  const body = ["GET", "HEAD"].includes(method) ? undefined : request.body;
  const metrics = { actionsPlanned: 0, actionsExecuted: 0, assertionsPlanned: test.assertions.length, assertionsExecuted: 0 };
  try {
    const client = ctx.httpForIdentity ? await ctx.httpForIdentity(test.identity || ctx.defaultIdentity) : ctx.http;
    const response = await client.request(method, request.path, {
      headers: pairs(request.headers),
      query: pairs(request.query),
      body,
      redirect: ctx.config.readOnlyGeneratedReplay === true ? "manual" : undefined,
    });
    for (const assertion of test.assertions) {
      metrics.assertionsExecuted += 1;
      if (assertion.type === "status" && response.status !== Number(assertion.value)) throw new Error(`HTTP ${response.status}, expected ${assertion.value}`);
      if (assertion.type === "bodyContains" && !response.text.includes(String(assertion.value))) throw new Error(`Body does not contain ${JSON.stringify(assertion.value)}`);
      if (assertion.type === "bodyNotContains" && response.text.includes(String(assertion.value))) throw new Error(`Body unexpectedly contains ${JSON.stringify(assertion.value)}`);
      if (assertion.type === "jsonPathEquals") {
        const dotted = assertion.path?.replace(/^\$(?:\.|$)/, "");
        if (!equal(valueAtPath(response.json, dotted), assertion.value)) throw new Error(`${assertion.path} did not equal ${JSON.stringify(assertion.value)}`);
      }
    }
    return { detail: `HTTP ${response.status}`, metrics, repairs: [] };
  } catch (error) {
    error.executionMetrics = metrics;
    throw error;
  }
}

async function runBrowser(ctx, test) {
  const session = await ctx.ensureBrowser(test.identity || ctx.defaultIdentity);
  session.setActiveSuite(test.identity ? `generated-${test.identity}` : "generated");
  const page = await session.newPage();
  const consoleErrors = [];
  const networkResponses = [];
  const metrics = { actionsPlanned: (test.actions || []).length, actionsExecuted: 0, assertionsPlanned: test.assertions.length, assertionsExecuted: 0 };
  const repairs = [];
  let checkReadOnly = () => {};
  let outcome = "failed";
  let checkingOutcome = false;
  page.on("console", (message) => {
    const location = message.location();
    if (message.type() === "error" && !ignoredConsoleError(message.text(), location?.url, ctx.config.web?.ignoreConsole, ctx.network)) consoleErrors.push(message.text());
  });
  page.on("response", (response) => {
    try {
      const url = new URL(response.url());
      networkResponses.push({ method: response.request().method(), path: url.pathname, status: response.status() });
    } catch { /* ignore non-URL response metadata */ }
  });
  try {
    const readOnlyActions = test.mutates_state ? [] : test.actions || [];
    const replay = ctx.config.readOnlyGeneratedReplay === true;
    checkReadOnly = await guardReadOnlyBrowserRequests(page, readOnlyActions, {
      always: replay,
      origin: replay ? new URL(ctx.config.web.baseURL).origin : null,
    });
    const response = await page.goto(test.path, { waitUntil: "domcontentloaded", timeout: ctx.config.web?.timeoutMs ?? 15000 });
    const actionTimeout = ctx.config.generation?.browserActionTimeoutMs ?? 5000;
    for (const [index, action] of (test.actions || []).entries()) {
      const resolved = await resolveLocator(page, action.selector, { waitMs: actionTimeout });
      const locator = resolved.locator;
      if (resolved.repaired) repairs.push({ step: index + 1, from: action.selector, to: resolved.selector });
      if (!test.mutates_state) await verifyReadOnlyBrowserAction(locator, action, actionTimeout);
      await performBrowserAction(locator, action, actionTimeout);
      metrics.actionsExecuted += 1;
      if (ctx.config.evidence?.screenshots === "diagnostic") await session.capture?.(page, `${test.id}-step-${index + 1}`);
    }
    checkingOutcome = true;
    const assertionOptions = { timeout: actionTimeout };
    const target = async (selector) => (await resolveLocator(page, selector, { waitMs: actionTimeout })).locator;
    for (const assertion of test.assertions) {
      metrics.assertionsExecuted += 1;
      if (assertion.type === "status" && response?.status() !== Number(assertion.value)) throw new Error(`HTTP ${response?.status()}, expected ${assertion.value}`);
      if (assertion.type === "visible") await expect(await target(assertion.selector)).toBeVisible(assertionOptions);
      if (assertion.type === "hidden") await expect((await resolveLocator(page, assertion.selector, { required: false })).locator).toBeHidden(assertionOptions);
      if (assertion.type === "textContains") await expect(await target(assertion.selector || "body")).toContainText(String(assertion.value), assertionOptions);
      if (assertion.type === "urlMatches") await expect(page).toHaveURL(new RegExp(String(assertion.value)), assertionOptions);
      if (assertion.type === "titleContains") await expect.poll(() => page.title(), assertionOptions).toContain(String(assertion.value));
      if (assertion.type === "noConsoleErrors" && consoleErrors.length) throw new Error(`Console errors: ${consoleErrors.join("; ")}`);
      if (assertion.type === "valueEquals") await expect(await target(assertion.selector)).toHaveValue(String(assertion.value), assertionOptions);
      if (assertion.type === "attributeEquals") await expect(await target(assertion.selector)).toHaveAttribute(assertion.path, String(assertion.value), assertionOptions);
      if (assertion.type === "countEquals") await expect(locatorFor(page, assertion.selector)).toHaveCount(Number(assertion.value), assertionOptions);
      if (assertion.type === "noBrokenImages") {
        const broken = await page.locator(assertion.selector || "img").evaluateAll((images) => images.filter((image) => !image.complete || image.naturalWidth === 0).map((image) => image.currentSrc || image.src || image.alt));
        if (broken.length) throw new Error(`Broken images: ${broken.join(", ")}`);
      }
      if (assertion.type === "noHorizontalOverflow") {
        const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth || 0) - window.innerWidth);
        if (overflow > Number(assertion.value || 0)) throw new Error(`Horizontal overflow is ${overflow}px`);
      }
      if (assertion.type === "noOverlap") {
        const first = await (await resolveLocator(page, assertion.selector)).locator.boundingBox();
        const second = await (await resolveLocator(page, assertion.path)).locator.boundingBox();
        if (first && second && Math.min(first.x + first.width, second.x + second.width) > Math.max(first.x, second.x) && Math.min(first.y + first.height, second.y + second.height) > Math.max(first.y, second.y)) throw new Error(`${assertion.selector} overlaps ${assertion.path}`);
      }
      if (assertion.type === "networkResponse") {
        const method = assertion.selector ? String(assertion.selector).toUpperCase() : null;
        const matches = (entry) => entry.path === assertion.path && (!method || entry.method === method);
        let match = networkResponses.find(matches);
        if (!match) {
          await page.waitForResponse((entry) => matches({ path: new URL(entry.url()).pathname, method: entry.request().method() }), assertionOptions).catch(() => {});
          match = networkResponses.find(matches);
        }
        if (!match) throw new Error(`No ${method || "HTTP"} response was observed for ${assertion.path}`);
        if (match.status !== Number(assertion.value)) throw new Error(`${method || match.method} ${assertion.path} returned HTTP ${match.status}, expected ${assertion.value}`);
      }
    }
    checkReadOnly();
    outcome = "passed";
    return { detail: `${metrics.actionsExecuted} action(s), ${metrics.assertionsExecuted} assertion(s)`, metrics, repairs };
  } catch (error) {
    let failure = error;
    try { checkReadOnly(); } catch (guardError) { failure = guardError; }
    if (checkingOutcome && !failure.classification) failure.classification = "generated-candidate";
    failure.executionMetrics = metrics;
    failure.repairs = repairs;
    throw failure;
  } finally {
    await session.capture?.(page, `${test.id}-${outcome}`);
    await page.close().catch(() => {});
  }
}

async function executeCases(ctx, tests) {
  const checks = [];
  for (const test of tests) {
    try {
      const target = test.kind === "browser" ? test.path : test.request?.path;
      const safety = operationSafety(ctx.config, { surface: test.kind === "browser" ? "browser" : "api", method: test.request?.method || "GET", path: target, description: `${test.title} ${test.objective}`, mutatesState: test.mutates_state, destructive: test.destructive });
      if (!safety.allowed) throw new Error(`Generated test blocked: ${safety.reason}`);
      const executed = test.kind === "http" ? await runHttp(ctx, test) : await runBrowser(ctx, test);
      checks.push({ ...ok(`generated ${test.id}: ${test.title}`, executed.detail), testId: test.id, identity: test.identity || ctx.defaultIdentity || null, classification: "passed", executionMetrics: executed.metrics, repairs: executed.repairs, metadata: { objective: test.objective, riskIds: test.risk_ids, requirementIds: test.requirement_ids, identity: test.identity || ctx.defaultIdentity || null } });
    } catch (error) {
      const classification = error.classification || (/Timeout|locator|selector/i.test(error.message) ? "test-design-or-setup" : "product-candidate");
      checks.push({ ...fail(`generated ${test.id}: ${test.title}`, error.message), testId: test.id, identity: test.identity || ctx.defaultIdentity || null, classification, executionMetrics: error.executionMetrics || { assertionsPlanned: test.assertions.length, assertionsExecuted: 0 }, repairs: error.repairs || [], metadata: { objective: test.objective, riskIds: test.risk_ids, requirementIds: test.requirement_ids, identity: test.identity || ctx.defaultIdentity || null } });
    }
  }
  return checks;
}

export async function generatedSuite(ctx) {
  const tests = ctx.config.generatedTests || [];
  if (!tests.length) return [fail("generated test inventory", "No provider-generated executable tests were provided")];
  const browser = tests.filter((test) => test.kind === "browser");
  const api = tests.filter((test) => test.kind === "http");
  const readOnly = tests.every((test) => !test.mutates_state && !test.destructive &&
    (test.kind === "browser" || ["GET", "HEAD", "OPTIONS"].includes(test.request?.method?.toUpperCase())));
  if (!ctx.parallelSurfaces || !readOnly || !browser.length || !api.length) return executeCases(ctx, tests);

  const apiContext = await ctx.fork();
  try {
    ctx.runContext?.event({ phase: "EXECUTING", suite: "generated", event: "generated_surface_lanes_started",
      message: "Started generated UI and API lanes", data: { browser: browser.length, api: api.length } });
    const batches = await Promise.allSettled([executeCases(ctx, browser), executeCases(apiContext, api)]);
    const checksById = new Map(batches.flatMap((batch) => {
      if (batch.status === "rejected") throw batch.reason;
      return batch.value.map((check) => [check.testId, check]);
    }));
    return tests.map((test) => checksById.get(test.id));
  } finally {
    await apiContext.close();
  }
}
