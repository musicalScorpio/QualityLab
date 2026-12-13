import assert from "node:assert/strict";
import test from "node:test";
import { queryFor } from "../src/suites/api.js";
import { ensureOperations } from "../src/operations.js";

test("API query samples preserve discovery-document defaults", () => {
  const query = queryFor({ parameters: [
    { in: "query", name: "namespace", schema: { type: "string", default: "workspace/v1" } },
    { in: "query", name: "page", schema: { type: "integer", minimum: 1 } },
  ] });
  assert.deepEqual(query, { namespace: "workspace/v1", page: 1 });
});

test("API discovery falls back to conventional Swagger and OpenAPI endpoints", async () => {
  const calls = [];
  const manifest = { api: { openapiUrl: "/openapi.json", operations: [] } };
  const operations = await ensureOperations({
    manifest,
    config: { api: { discovery: "auto", bestPractices: { openapiPaths: [] } } },
    http: {
      async request(method, pathname) {
        calls.push(pathname);
        if (pathname === "/v3/api-docs") {
          return {
            status: 200,
            url: "https://api.example.test/v3/api-docs",
            json: { openapi: "3.1.0", paths: { "/users": { get: { operationId: "listUsers", responses: { 200: { description: "ok" } } } } } },
          };
        }
        return { status: 404, url: `https://api.example.test${pathname}`, json: null };
      },
    },
  });
  assert.equal(operations.length, 1);
  assert.ok(calls.includes("/swagger.json"));
  assert.ok(calls.includes("/v3/api-docs"));
  assert.equal(manifest.api.openapiUrl, "https://api.example.test/v3/api-docs");
});
