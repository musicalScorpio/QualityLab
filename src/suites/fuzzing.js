import { ensureOperations } from "../operations.js";
import { operationSafety } from "../safety.js";
import { fillPath, truncate } from "../util.js";
import { fail, runCheck, skip } from "./helpers.js";
import { hasConfiguredAdapter, runConfiguredAdapter } from "./adapter.js";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH"]);

export async function fuzzingSuite(ctx) {
  const { manifest, config, http } = ctx;
  if (!manifest.surfaces.includes("rest_api")) {
    return hasConfiguredAdapter(config, "fuzzing")
      ? runConfiguredAdapter(ctx, "fuzzing", "configured property/fuzz engine passed")
      : [fail("fuzzing adapter", "No REST API or configured non-HTTP fuzzing adapter")];
  }
  let operations;
  try {
    const discovered = await ensureOperations(ctx);
    const limit = Number(config.fuzz?.maxOperations) || discovered.length;
    operations = discovered.slice(0, limit);
  } catch (error) {
    return [fail("fuzzing discovery", error.message)];
  }
  if (!operations.length) {
    return [skip("fuzzing operations", "no OpenAPI operations discovered")];
  }

  let fc;
  try {
    fc = await import("fast-check");
  } catch (error) {
    return [fail("fast-check dependency", `Install fast-check: ${error.message}`)];
  }

  const checks = [];
  const runs = config.fuzz?.runs ?? 25;
  const maxLength = config.fuzz?.maxInputLength ?? 256;
  const seed = config.fuzz?.seed ?? ctx.runContext?.seed;

  for (const operation of operations) {
    const name = `fuzz ${operation.method} ${operation.path}`;
    const safety = operationSafety(config, { surface: "api", method: operation.method, path: operation.path });
    if (!safety.allowed) {
      checks.push(skip(name, `Blocked: ${safety.reason}`));
      continue;
    }
    checks.push(
      await runCheck(name, async () => {
        await fc.assert(
          fc.asyncProperty(fc.string({ maxLength }), async (payload) => {
            const response = await http.request(operation.method, fillPath(operation.path, "1"), {
              query: { q: payload, fuzz: payload },
              body: WRITE_METHODS.has(operation.method)
                ? { q: payload, value: payload, name: payload, title: payload, description: payload }
                : undefined,
              timeoutMs: config.api?.timeoutMs,
            });
            if (response.status >= 500) {
              throw new Error(`HTTP ${response.status}: ${truncate(response.text)}`);
            }
            return true;
          }),
          { numRuns: runs, ...(seed ? { seed } : {}) },
        );
        return `${runs} runs${seed ? `, seed ${seed}` : ""}`;
      }),
    );
  }

  return checks;
}
