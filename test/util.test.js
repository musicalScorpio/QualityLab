import assert from "node:assert/strict";
import test from "node:test";
import { fillPath, isHttpUrl, joinUrl, truncate, valueAtPath } from "../src/util.js";

test("truncate limits long values", () => {
  assert.equal(truncate("abcdef", 3), "abc...");
  assert.equal(truncate("abc", 3), "abc");
  assert.equal(truncate(null), "null");
});

test("valueAtPath reads dotted paths", () => {
  assert.equal(valueAtPath({ a: { b: 2 } }, "a.b"), 2);
  assert.equal(valueAtPath({ a: 1 }, "a.b.c"), undefined);
  assert.deepEqual(valueAtPath({ a: 1 }, ""), { a: 1 });
});

test("fillPath replaces template and express params", () => {
  assert.equal(fillPath("/users/{id}"), "/users/1");
  assert.equal(fillPath("/users/:id/posts/:postId"), "/users/1/posts/1");
  assert.equal(fillPath("/files/{path}", "a b"), "/files/a%20b");
});

test("joinUrl resolves relative paths", () => {
  assert.equal(joinUrl("http://localhost:8000", "/health"), "http://localhost:8000/health");
  assert.equal(joinUrl("http://localhost:8000/api/", "users"), "http://localhost:8000/api/users");
  assert.equal(joinUrl(null, "/health"), null);
});

test("isHttpUrl detects absolute http urls", () => {
  assert.equal(isHttpUrl("https://example.com"), true);
  assert.equal(isHttpUrl("HTTP://example.com"), true);
  assert.equal(isHttpUrl("/openapi.json"), false);
});
