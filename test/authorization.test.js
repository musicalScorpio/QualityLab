import assert from "node:assert/strict";
import test from "node:test";
import { authorizationSuite } from "../src/suites/authorization.js";

test("authorization matrix validates expected denial without exposing credentials", async () => {
  process.env.QL_TEST_TOKEN = "test-secret-token";
  try {
    let received;
    const checks = await authorizationSuite({
      config: {
        safety: { allowDataMutation: false },
        authorization: {
          identities: [{ name: "member", tokenEnv: "QL_TEST_TOKEN" }],
          cases: [{ name: "cross-tenant denied", identity: "member", method: "GET", path: "/tenants/other", expectedStatuses: [403, 404], bodyNotContains: ["other-secret"] }],
        },
      },
      http: { async request(method, path, options) { received = { method, path, options }; return { status: 403, text: "forbidden", json: { detail: "forbidden" } }; } },
    });
    assert.equal(checks[0].status, "passed");
    assert.equal(received.options.headers.authorization, "Bearer test-secret-token");
    assert.doesNotMatch(JSON.stringify(checks), /test-secret-token/);
  } finally { delete process.env.QL_TEST_TOKEN; }
});

test("authorization matrix is derived from protected OpenAPI reads", async () => {
  process.env.QL_MEMBER_TOKEN = "member-token";
  try {
    const requests = [];
    const checks = await authorizationSuite({
      config: {
        api: {},
        safety: { allowDataMutation: false },
        authorization: { identities: [{ name: "member", tokenEnv: "QL_MEMBER_TOKEN" }] },
      },
      manifest: { api: { operations: [{ method: "GET", path: "/accounts/{id}", security: [{ bearerAuth: [] }] }] } },
      http: { async request(method, path, options) {
        requests.push({ method, path, options });
        return options.headers.authorization
          ? { status: 200, text: "ok", json: {} }
          : { status: 401, text: "unauthorized", json: {} };
      } },
    });
    assert.equal(checks.length, 2);
    assert.ok(checks.every((check) => check.status === "passed"));
    assert.equal(requests[0].path, "/accounts/1");
    assert.deepEqual(requests[0].options.headers, {});
    assert.equal(requests[1].options.headers.authorization, "Bearer member-token");
  } finally { delete process.env.QL_MEMBER_TOKEN; }
});
