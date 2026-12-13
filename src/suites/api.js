import { ensureOperations } from "../operations.js";
import { operationSafety } from "../safety.js";
import { fillPath, truncate } from "../util.js";
import { ok, runCheck, skip } from "./helpers.js";
import { sampleFromSchema, statusMatches } from "../schema.js";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH"]);
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function queryFor(operation) {
  const query = {};
  for (const parameter of operation.parameters || []) {
    if (parameter.in === "query" && parameter.name) {
      query[parameter.name] = sampleFromSchema(parameter.schema);
    }
  }
  return query;
}

function bodyFor(operation) {
  return WRITE_METHODS.has(operation.method) ? sampleFromSchema(operation.requestSchema) : undefined;
}

export function pathFor(operation) {
  let output = operation.path;
  for (const parameter of operation.parameters || []) {
    if (parameter.in !== "path" || !parameter.name) continue;
    const value = encodeURIComponent(String(sampleFromSchema(parameter.schema)));
    output = output.replace(`{${parameter.name}}`, value).replace(`:${parameter.name}`, value);
  }
  return fillPath(output, "1");
}

export async function apiSuite(ctx) {
  const { manifest, config, http } = ctx;
  if (!manifest.surfaces.includes("rest_api")) {
    return [skip("api surface", "rest_api is not declared")];
  }
  if (!http.baseURL && !manifest.api.openapiUrl) {
    return [skip("api target", "api.baseURL is not configured")];
  }

  const checks = [];
  let operations = manifest.api.operations || [];

  if (!operations.length && manifest.api.openapiUrl) {
    checks.push(
      await runCheck("API discovery", async () => {
        operations = await ensureOperations(ctx);
        if (!operations.length) throw new Error("API discovery document has no selected operations");
        return `${operations.length} operations`;
      }),
    );
  } else if (operations.length) {
    checks.push(ok("API operations", `${operations.length} selected operations`));
  }

  if (!operations.length) {
    checks.push(
      await runCheck("api reachable", async () => {
        const response = await http.request("GET", "/health");
        if (response.status >= 500) throw new Error(`GET /health -> HTTP ${response.status}`);
        return `HTTP ${response.status}`;
      }),
    );
    return checks;
  }

  const limit = Number(config.api?.maxOperations) || operations.length;
  for (const operation of operations.slice(0, limit)) {
    const name = `${operation.method} ${operation.path}`;
    const safety = operationSafety(config, { surface: "api", method: operation.method, path: operation.path, mutatesState: MUTATING_METHODS.has(operation.method), destructive: operation.method === "DELETE" });
    if (!safety.allowed) {
      checks.push(
        await runCheck(`${name} non-destructive discovery`, async () => {
          const response = await http.request("OPTIONS", pathFor(operation), { timeoutMs: config.api?.timeoutMs });
          if (response.status >= 500) throw new Error(`OPTIONS probe returned HTTP ${response.status}`);
          return `Route discovered; ${operation.method} was not executed because ${safety.reason}; OPTIONS HTTP ${response.status}`;
        }),
      );
      continue;
    }
    checks.push(
      await runCheck(name, async () => {
        const response = await http.request(operation.method, pathFor(operation), {
          query: queryFor(operation),
          body: bodyFor(operation),
          timeoutMs: config.api?.timeoutMs,
        });
        const dynamicNotFound = /\{[^}]+\}/.test(operation.path) && response.status === 404;
        const protectedRoute = [401, 403].includes(response.status);
        if (!statusMatches(response.status, operation.responseStatuses) && !dynamicNotFound && !protectedRoute) {
          throw new Error(`Unexpected HTTP ${response.status}; declared: ${(operation.responseStatuses || []).join(", ") || "2xx/3xx"}; ${truncate(response.text)}`);
        }
        return protectedRoute ? `HTTP ${response.status}; authorization boundary enforced` : dynamicNotFound ? "HTTP 404 for sampled resource; endpoint reachable" : `HTTP ${response.status}`;
      }),
    );
  }

  checks.push(
    await runCheck("unknown route", async () => {
      const response = await http.request("GET", `/__qualitylab_missing_${Date.now()}`);
      if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
      return `HTTP ${response.status}`;
    }),
  );

  return checks;
}
