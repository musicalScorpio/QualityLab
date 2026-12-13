import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { documentationLocation, inspectOpenApi, inspectRequirementEvidence, looksLikeApiDocumentationUrl, normalizeHttpUrl } from "../src/interview.js";

test("interview evidence understands requirements and suggested application surfaces", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-interview-"));
  try {
    const directory = path.join(root, "docs", "qualitylab-requirements");
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "requirements.md"), [
      "- Web application: https://example.test/?utm_source=chatgpt.com",
      "- REST API documentation: https://api.example.test/api/documentation",
      "- OpenAPI JSON: https://api.example.test/docs?api-docs.json&utm_source=chatgpt.com",
      "",
      "| ID | Functional requirement |",
      "| --- | --- |",
      "| REQ-1 | A user can sign in. |",
      "",
      "- Given a valid user, when login is submitted, then the account page opens.",
    ].join("\n"));
    const evidence = await inspectRequirementEvidence(root);
    assert.equal(evidence.userStories, 1);
    assert.equal(evidence.acceptanceCriteria, 1);
    assert.deepEqual(evidence.suggestions.web, ["https://example.test/?utm_source=chatgpt.com"]);
    assert.deepEqual(evidence.suggestions.swagger, ["https://api.example.test/api/documentation"]);
    assert.deepEqual(evidence.suggestions.openapi, ["https://api.example.test/docs?api-docs.json&utm_source=chatgpt.com"]);
    assert.deepEqual(evidence.suggestions.apiBase, ["https://api.example.test"]);
    assert.equal(evidence.authentication.detected, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("OpenAPI interview inspection validates the document and counts operations", async () => {
  const document = {
    openapi: "3.1.0", info: { title: "Demo", version: "1" },
    paths: {
      "/health": { get: { responses: { 200: { description: "ok" } } } },
      "/auth/login": { post: {
        requestBody: { content: { "application/json": { schema: { type: "object", properties: { email: { type: "string" }, password: { type: "string" } } } } } },
        responses: { 200: { description: "ok", content: { "application/json": { schema: { type: "object", properties: { access_token: { type: "string" } } } } } } },
      } },
    },
  };
  const result = await inspectOpenApi("https://api.example.test/openapi.json?utm_source=x", {
    fetchImpl: async () => new Response(JSON.stringify(document), { status: 200, headers: { "content-type": "application/json" } }),
  });
  assert.equal(result.title, "Demo");
  assert.equal(result.operations, 2);
  assert.equal(result.authentication.detected, true);
  assert.deepEqual(result.authentication.loginCandidates[0], { method: "POST", path: "/auth/login", userField: "email", passwordField: "password", tokenPath: "access_token" });
  assert.equal(result.url, "https://api.example.test/openapi.json");
  assert.equal(normalizeHttpUrl("https://api.example.test/docs?api-docs.json&utm_source=x", "OpenAPI URL"), "https://api.example.test/docs?api-docs.json");
  assert.equal(documentationLocation("https://api.example.test/api/documentation?utm_source=x", "https://api.example.test"), "/api/documentation");
  assert.equal(looksLikeApiDocumentationUrl("https://api.example.test/api/documentation"), true);
  assert.equal(looksLikeApiDocumentationUrl("https://api.example.test/api/v1"), false);
  assert.throws(() => normalizeHttpUrl("file:///tmp/openapi.json", "OpenAPI URL"), /http or https/);
});
