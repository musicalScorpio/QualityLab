import { fail, ok } from "./helpers.js";

export async function concurrencySuite(ctx) {
  if (!ctx.manifest.surfaces.includes("web_ui")) return [fail("concurrency surface", "No safe web surface is available")];
  const parallel = Math.max(2, Math.min(Number(ctx.config.concurrency?.parallelRequests) || 5, 25));
  const checks = [];
  for (const screen of ctx.manifest.web?.screens || []) {
    try {
      const responses = await Promise.all(Array.from({ length: parallel }, () => ctx.http.request("GET", screen.resolvedPath || screen.path)));
      const statuses = responses.map((response) => response.status);
      if (statuses.some((status) => status >= 400)) checks.push(fail(`concurrency ${screen.path}`, `Statuses: ${statuses.join(",")}`));
      else if (new Set(statuses).size > 1) checks.push(fail(`concurrency ${screen.path}`, `Nondeterministic statuses: ${statuses.join(",")}`));
      else checks.push(ok(`concurrency ${screen.path}`, `${parallel} parallel requests returned HTTP ${statuses[0]}`));
    } catch (error) { checks.push(fail(`concurrency ${screen.path}`, error.message)); }
  }
  return checks;
}
