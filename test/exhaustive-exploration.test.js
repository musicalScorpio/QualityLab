import assert from "node:assert/strict";
import test from "node:test";
import { actionSafety, controlLocatorDescriptor, limited, routeStateKey } from "../src/suites/e2e.js";
import { API_BOUNDARIES, apiBoundarySuite, pathForParameter } from "../src/suites/api-boundary.js";

test("zero exploration limits preserve every discovered item", () => {
  const items = [1, 2, 3, 4];
  assert.deepEqual(limited(items, 0), items);
  assert.deepEqual(limited(items, undefined), items);
  assert.deepEqual(limited(items, 2), [1, 2]);
});

test("SPA hash routes remain distinct discovery states", () => {
  assert.equal(routeStateKey("#/contact", "https://example.test/"), "/#/contact");
  assert.equal(routeStateKey("https://example.test/products?page=2#/filters", "https://example.test/"), "/products?page=2#/filters");
});

test("UI interaction safety blocks destructive and mutating actions by default", () => {
  assert.equal(actionSafety({ text: "Delete account" }, {}).allowed, false);
  assert.equal(actionSafety({ text: "Publish report" }, {}).allowed, false);
  assert.equal(actionSafety({ text: "Add to cart", sourcePath: "/products" }, {}).allowed, false);
  assert.equal(actionSafety({ text: "Learn more" }, {}).allowed, true);
  assert.equal(actionSafety({ text: "Sign out", href: "https://example.test/logout" }, {}).allowed, false);
});

test("UI interaction safety honours explicit mutation authorization", () => {
  const config = { safety: { allowDataMutation: true, allowDestructive: true } };
  assert.equal(actionSafety({ text: "Publish report" }, config).allowed, true);
  assert.equal(actionSafety({ text: "Delete account" }, config, []).allowed, true);
});

test("UI interaction safety applies scoped browser rules to the source or form path", () => {
  const config = { safety: { mutationRules: [{
    id: "disposable-cart",
    surface: "browser",
    pathPattern: "^/(products|cart)",
    actionPattern: "add|quantity",
    effect: "allow",
    classification: "reversible",
    cleanup: "browser-context",
  }] } };
  assert.equal(actionSafety({ text: "Add to cart", sourcePath: "/products" }, config).allowed, true);
  assert.equal(actionSafety({ text: "Add to cart", sourcePath: "/admin" }, config).allowed, false);
});

test("dynamic UI replay prefers stable control fingerprints over global nth positions", () => {
  assert.deepEqual(controlLocatorDescriptor({ id: "approve", text: "Approve" }), { kind: "css", selector: "[id=\"approve\"]" });
  assert.deepEqual(controlLocatorDescriptor({ ariaLabel: "Open menu", index: 42 }), { kind: "role", name: "Open menu" });
  assert.deepEqual(controlLocatorDescriptor({ tag: "input", name: "priority", index: 12 }), { kind: "css", selector: "input[name=\"priority\"]" });
  assert.deepEqual(controlLocatorDescriptor({ index: 99 }), { kind: "fallback" });
});

test("API path boundaries replace one named parameter and sample the others", () => {
  const operation = {
    path: "/users/{userId}/orders/{orderId}",
    parameters: [
      { name: "userId", in: "path", schema: { type: "integer", minimum: 1 } },
      { name: "orderId", in: "path", schema: { type: "string", example: "abc" } },
    ],
  };
  assert.equal(pathForParameter(operation, "userId", -1), "/users/-1/orders/abc");
  assert.equal(pathForParameter(operation, "orderId", "a/b"), "/users/1/orders/a%2Fb");
});

test("API boundary matrix includes Unicode, punctuation, null handling, and size classes", () => {
  const names = new Set(API_BOUNDARIES.map(({ name }) => name));
  for (const expected of ["empty", "unicode", "long", "negative", "large", "punctuation", "angle brackets", "null-byte"]) {
    assert.ok(names.has(expected), `missing ${expected}`);
  }
});

test("API boundary suite exercises every discovered query parameter", async () => {
  const requests = [];
  let artifact = null;
  const operation = {
    method: "GET",
    path: "/search",
    parameters: [
      { name: "term", in: "query", required: true, schema: { type: "string" } },
      { name: "page", in: "query", required: false, schema: { type: "integer" } },
    ],
  };
  const checks = await apiBoundarySuite({
    manifest: { surfaces: ["rest_api"], api: { operations: [operation] } },
    config: { api: { maxOperations: 0, timeoutMs: 100 }, safety: { allowDataMutation: false } },
    http: { request: async (method, pathname, options = {}) => {
      requests.push({ method, pathname, options });
      const missingRequired = method === "GET" && options.query && !("term" in options.query);
      return { status: missingRequired ? 400 : 200 };
    } },
    runContext: { writeJson: (name, value) => { artifact = { name, value }; } },
  });
  const names = checks.map(({ name }) => name);
  assert.equal(names.filter((name) => name.includes("query.term") && name.startsWith("API boundary")).length, API_BOUNDARIES.length);
  assert.equal(names.filter((name) => name.includes("query.page") && name.startsWith("API boundary")).length, API_BOUNDARIES.length);
  assert.ok(names.includes("API missing required GET /search query.term"));
  assert.ok(requests.some(({ method }) => method === "OPTIONS"));
  assert.ok(requests.some(({ method }) => method === "HEAD"));
  assert.equal(artifact.name, "api-exploration.json");
  assert.deepEqual(artifact.value.operations[0].parameters.query, ["term", "page"]);
});
