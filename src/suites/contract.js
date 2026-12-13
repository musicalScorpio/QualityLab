import { ensureOperations, operationDocument } from "../operations.js";
import { fillPath, truncate } from "../util.js";
import { fail, ok, skip } from "./helpers.js";
import { sampleFromSchema, statusMatches } from "../schema.js";
import { operationSafety } from "../safety.js";
import { pathFor, queryFor } from "./api.js";
import { createApiResponseValidator, lintOpenApi } from "../tools/openapi-contract.js";

const METHODS_WITH_BODY = new Set(["POST", "PUT", "PATCH"]);
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export async function contractSuite(ctx) {
  if (!ctx.manifest.surfaces.includes("rest_api")) return [skip("contract surface", "rest_api is not declared")];
  let operations;
  try { operations = await ensureOperations(ctx); } catch (error) { return [fail("contract discovery", error.message)]; }
  if (!operations.length) return [fail("contract inventory", "No OpenAPI operations were discovered")];
  const checks = [];
  let source;
  try { source = await operationDocument(ctx.manifest, ctx.anonymousHttp ? await ctx.anonymousHttp() : ctx.http); }
  catch (error) { checks.push(skip("OpenAPI document", error.message)); }
  let validate;
  if (source) {
    validate = createApiResponseValidator(source.document);
    if (ctx.identity === ctx.defaultIdentity) {
      try {
        const diagnostics = await lintOpenApi(source.document);
        const errors = diagnostics.filter((item) => item.severity === "error").length;
        ctx.runContext?.writeJson("openapi-lint.json", { tool: "Redocly", source: source.location, diagnostics }, "openapi-lint");
        const detail = `${errors} error(s), ${diagnostics.length - errors} warning(s). See openapi-lint.json.`;
        checks.push(errors
          ? fail("OpenAPI definition lint (Redocly)", detail, { classification: "governance-observation" })
          : ok("OpenAPI definition lint (Redocly)", detail));
      } catch (error) {
        checks.push(fail("OpenAPI definition lint (Redocly)", error.message, { classification: "test-design-or-setup" }));
      }
    }
  }
  for (const operation of operations) {
    const name = `contract ${operation.method} ${operation.path}`;
    try {
      const safety = operationSafety(ctx.config, { surface: "api", method: operation.method, path: operation.path, mutatesState: MUTATING_METHODS.has(operation.method), destructive: operation.method === "DELETE" });
      if (!safety.allowed) {
        const response = await ctx.http.request("OPTIONS", fillPath(operation.path, "1"), { timeoutMs: ctx.config.api?.timeoutMs });
        if (response.status >= 500) checks.push(fail(`contract ${operation.method} ${operation.path}`, `OPTIONS HTTP ${response.status}`));
        else checks.push(ok(`contract ${operation.method} ${operation.path}`, `Route discovered; ${safety.reason}; OPTIONS HTTP ${response.status}`));
        continue;
      }
      const response = await ctx.http.request(operation.method, pathFor(operation), {
        query: queryFor({ ...operation, parameters: operation.parameters?.filter((item) => item.required) }),
        body: METHODS_WITH_BODY.has(operation.method) ? sampleFromSchema(operation.requestSchema) : undefined,
        timeoutMs: ctx.config.api?.timeoutMs,
      });
      const declared = operation.responseStatuses || [];
      const statusDeclared = statusMatches(response.status, declared);
      if (!statusDeclared) {
        checks.push(fail(name, `HTTP ${response.status} is not declared by OpenAPI (${declared.join(", ")})`));
      } else if (response.status >= 500) {
        checks.push(fail(name, `HTTP ${response.status}: ${truncate(response.text)}`));
      } else {
        checks.push(ok(name, `HTTP ${response.status} is contract-declared`));
        if (!validate) continue;
        const responseName = `${name} response body and media type`;
        try {
          const { mismatch, skipped } = validate(operation, response);
          if (mismatch) checks.push(fail(responseName, mismatch));
          else if (skipped) checks.at(-1).detail += `. ${skipped}.`;
          else checks.push(ok(responseName, "Observed response matches the published definition"));
        } catch (error) {
          checks.push(skip(responseName, `Contract could not be validated: ${error.message}`));
        }
      }
    } catch (error) {
      checks.push(fail(`contract ${operation.method} ${operation.path}`, error.message));
    }
  }
  return checks;
}
