import assert from "node:assert/strict";
import test from "node:test";
import { assertTargetSafety, operationSafety } from "../src/safety.js";

const remoteTargets = {
  web: { baseURL: "https://app.example.test" },
  api: { baseURL: "https://api.example.test" },
};

test("safe fuzzing and adversarial suites remain available for remote black-box targets", () => {
  const config = {
    ...remoteTargets,
    adversarial: { mode: "safe" },
    safety: { allowDataMutation: false, allowDestructive: false, allowedHosts: [] },
  };
  assert.doesNotThrow(() => assertTargetSafety(config, ["api", "fuzzing", "adversarial", "security"]));
});

test("non-safe adversarial mode is blocked even when a local target allows destructive operations", () => {
  const config = {
    web: { baseURL: "http://127.0.0.1:3000" },
    adversarial: { mode: "active" },
    safety: { allowDestructive: true },
  };
  assert.throws(() => assertTargetSafety(config, ["adversarial"]), /Non-safe adversarial mode is blocked/);
});

test("remote mutation authority also requires an owned-host allowlist", () => {
  const config = {
    ...remoteTargets,
    adversarial: { mode: "safe" },
    safety: { allowDataMutation: true, allowDestructive: false, allowedHosts: [] },
  };
  assert.throws(() => assertTargetSafety(config, ["api"]), /not explicitly allowlisted/);
  config.safety.allowedHosts = ["app.example.test", "api.example.test"];
  assert.doesNotThrow(() => assertTargetSafety(config, ["api"]));
});

test("scoped reversible mutations require cleanup and do not authorize destructive actions", () => {
  const config = { safety: { mutationRules: [{ id: "cart", surface: "browser", pathPattern: "^/cart", actionPattern: "add|quantity", effect: "allow", classification: "reversible" }] } };
  assert.equal(operationSafety(config, { surface: "browser", path: "/cart", description: "Add item", mutatesState: true }).allowed, false);
  config.safety.mutationRules[0].cleanup = "browser-context";
  assert.equal(operationSafety(config, { surface: "browser", path: "/cart", description: "Add item", mutatesState: true }).allowed, true);
  assert.equal(operationSafety(config, { surface: "browser", path: "/cart", description: "Delete account", mutatesState: true, destructive: true }).allowed, false);
});
