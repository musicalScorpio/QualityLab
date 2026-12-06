import { fail, ok, skip } from "./helpers.js";

function ignored(message, patterns) {
  return (patterns || []).some((pattern) => message.includes(pattern));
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
      if (message.type() === "error" && !ignored(message.text(), config.web?.ignoreConsole)) {
        errors.push(`console: ${message.text()}`);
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
      }
    } catch (error) {
      checks.push(fail(`screen ${screen.path}`, error.message));
    } finally {
      await page.close().catch(() => {});
    }
  }

  return checks;
}
