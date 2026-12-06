import { fail, ok, skip } from "./helpers.js";

const DEFAULT_BLOCKED = ["/logout", "/signout", "/sign-out", "/delete", "/reset"];

function isBlocked(pathname, blocked) {
  return blocked.some((entry) => pathname === entry || pathname.startsWith(`${entry}/`));
}

export async function e2eSuite(ctx) {
  const { manifest, config, session } = ctx;
  if (!manifest.surfaces.includes("web_ui")) {
    return [skip("e2e surface", "web_ui is not declared")];
  }
  if (!manifest.web?.baseURL) {
    return [fail("e2e target", "web.baseURL is not configured")];
  }
  if (!session) {
    return [fail("e2e browser", "Playwright browser is not available")];
  }

  const base = new URL(manifest.web.baseURL);
  const blocked = config.e2e?.blockedPaths || DEFAULT_BLOCKED;
  const maxPages = config.web?.maxPages ?? 25;
  const timeout = config.web?.timeoutMs ?? 15000;

  const queue = ["/"];
  const visited = new Set();
  const checks = [];
  const page = await session.newPage();

  try {
    while (queue.length && visited.size < maxPages) {
      const pathname = queue.shift();
      if (visited.has(pathname) || isBlocked(pathname, blocked)) continue;
      visited.add(pathname);

      const errors = [];
      const onPageError = (error) => errors.push(`pageerror: ${error.message}`);
      const onConsole = (message) => {
        if (message.type() === "error") errors.push(`console: ${message.text()}`);
      };
      page.on("pageerror", onPageError);
      page.on("console", onConsole);

      try {
        const response = await page.goto(pathname, { waitUntil: "domcontentloaded", timeout });
        await page.waitForLoadState("networkidle", { timeout: 2000 }).catch(() => {});
        const status = response ? response.status() : null;

        if (status !== null && status >= 400) {
          checks.push(fail(`crawl ${pathname}`, `HTTP ${status}`));
          continue;
        }
        if (errors.length) {
          checks.push(fail(`crawl ${pathname}`, errors.join("; ")));
          continue;
        }
        checks.push(ok(`crawl ${pathname}`, `HTTP ${status}`));

        const links = await page
          .locator("a[href]")
          .evaluateAll((nodes) => nodes.map((node) => node.href))
          .catch(() => []);
        for (const link of links) {
          let url;
          try {
            url = new URL(link);
          } catch {
            continue;
          }
          if (url.origin !== base.origin) continue;
          if (isBlocked(url.pathname, blocked)) continue;
          const next = `${url.pathname}${url.search}`;
          if (!visited.has(next) && !queue.includes(next)) queue.push(next);
        }
      } catch (error) {
        checks.push(fail(`crawl ${pathname}`, error.message));
      } finally {
        page.off("pageerror", onPageError);
        page.off("console", onConsole);
      }
    }
  } finally {
    await page.close().catch(() => {});
  }

  checks.push(ok("crawled pages", `${visited.size} page(s)`));
  return checks;
}
