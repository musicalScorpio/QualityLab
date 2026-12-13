import { fail, ok, skip } from "./helpers.js";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

function accessibilitySpec(manifest, config) {
  const screens = (manifest.web?.screens || []).map((screen) => ({ path: screen.resolvedPath || screen.path, name: screen.path }));
  const states = config.a11y?.states || [];
  return `import { test, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const baseURL = ${JSON.stringify(manifest.web?.baseURL)};
const screens = ${JSON.stringify(screens, null, 2)};
const states = ${JSON.stringify(states, null, 2)};
const tags = ${JSON.stringify(config.a11y?.tags || [])};
const failOn = ${JSON.stringify(config.a11y?.failOn || "any")};
const screenshotDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "screenshots");
await mkdir(screenshotDir, { recursive: true });

function failing(violations) {
  if (failOn === "critical") return violations.filter((item) => item.impact === "critical");
  if (failOn === "serious") return violations.filter((item) => ["serious", "critical"].includes(item.impact));
  return violations;
}

async function actions(page, list) {
  for (const action of list || []) {
    if (action.fill) await page.locator(action.fill).fill(String(action.value ?? ""));
    else if (action.click) await page.locator(action.click).click();
    else if (action.press) await page.locator(action.selector || "body").press(action.press);
    else if (action.check) await page.locator(action.check).check();
    else if (action.select) await page.locator(action.select).selectOption(action.value);
  }
}

async function assertAccessible(page) {
  const results = await new AxeBuilder({ page }).withTags(tags).analyze();
  expect(failing(results.violations), JSON.stringify(results.violations, null, 2)).toEqual([]);
  const interactive = await page.locator('a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])').count();
  if (interactive) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement !== document.body && document.activeElement !== document.documentElement)).toBe(true);
  }
}

for (const screen of screens) {
  test(\`WCAG \${screen.name}\`, async ({ page }) => {
    try {
      await page.goto(new URL(screen.path, baseURL).toString(), { waitUntil: "domcontentloaded" });
      await assertAccessible(page);
    } finally {
      const name = screen.name.replace(/[^a-zA-Z0-9]+/g, "-");
      await page.screenshot({ path: path.join(screenshotDir, \`screen-\${name}.png\`), fullPage: true }).catch(() => {});
    }
  });
}

for (const state of states) {
  test(\`WCAG state \${state.name || state.path}\`, async ({ page }) => {
    try {
      await page.goto(new URL(state.path || "/", baseURL).toString(), { waitUntil: "domcontentloaded" });
      await actions(page, state.actions);
      if (state.waitFor) await page.locator(state.waitFor).waitFor({ state: "visible" });
      await assertAccessible(page);
    } finally {
      const name = String(state.name || state.path).replace(/[^a-zA-Z0-9]+/g, "-");
      await page.screenshot({ path: path.join(screenshotDir, \`state-\${name}.png\`), fullPage: true }).catch(() => {});
    }
  });
}
`;
}

async function writeAccessibilitySpec(ctx) {
  const directory = path.join(ctx.manifest.root, ".qualitylab", "generated-tests", "accessibility");
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, "wcag.spec.mjs");
  await writeFile(file, accessibilitySpec(ctx.manifest, ctx.config), "utf8");
  await writeFile(path.join(directory, "README.md"), "# Accessibility test assets\n\n`wcag.spec.mjs` runs the configured WCAG 2.0, 2.1, and 2.2 A/AA axe tags plus keyboard-focus checks for every discovered screen and configured state. Screenshots are written beside the spec and QualityLab also stores run-scoped evidence under `screenshots/by-suite/accessibility/`.\n", "utf8");
  return file;
}

function relevant(violations, failOn) {
  if (failOn === "critical") return violations.filter((violation) => violation.impact === "critical");
  if (failOn === "serious") {
    return violations.filter((violation) => ["serious", "critical"].includes(violation.impact));
  }
  return violations;
}

function summary(violations) {
  return violations
    .map((violation) => `${violation.id} (${violation.impact || "unknown"}): ${violation.help}`)
    .join("; ");
}

