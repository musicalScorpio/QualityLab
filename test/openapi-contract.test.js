import assert from "node:assert/strict";
import test from "node:test";
import { createApiResponseValidator, lintOpenApi } from "../src/tools/openapi-contract.js";

const specification = {
  openapi: "3.1.0",
  info: { title: "Documents", version: "1.0" },
  servers: [{ url: "http://localhost" }],
  security: [],
  paths: {
    "/documents": { get: { summary: "List documents", operationId: "listDocuments", responses: {
      200: { description: "Document list", content: { "application/json": { schema: {
        type: "array", items: { $ref: "#/components/schemas/Document" },
      } } } },
      415: { description: "Unsupported media type", content: { "application/problem+json": { schema: {
        type: "object", required: ["status"], properties: { status: { const: 415 } },
      } } } },
    } } },
  },
  components: { schemas: { Document: { type: "object", required: ["id"], properties: { id: { type: "integer" } } } } },
};

test("contract validator selects the schema by status and media type and resolves local references", () => {
  const validate = createApiResponseValidator(specification);
  const operation = { method: "GET", path: "/documents" };
  const observed = { status: 200, headers: { "content-type": "application/json; charset=utf-8" }, text: '[{"id":1}]' };
  assert.deepEqual(validate(operation, observed), {});
  assert.match(validate(operation, { ...observed, text: '[{"id":"1"}]' }).mismatch, /\/0\/id must be integer/);
  assert.match(validate(operation, { ...observed, headers: { "content-type": "text/html" } }).mismatch, /outside the documented types/);
  assert.deepEqual(validate(operation, { status: 415, headers: { "content-type": "application/problem+json" }, text: '{"status":415}' }), {});
});

test("Redocly reports structural and unresolved reference problems using only the supplied document", async () => {
  const malformed = structuredClone(specification);
  delete malformed.info.title;
  malformed.paths["/documents"].get.responses[200].content["application/json"].schema.items.$ref = "https://unreachable.invalid/schema.json";
  const findings = await lintOpenApi(malformed);
  assert.ok(findings.some((entry) => entry.rule === "struct" && entry.severity === "error"));
  assert.ok(findings.some((entry) => entry.rule === "no-unresolved-refs" && entry.severity === "error"));
});
