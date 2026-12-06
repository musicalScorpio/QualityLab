import { ensureOperations } from "../operations.js";
import { fillPath, truncate } from "../util.js";
import { fail, runCheck, skip } from "./helpers.js";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH"]);

export async function fuzzingSuite(ctx) {
  const { manifest, config, http } = ctx;
  if (!manifest.surfaces.includes("rest_api")) {
    return [skip("fuzzing surface", "rest_api is not declared")];
  }
  let operations;
  try {
    operations = (await ensureOperations(ctx)).slice(0, config.fuzz?.maxOperations ?? 10);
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

  for (const operation of operations) {
    const name = `fuzz ${operation.method} ${operation.path}`;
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
          { numRuns: runs },
        );
        return `${runs} runs`;
      }),
    );
  }

  return checks;
}
