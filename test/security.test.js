import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { shouldScanSourceFile } from "../src/suites/security.js";

test("security source policy excludes tests by default and honours explicit opt-in", () => {
  const root = path.resolve("/tmp/application");
  assert.equal(shouldScanSourceFile(path.join(root, "src", "app.js"), root, {}), true);
  assert.equal(shouldScanSourceFile(path.join(root, "test", "unsafe-fixture.js"), root, {}), false);
  assert.equal(shouldScanSourceFile(path.join(root, "test", "unsafe-fixture.js"), root, { security: { scanTests: true } }), true);
});

test("security source policy honours configured exclusions", () => {
  const root = path.resolve("/tmp/application");
  assert.equal(shouldScanSourceFile(path.join(root, "vendor", "generated.js"), root, { security: { excludePaths: ["vendor"] } }), false);
});
