import { ensureOperations } from "../operations.js";
import { fillPath } from "../util.js";
import { fail, ok, skip } from "./helpers.js";
import { hasConfiguredAdapter, runConfiguredAdapter } from "./adapter.js";

export async function reliabilitySuite(ctx) {
  if (!ctx.manifest.surfaces.includes("rest_api")) {
    if (ctx.manifest.surfaces.includes("web_ui")) {
      const repetitions = ctx.config.reliability?.repetitions ?? 5;
      const checks = [];
      for (const screen of ctx.manifest.web?.screens || []) {
        const statuses = [];
        const sizes = [];
        try {
          for (let index = 0; index < repetitions; index += 1) {
            const response = await ctx.http.request("GET", screen.resolvedPath || screen.path);
            statuses.push(response.status);
            sizes.push(response.text.length);
          }
          if (statuses.some((status) => status >= 400)) checks.push(fail(`reliability ${screen.path}`, `Statuses: ${statuses.join(",")}`));
          else if (new Set(statuses).size > 1) checks.push(fail(`reliability ${screen.path}`, `Nondeterministic statuses: ${statuses.join(",")}`));
          else if (Math.max(...sizes) - Math.min(...sizes) > Math.max(...sizes) * 0.1) checks.push(fail(`reliability ${screen.path}`, `Response sizes varied: ${sizes.join(",")}`));
          else checks.push(ok(`reliability ${screen.path}`, `${repetitions} stable responses: HTTP ${statuses[0]}`));
        } catch (error) { checks.push(fail(`reliability ${screen.path}`, error.message)); }
      }
      return checks.length ? checks : [fail("reliability inventory", "No web screens were discovered")];
    }
    return hasConfiguredAdapter(ctx.config, "reliability")
      ? runConfiguredAdapter(ctx, "reliability", "configured worker/service reliability engine passed")
      : [fail("reliability adapter", "No REST API or configured worker/service reliability adapter")];
  }
  const discovered = (await ensureOperations(ctx)).filter((operation) => operation.method === "GET");
  const limit = Number(ctx.config.reliability?.maxOperations) || discovered.length;
  const operations = discovered.slice(0, limit);
  if (!operations.length) return [fail("reliability inventory", "No safe GET operations were discovered")];
  const repetitions = ctx.config.reliability?.repetitions ?? 5;
  const checks = [];
  for (const operation of operations) {
    const statuses = [];
    try {
      for (let index = 0; index < repetitions; index += 1) {
        const response = await ctx.http.request("GET", fillPath(operation.path, "1"));
        statuses.push(response.status);
      }
      if (statuses.some((status) => status >= 500)) checks.push(fail(`reliability GET ${operation.path}`, `Statuses: ${statuses.join(",")}`));
      else if (new Set(statuses).size > 1) checks.push(fail(`reliability GET ${operation.path}`, `Nondeterministic statuses: ${statuses.join(",")}`));
      else checks.push(ok(`reliability GET ${operation.path}`, `${repetitions} stable responses: HTTP ${statuses[0]}`));
    } catch (error) { checks.push(fail(`reliability GET ${operation.path}`, error.message)); }
  }
  return checks;
}
