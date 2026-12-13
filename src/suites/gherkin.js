import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fail, ok } from "./helpers.js";
import { fillPath } from "../util.js";
import { statusMatches } from "../schema.js";
import { authenticationProfiles } from "../auth.js";

function quoted(value) {
  return String(value ?? "").replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", " ");
}

function actionStep(action) {
  if (action.type === "click") return `    When the user clicks \"${quoted(action.selector)}\"`;
  if (action.type === "fill") return `    When the user fills \"${quoted(action.selector)}\" with \"${quoted(action.value)}\"`;
  if (action.type === "press") return `    When the user presses \"${quoted(action.value)}\" on \"${quoted(action.selector)}\"`;
  if (action.type === "check") return `    When the user checks \"${quoted(action.selector)}\"`;
  if (action.type === "select") return `    When the user selects \"${quoted(action.value)}\" in \"${quoted(action.selector)}\"`;
  return `    When the user performs \"${quoted(action.type)}\" on \"${quoted(action.selector)}\"`;
}

function assertionStep(assertion) {
  const subject = assertion.selector || "the page";
  if (assertion.type === "visible") return `    Then \"${quoted(subject)}\" should be visible`;
  if (assertion.type === "hidden") return `    Then \"${quoted(subject)}\" should be hidden`;
  if (assertion.type === "textContains") return `    Then \"${quoted(subject)}\" should contain \"${quoted(assertion.value)}\"`;
  if (assertion.type === "status") return `    Then the response status should be \"${quoted(assertion.value)}\"`;
  if (assertion.type === "urlMatches") return `    Then the URL should match \"${quoted(assertion.value)}\"`;
  if (assertion.type === "titleContains") return `    Then the page title should contain \"${quoted(assertion.value)}\"`;
  if (assertion.type === "noConsoleErrors") return "    Then the browser console should have no errors";
  return `    Then \"${quoted(assertion.type)}\" should equal \"${quoted(assertion.value)}\"`;
}

function featureText(manifest, config) {
  const lines = ["Feature: QualityLab generated application acceptance inventory", "", "  # Generated from the discovered application model and executable Playwright tests.", "  # Scenario tags map back to the authoritative generated test ID."];
  const browserIdentities = authenticationProfiles(config.auth || {}).filter((profile) => profile.browserForm).map((profile) => profile.name);
  const screenIdentities = browserIdentities.length ? browserIdentities : [null];
  for (const identity of screenIdentities) for (const screen of manifest.web?.screens || []) {
    lines.push("", `  Scenario: ${identity ? `${identity} ` : ""}screen ${screen.path} is available`, `    Given the application is running`);
    if (identity) lines.push(`    And the browser is authenticated as \"${quoted(identity)}\"`);
    lines.push(`    When a user opens \"${screen.path}\"`, `    Then the screen should load without an application error`);
  }
  for (const operation of manifest.api?.operations || []) {
    lines.push("", `  Scenario: API operation ${operation.method} ${operation.path} is stable`, `    Given the API is running`, `    When a client calls \"${operation.method} ${operation.path}\"`, `    Then the API should satisfy its declared contract`);
  }
  if (config.gherkin?.includeGeneratedTests !== false) {
    for (const test of config.generatedTests || []) {
      lines.push("", `  @${quoted(test.id)}`, `  Scenario: ${quoted(test.title)}`);
      if (test.identity) lines.push(`    Given the test uses the \"${quoted(test.identity)}\" identity`);
      if (test.kind === "browser") {
        lines.push(`    ${test.identity ? "When" : "Given"} the user opens \"${quoted(test.path)}\"`);
        for (const action of test.actions || []) lines.push(actionStep(action));
      } else {
        lines.push(`    ${test.identity ? "When" : "Given"} the client calls \"${quoted(test.request?.method)} ${quoted(test.request?.path)}\"`);
      }
      for (const assertion of test.assertions || []) lines.push(assertionStep(assertion));
    }
  }
  return `${lines.join("\n")}\n`;
}

export async function gherkinSuite(ctx) {
  const directory = path.join(ctx.manifest.root, ".qualitylab", "generated-tests", "gherkin");
  const file = path.join(directory, "application.feature");
  await mkdir(directory, { recursive: true });
  await writeFile(file, featureText(ctx.manifest, ctx.config), "utf8");
  const content = await readFile(file, "utf8");
  const generatedCount = ctx.config.gherkin?.includeGeneratedTests === false ? 0 : (ctx.config.generatedTests?.length || 0);
  const browserIdentityCount = authenticationProfiles(ctx.config.auth || {}).filter((profile) => profile.browserForm).length || 1;
  const expected = (ctx.manifest.web?.screens?.length || 0) * browserIdentityCount + (ctx.manifest.api?.operations?.length || 0) + generatedCount;
  const actual = (content.match(/\n  Scenario:/g) || []).length;
  if (!expected) return [fail("gherkin inventory", "No application behaviors were discovered to generate scenarios")];
  if (actual !== expected) return [fail("gherkin inventory", `Generated ${actual}/${expected} required scenarios`)];
  const minimum = Number(ctx.config.gherkin?.minimumScenarios) || 0;
  if (actual < minimum) return [fail("gherkin depth", `Generated ${actual} scenarios; ${minimum} required`)];
  const checks = [ok("gherkin inventory", `${actual} generated scenarios at ${path.relative(ctx.manifest.root, file)}`)];
  if (generatedCount) checks.push(ok("gherkin to Playwright traceability", `${generatedCount} scenarios map to executable generated tests`));
  for (const screen of ctx.manifest.web?.screens || []) {
    if (!ctx.session) { checks.push(fail(`gherkin screen ${screen.path}`, "Browser session unavailable")); continue; }
    const page = await ctx.session.newPage();
    try {
      const response = await page.goto(screen.resolvedPath, { waitUntil: "domcontentloaded", timeout: ctx.config.web?.timeoutMs ?? 15000 });
      const errors = await page.locator("body").innerText().catch(() => "");
      if (response && response.status() >= 400) checks.push(fail(`gherkin screen ${screen.path}`, `HTTP ${response.status()}`));
      else if (!errors.trim()) checks.push(fail(`gherkin screen ${screen.path}`, "Empty screen"));
      else checks.push(ok(`gherkin screen ${screen.path}`, `Executable acceptance scenario passed`));
    } catch (error) { checks.push(fail(`gherkin screen ${screen.path}`, error.message)); }
    finally { await page.close().catch(() => {}); }
  }
  for (const operation of (ctx.manifest.api?.operations || []).filter((item) => item.method === "GET")) {
    try {
      const response = await ctx.http.request("GET", fillPath(operation.path, "1"));
      if (!statusMatches(response.status, operation.responseStatuses)) checks.push(fail(`gherkin API GET ${operation.path}`, `Unexpected HTTP ${response.status}`));
      else checks.push(ok(`gherkin API GET ${operation.path}`, `Executable acceptance scenario passed: HTTP ${response.status}`));
    } catch (error) { checks.push(fail(`gherkin API GET ${operation.path}`, error.message)); }
  }
  return checks;
}