async function applyActions(page, actions = []) {
  for (const action of actions) {
    if (action.fill) await page.locator(action.fill).fill(String(action.value ?? ""));
    else if (action.click) await page.locator(action.click).click();
    else if (action.press) await page.locator(action.selector || "body").press(action.press);
    else if (action.check) await page.locator(action.check).check();
    else if (action.select) await page.locator(action.select).selectOption(action.value);
    else throw new Error(`Unknown accessibility state action: ${JSON.stringify(action)}`);
  }
}

async function keyboardCheck(page) {
  const interactive = await page.locator('a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])').count();
  if (!interactive) return null;
  await page.keyboard.press("Tab");
  const focused = await page.evaluate(() => document.activeElement && document.activeElement !== document.body && document.activeElement !== document.documentElement);
  return focused ? null : "Tab navigation did not move focus to an interactive element";
}

async function scan(page, AxeBuilder, tags, failOn) {
  const results = await new AxeBuilder({ page }).withTags(tags).analyze();
  const violations = relevant(results.violations, failOn);
  const keyboardFailure = await keyboardCheck(page);
  return { results, violations, keyboardFailure };
}

export async function accessibilitySuite(ctx) {
  const { manifest, config, session } = ctx;
  if (!manifest.surfaces.includes("web_ui")) {
    return [skip("accessibility surface", "web_ui is not declared")];
  }
  if (!manifest.web?.baseURL) {
    return [fail("accessibility target", "web.baseURL is not configured")];
  }
  if (!session) {
    return [fail("accessibility browser", "Playwright browser is not available")];
  }

  let AxeBuilder;
  try {
    ({ default: AxeBuilder } = await import("@axe-core/playwright"));
  } catch (error) {
    return [fail("axe dependency", `Install @axe-core/playwright: ${error.message}`)];
  }

  const checks = [];
  const sourceFile = await writeAccessibilitySpec(ctx);
  checks.push(ok("accessibility Playwright source", path.relative(manifest.root, sourceFile)));
  const tags = config.a11y?.tags;
  const failOn = config.a11y?.failOn || "any";
  const timeout = config.web?.timeoutMs ?? 15000;

  for (const screen of manifest.web.screens || []) {
    const page = await session.newPage();
    try {
      const response = await page.goto(screen.resolvedPath, {
        waitUntil: "domcontentloaded",
        timeout,
      });
      const status = response ? response.status() : null;
      if (screen.dynamic && status === 404) {
        checks.push(skip(`a11y ${screen.path}`, "dynamic route returned 404"));
        continue;
      }
      const { results, violations, keyboardFailure } = await scan(page, AxeBuilder, tags, failOn);
      if (violations.length) {
        checks.push(fail(`a11y ${screen.path}`, summary(violations)));
      } else if (keyboardFailure) {
        checks.push(fail(`a11y ${screen.path}`, keyboardFailure));
      } else {
        checks.push(ok(`a11y ${screen.path}`, `${results.violations.length} total violation(s), 0 failing`));
      }
    } catch (error) {
      checks.push(fail(`a11y ${screen.path}`, error.message));
    } finally {
      await page.close().catch(() => {});
    }
  }

  for (const state of config.a11y?.states || []) {
    const page = await session.newPage();
    const name = state.name || state.path || "configured-state";
    try {
      await page.goto(state.path || "/", { waitUntil: "domcontentloaded", timeout });
      await applyActions(page, state.actions || []);
      if (state.waitFor) await page.locator(state.waitFor).waitFor({ state: "visible", timeout });
      const { violations, keyboardFailure } = await scan(page, AxeBuilder, tags, failOn);
      if (violations.length) checks.push(fail(`a11y state ${name}`, summary(violations)));
      else if (keyboardFailure) checks.push(fail(`a11y state ${name}`, keyboardFailure));
      else checks.push(ok(`a11y state ${name}`, "zero failing violations and keyboard focus reachable"));
    } catch (error) { checks.push(fail(`a11y state ${name}`, error.message)); }
    finally { await page.close().catch(() => {}); }
  }

  return checks;
}
