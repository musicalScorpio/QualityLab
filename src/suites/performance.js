import { fail, ok, skip } from "./helpers.js";
import { hasConfiguredAdapter, runConfiguredAdapter } from "./adapter.js";

export async function performanceSuite(ctx) {
  if (!ctx.manifest.surfaces.includes("web_ui")) {
    return hasConfiguredAdapter(ctx.config, "performance")
      ? runConfiguredAdapter(ctx, "performance", "configured load/performance engine passed")
      : [fail("performance adapter", "No web UI or configured API/service performance adapter")];
  }
  if (!ctx.session) return [fail("performance browser", "Playwright browser is unavailable")];
  const maxNavigationMs = ctx.config.performance?.maxNavigationMs ?? 3000;
  const maxTransferBytes = ctx.config.performance?.maxTransferBytes ?? 5_000_000;
  const checks = [];
  for (const screen of ctx.manifest.web?.screens || []) {
    const page = await ctx.session.newPage();
    let bytes = 0;
    page.on("response", async (response) => {
      const length = Number((await response.allHeaders().catch(() => ({})))["content-length"] || 0);
      bytes += Number.isFinite(length) ? length : 0;
    });
    const started = Date.now();
    try {
      const response = await page.goto(screen.resolvedPath, { waitUntil: "domcontentloaded", timeout: ctx.config.web?.timeoutMs ?? 15000 });
      const duration = Date.now() - started;
      if (response && response.status() >= 400) checks.push(fail(`performance ${screen.path}`, `HTTP ${response.status()}`));
      else if (duration > maxNavigationMs) checks.push(fail(`performance ${screen.path}`, `${duration}ms exceeds ${maxNavigationMs}ms`));
      else if (bytes > maxTransferBytes) checks.push(fail(`performance ${screen.path}`, `${bytes} bytes exceeds ${maxTransferBytes}`));
      else checks.push(ok(`performance ${screen.path}`, `${duration}ms, ${bytes} declared transfer bytes`));
    } catch (error) { checks.push(fail(`performance ${screen.path}`, error.message)); }
    finally { await page.close().catch(() => {}); }
  }
  return checks;
}
