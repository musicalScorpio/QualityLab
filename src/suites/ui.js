import { fail, ignoredConsoleError, ok, skip } from "./helpers.js";

async function checkStyles(page, { selector, css }, route) {
  const name = `computed styles ${route} ${selector}`;
  const declaration = Object.entries(css || {});
  const metadata = { route };
  if (!selector || !declaration.length || declaration.some(([, value]) => typeof value !== "string")) {
    return fail(name, "Style expectations need a selector and CSS property/value strings", { ...metadata, classification: "test-design-or-setup" });
  }
  try {
    const result = await page.locator(selector).evaluateAll((nodes, entries) => {
      const properties = entries.map(([property]) => property);
      return {
        count: nodes.length,
        values: Object.fromEntries(properties.map((property) =>
          [property, [...new Set(nodes.map((node) => getComputedStyle(node).getPropertyValue(property).trim()))]])),
      };
    }, declaration);
    if (!result.count) return fail(name, "The required component was absent", metadata);
    const differences = declaration.filter(([property, expected]) =>
      result.values[property].some((actual) => actual !== expected.trim()));
    if (!differences.length) return ok(name, `${declaration.length} CSS properties matched on ${result.count} element(s)`, metadata);
    return fail(name, differences.map(([property, expected]) =>
      `${property} expected ${expected}, observed ${result.values[property].slice(0, 5).join(", ")}`).join(". "), metadata);
  } catch (error) {
    return fail(name, error.message, { ...metadata, classification: "test-design-or-setup" });
  }
}

export async function uiSuite(ctx) {
  const { manifest, config, session } = ctx;
  if (!manifest.surfaces.includes("web_ui")) {
    return [skip("ui surface", "web_ui is not declared")];
  }
  if (!manifest.web?.baseURL) {
    return [fail("ui target", "web.baseURL is not configured")];
  }
  if (!session) {
    return [fail("ui browser", "Playwright browser is not available")];
  }

  const checks = [];
  const timeout = config.web?.timeoutMs ?? 15000;

  for (const screen of manifest.web.screens || []) {
    const page = await session.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      const location = message.location();
      if (message.type() === "error" && !ignoredConsoleError(message.text(), location?.url, config.web?.ignoreConsole, ctx.network)) {
        const source = location?.url ? ` @ ${location.url}${location.lineNumber != null ? `:${location.lineNumber + 1}` : ""}` : "";
        errors.push(`console: ${message.text()}${source}`);
      }
    });

    try {
      const response = await page.goto(screen.resolvedPath, {
        waitUntil: "domcontentloaded",
        timeout,
      });
      await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
      const status = response ? response.status() : null;
      const title = await page.title();
      const body = await page.locator("body").innerText({ timeout: 3000 }).catch(() => "");

      if (status !== null && status >= 500) {
        checks.push(fail(`screen ${screen.path}`, `HTTP ${status}`));
      } else if (status !== null && status >= 400 && !screen.dynamic) {
        checks.push(fail(`screen ${screen.path}`, `HTTP ${status}`));
      } else if (errors.length) {
        checks.push(fail(`screen ${screen.path}`, errors.join("; ")));
      } else if (!body.trim()) {
        checks.push(fail(`screen ${screen.path}`, "page body is empty"));
      } else {
        const note = screen.dynamic && status === 404 ? "dynamic route returned 404" : `HTTP ${status}`;
        checks.push(ok(`screen ${screen.path}`, `${note}, title="${title}", ${body.length} chars`));
        const fontsWithErrors = await page.evaluate(() =>
          [...new Set([...document.fonts].filter((font) => font.status === "error").map((font) => font.family))]);
        if (fontsWithErrors.length) checks.push(fail(`font loading ${screen.path}`, `Failed to load ${fontsWithErrors.join(", ")}`, { route: screen.path }));
        for (const rule of config.web?.styleExpectations || []) {
          if (rule.path === screen.path || rule.path === screen.resolvedPath) checks.push(await checkStyles(page, rule, screen.path));
        }
      }
    } catch (error) {
      checks.push(fail(`screen ${screen.path}`, error.message));
    } finally {
      await page.close().catch(() => {});
    }
  }

  return checks;
}
