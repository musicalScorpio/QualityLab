import assert from "node:assert/strict";
import test from "node:test";
import { apiBestPracticesSuite, isCollectionOperation, paginationParameters } from "../src/suites/api-best-practices.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { parseOperations } from "../src/discover.js";

const OPENAPI = {
  openapi: "3.1.0",
  info: { title: "Example API", version: "1.0.0" },
  paths: {
    "/v1/users": {
      get: {
        operationId: "listUsers",
        summary: "List users",
        parameters: [
          { name: "page", in: "query", schema: { type: "integer", minimum: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
        ],
        responses: {
          200: {
            description: "Users",
            content: { "application/json": { schema: { type: "array", items: { type: "object" } } } },
          },
          400: { description: "Invalid pagination" },
        },
      },
    },
  },
};

function httpResponse(status, { json = null, text = null, headers = {}, url = null } = {}) {
  return {
    status,
    json,
    text: text ?? (json == null ? "" : JSON.stringify(json)),
    headers,
    url,
  };
}

function compliantContext({ repeatPage = false } = {}) {
  const artifacts = [];
  return {
    config: structuredClone(DEFAULT_CONFIG),
    manifest: {
      surfaces: ["rest_api"],
      api: {
        baseURL: "https://api.example.test",
        openapiUrl: "/openapi.json",
        operations: parseOperations(OPENAPI),
      },
    },
    http: {
      baseURL: "https://api.example.test",
      async request(method, pathname, options = {}) {
        if (pathname === "/openapi.json") return httpResponse(200, { json: OPENAPI, headers: { "content-type": "application/json" }, url: "https://api.example.test/openapi.json" });
        if (pathname === "/docs") return httpResponse(200, { text: "<html><title>Swagger UI</title></html>", headers: { "content-type": "text/html" }, url: "https://api.example.test/docs" });
        if (pathname === "/v1/users") {
          const page = Number(options.query?.page ?? 1);
          const limit = Number(options.query?.limit ?? 20);
          if (page < 1 || limit < 1) return httpResponse(400, { json: { error: "invalid pagination" }, headers: { "content-type": "application/problem+json" } });
          const start = repeatPage ? 0 : (page - 1) * limit;
          const count = Math.max(0, Math.min(limit, 2 - start, 100));
          return httpResponse(200, {
            json: Array.from({ length: count }, (_, index) => ({ id: start + index + 1 })),
            headers: { "content-type": "application/json", "x-total-count": "2" },
          });
        }
        if (String(pathname).startsWith("/__qualitylab_missing_")) return httpResponse(404, { json: { error: "not found" }, headers: { "content-type": "application/json" } });
        return httpResponse(404);
      },
    },
    runContext: { writeJson(...args) { artifacts.push(args); } },
    artifacts,
  };
}

test("pagination helpers identify collection contracts", () => {
  const operation = parseOperations(OPENAPI)[0];
  assert.equal(isCollectionOperation(operation), true);
  assert.deepEqual(paginationParameters(operation).all.map(({ name }) => name), ["page", "limit"]);
  assert.equal(operation.responseSchema.type, "array");
  assert.equal(operation.responseMediaType, "application/json");
});

test("REST best-practices suite passes a documented bounded paginated API", async () => {
  const ctx = compliantContext();
  const checks = await apiBestPracticesSuite(ctx);
  assert.equal(checks.filter((check) => check.status === "failed").length, 0);
  assert.ok(checks.some((check) => check.name === "OpenAPI/Swagger specification" && check.status === "passed"));
  assert.ok(checks.some((check) => check.name === "Interactive API documentation" && check.status === "passed"));
  assert.ok(checks.some((check) => check.name === "Page-size enforcement GET /v1/users" && check.status === "passed"));
  assert.ok(checks.some((check) => check.name === "Pagination metadata GET /v1/users" && check.status === "passed"));
  assert.ok(checks.some((check) => check.name === "Pagination advances GET /v1/users" && check.status === "passed"));
  assert.equal(ctx.artifacts[0][0], "api-best-practices.json");
});

test("REST best-practices flags pagination that repeats the first record on the next page", async () => {
  const checks = await apiBestPracticesSuite(compliantContext({ repeatPage: true }));
  assert.ok(checks.some((check) => check.name === "Pagination advances GET /v1/users" && check.status === "failed"));
});

test("REST best-practices suite flags missing docs, pagination, contracts, and HTTP semantics", async () => {
  const config = structuredClone(DEFAULT_CONFIG);
  const operations = [{
    method: "GET",
    path: "/users",
    operationId: null,
    summary: "List users",
    parameters: [],
    responseStatuses: ["200"],
    responseSchema: { type: "array", items: { type: "object" } },
  }];
  const ctx = {
    config,
    manifest: { surfaces: ["rest_api"], api: { baseURL: "https://api.example.test", openapiUrl: null, operations } },
    http: {
      baseURL: "https://api.example.test",
      async request(method, pathname) {
        if (String(pathname).startsWith("/__qualitylab_missing_")) return httpResponse(200, { json: [] });
        return httpResponse(404);
      },
    },
    runContext: null,
  };
  const checks = await apiBestPracticesSuite(ctx);
  const failures = new Set(checks.filter((check) => check.status === "failed").map((check) => check.name));
  assert.ok(failures.has("OpenAPI/Swagger specification"));
  assert.ok(failures.has("Interactive API documentation"));
  assert.ok(failures.has("OpenAPI operation identifiers"));
  assert.ok(failures.has("Documented API error responses"));
  assert.ok(failures.has("API version declaration"));
  assert.ok(failures.has("Pagination contract GET /users"));
  assert.ok(failures.has("Unknown-route HTTP semantics"));
});
