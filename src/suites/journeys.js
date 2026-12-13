import { expect } from "playwright/test";
import { locatorFor, performBrowserAction } from "../tools/browser-steps.js";
import { guardJourneyRequests } from "../tools/journey-requests.js";
import { fail, ok, skip } from "./helpers.js";

const ACTIONS = new Set(["click", "fill", "press", "check", "select", "hover", "waitFor"]);
const ASSERTIONS = new Set(["visible", "editable", "textContains", "textMatches", "valueEquals", "attributeEquals", "urlMatches", "numberSum", "numberChanged"]);

function localPath(value) {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !/[\\\u0000-\u001f]/.test(value);
}

function validateJourney(journey) {
  if (!journey?.name || !/^[A-Za-z0-9_-]+$/.test(journey.id || "") || !Array.isArray(journey.steps) || !journey.steps.length) {
    throw new Error("A journey needs a unique ID, a name, and at least one checkpoint");
  }
  for (const rule of journey.readRequests || []) {
    if (rule.method !== "POST" || !localPath(rule.path) || /[?#]/.test(rule.path) || !Object.keys(rule.form || {}).length) {
      throw new Error("A read-only POST requires an exact path and form fields identifying the read operation");
    }
  }
  for (const step of journey.steps) {
    if (!step.name || (step.open !== undefined && !localPath(step.open))) throw new Error("A checkpoint needs a name and an optional relative application URL");
    if (!step.capture?.length && !step.assert?.length) throw new Error(`Checkpoint "${step.name}" needs an observation or assertion`);
    if (step.requireRequest && !step.allowRequests?.length) throw new Error(`Checkpoint "${step.name}" needs an explicitly allowed request`);
    for (const action of step.actions || []) {
      if (!ACTIONS.has(action.type) || !action.selector) throw new Error(`Checkpoint "${step.name}" has an invalid browser action`);
    }
    for (const assertion of step.assert || []) {
      if (!ASSERTIONS.has(assertion.type) || !assertion.expected) throw new Error(`Checkpoint "${step.name}" has an invalid assertion`);
    }
    for (const rule of step.allowRequests || []) {
      if (!["GET", "POST", "PUT", "PATCH"].includes(rule.method) || !localPath(rule.path) || /[?#]/.test(rule.path)
          || (rule.method === "GET" && !Object.keys(rule.query || {}).some((key) => journey.stateQueryKeys?.includes(key)))
          || (rule.method !== "GET" && !Object.keys(rule.form || {}).length)) {
        throw new Error(`Checkpoint "${step.name}" needs an exact request path and state-changing query or form fields`);
      }
    }
  }
}

function numberIn(value, { scale = 0, decimal = ".", group = "," } = {}) {
  if (!Number.isInteger(scale) || scale < 0 || scale > 6 || decimal === group) throw new Error("Invalid number format");
  const tokens = String(value).match(/[+-]?\d[\d.,\u00a0\u202f]*/g) || [];
  if (tokens.length !== 1) throw new Error(`Expected one numeric value. Observed "${String(value).trim().slice(0, 100)}"`);
  const token = tokens[0].trim().replaceAll(group, "").replace(/[\u00a0\u202f]/g, "");
  const [whole, fraction = "", extra] = token.split(decimal);
  if (extra !== undefined || !/^[+-]?\d+$/.test(whole) || !/^\d*$/.test(fraction) || fraction.length > scale) {
    throw new Error(`Cannot interpret "${token}" as a number with ${scale} decimal places`);
  }
  const digits = Number(whole.replace(/^[+-]/, "") + fraction.padEnd(scale, "0"));
  if (!Number.isSafeInteger(digits)) throw new Error("Observed numeric value is outside the supported range");
  return whole.startsWith("-") ? -digits : digits;
}

async function readNumber(page, source, captures, timeout) {
  if (source.ref) {
    if (!captures.has(source.ref)) throw new Error(`Observation "${source.ref}" is unavailable`);
    return captures.get(source.ref);
  }
  const control = locatorFor(page, source.selector);
  if (source.optional && !(await control.count())) return 0;
  await expect(control).toBeVisible({ timeout });
  return numberIn(source.from === "value" ? await control.inputValue({ timeout }) : await control.innerText({ timeout }), source);
}

async function verify(page, assertion, captures, timeout) {
  const options = { timeout };
  const control = assertion.selector ? locatorFor(page, assertion.selector) : null;
  switch (assertion.type) {
    case "visible": await expect(control).toBeVisible(options); break;
    case "editable": await expect(control).toBeEditable(options); break;
    case "textContains": await expect(control).toContainText(assertion.value, options); break;
    case "textMatches": await expect(control).toHaveText(new RegExp(assertion.value), options); break;
    case "valueEquals": await expect(control).toHaveValue(String(assertion.value), options); break;
    case "attributeEquals": await expect(control).toHaveAttribute(assertion.attribute, String(assertion.value), options); break;
    case "urlMatches": await expect(page).toHaveURL(new RegExp(assertion.value), options); break;
    case "numberSum":
    case "numberChanged": {
      const actual = await readNumber(page, assertion.actual, captures, timeout);
      let expected = 0;
      for (const term of assertion.terms) {
        const factor = term.factor ?? 1;
        if (!Number.isSafeInteger(factor)) throw new Error("A numeric term needs an integer factor");
        expected += (await readNumber(page, term, captures, timeout)) * factor;
      }
      if (!Number.isSafeInteger(expected)) throw new Error("Expected numeric value is outside the supported range");
      if (assertion.type === "numberSum" ? actual !== expected : actual === expected) {
        const scale = assertion.actual.scale ?? 0;
        const display = (value) => (value / 10 ** scale).toFixed(scale);
        const relationship = assertion.type === "numberSum" ? "expected" : "value before the action";
        throw new Error(`Observed ${display(actual)}. ${relationship}: ${display(expected)}.`);
      }
      return `Observed ${(actual / 10 ** (assertion.actual.scale ?? 0)).toFixed(assertion.actual.scale ?? 0)}.`;
    }
  }
}

function checkDetails(journey, step, index) {
  return {
    testId: `${journey.id}-${index + 1}`,
    scenario: `${journey.name} · ${step.name}`,
    expected: (step.assert || []).map(({ expected }) => expected).join(" ") || "The required observations are available.",
    route: step.open,
    identity: journey.identity || null,
    metadata: { journeyId: journey.id, requirementIds: step.requirementIds || [] },
  };
}

async function runJourney(ctx, journey) {
  const hasWrites = journey.steps.some((step) => step.allowRequests?.length);
  if (hasWrites && !ctx.config.testData?.cleanup && !(journey.sessionScoped && !journey.identity && !ctx.defaultIdentity)) {
    throw new Error("A journey with permitted writes needs cleanup or an isolated anonymous session");
  }
  const isolated = await ctx.fork();
  const checks = [];
  const captures = new Map();
  const timeout = journey.timeoutMs ?? ctx.config.web.timeoutMs ?? 15000;
  try {
    const session = await isolated.ensureBrowser(journey.identity || isolated.defaultIdentity);
    session.setActiveSuite("journeys");
    const origin = new URL(ctx.manifest.web.baseURL).origin;
    const guard = await guardJourneyRequests(session.context, origin, ctx.config, journey);
    const page = await session.newPage({ captureFinal: false });
    let blockedBy = null;
    for (const [index, step] of journey.steps.entries()) {
      const metadata = checkDetails(journey, step, index);
      if (blockedBy) {
        checks.push(skip(metadata.scenario, `Blocked by checkpoint "${blockedBy}".`, metadata));
        continue;
      }
      guard.start(step);
      let stage = "action";
      let failure;
      let assertionsExecuted = 0;
      const observations = [];
      try {
        if (step.open) {
          const response = await page.goto(new URL(step.open, origin).href, { waitUntil: "domcontentloaded", timeout });
          if (response?.status() >= 400) throw new Error(`Navigation returned HTTP ${response.status()}`);
        }
        for (const action of step.actions || []) await performBrowserAction(locatorFor(page, action.selector), action, timeout);
        stage = "assertion";
        for (const source of step.capture || []) captures.set(source.name, await readNumber(page, source, captures, timeout));
        for (const assertion of step.assert || []) {
          assertionsExecuted++;
          const detail = await verify(page, assertion, captures, timeout);
          if (detail) observations.push(detail);
        }
      } catch (error) {
        failure = error;
      }
      const denied = guard.rejected();
      const missingAction = step.requireRequest && !guard.wasSent();
      const observation = await session.capture(page, `${metadata.testId}-${failure || denied.length || missingAction ? "failed" : "passed"}`);
      if (observation) metadata.evidence = [observation.artifactId].filter(Boolean);
      metadata.executionMetrics = { assertionsPlanned: step.assert?.length || 0, assertionsExecuted };
      if (denied.length) metadata.metadata.blockedRequests = denied;
      if (missingAction || (failure && denied.length)) {
        blockedBy = step.name;
        checks.push(skip(metadata.scenario, denied.length ? `Blocked request: ${denied.join(", ")}.` : "The authorized request was not observed.", metadata));
      } else if (failure) {
        blockedBy = step.name;
        checks.push(fail(metadata.scenario, failure.message, { ...metadata, classification: stage === "action" ? "test-design-or-setup" : "confirmed-product-issue" }));
      } else {
        checks.push(ok(metadata.scenario, observations.join(" ") || metadata.expected, metadata));
      }
    }
    return checks;
  } finally {
    await isolated.close();
  }
}

export async function journeysSuite(ctx) {
  const journeys = ctx.config.journeys || [];
  if (!journeys.length) return [skip("Browser journeys", "No project journeys configured")];
  const results = [];
  ctx.runContext?.writeJson("journeys/checkpoints.json", journeys, "journey-checkpoints");
  const ids = new Set();
  for (const journey of journeys) {
    try {
      validateJourney(journey);
      if (ids.has(journey.id)) throw new Error(`Duplicate journey ID "${journey.id}"`);
      ids.add(journey.id);
      results.push(...await runJourney(ctx, journey));
    } catch (error) {
      results.push(fail(journey?.name || "Browser journey", error.message, { classification: "test-design-or-setup" }));
    }
  }
  return results;
}
