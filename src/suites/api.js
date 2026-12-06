import { parseOperations } from "../discover.js";
import { fillPath, truncate } from "../util.js";
import { ok, runCheck, skip } from "./helpers.js";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH"]);

function queryFor(operation) {
  const query = {};
  for (const parameter of operation.parameters || []) {
    if (parameter.in === "query" && parameter.name) {
      query[parameter.name] = "qualitylab";
    }
  }
  return query;
}

function bodyFor(operation) {
  return WRITE_METHODS.has(operation.method) ? {} : undefined;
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
      await runCheck("openapi discovery", async () => {
        const response = await http.request("GET", manifest.api.openapiUrl);
        if (response.status >= 400) {
          throw new Error(`GET ${manifest.api.openapiUrl} -> HTTP ${response.status}`);
        }
        operations = parseOperations(response.json);
        if (!operations.length) throw new Error("OpenAPI document has no operations");
        return `${operations.length} operations`;
      }),
    );
  } else if (operations.length) {
    checks.push(ok("openapi operations", `${operations.length} operations`));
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

  for (const operation of operations) {
    const name = `${operation.method} ${operation.path}`;
    checks.push(
      await runCheck(name, async () => {
        const response = await http.request(operation.method, fillPath(operation.path, "1"), {
          query: queryFor(operation),
          body: bodyFor(operation),
          timeoutMs: config.api?.timeoutMs,
        });
        if (response.status >= 500) {
          throw new Error(`HTTP ${response.status}: ${truncate(response.text)}`);
        }
        return `HTTP ${response.status}`;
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
