import { fail, ok, skip } from "./helpers.js";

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
      const results = await new AxeBuilder({ page }).withTags(tags).analyze();
      const violations = relevant(results.violations, failOn);
      if (violations.length) {
        checks.push(fail(`a11y ${screen.path}`, summary(violations)));
      } else {
        checks.push(ok(`a11y ${screen.path}`, `${results.violations.length} total violation(s), 0 failing`));
      }
    } catch (error) {
      checks.push(fail(`a11y ${screen.path}`, error.message));
    } finally {
      await page.close().catch(() => {});
    }
  }

  return checks;
}
