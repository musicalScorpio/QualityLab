import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { importRequirements } from "../src/requirements.js";

test("requirement importer copies external evidence and reuses canonical inputs", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-requirement-import-"));
  const external = path.join(root, "source.md");
  const project = path.join(root, "quality");
  try {
    await mkdir(project, { recursive: true });
    await writeFile(external, "REQ-1: The page loads.\n");
    const [imported] = await importRequirements(project, [external]);
    assert.equal(await readFile(imported, "utf8"), "REQ-1: The page loads.\n");
    assert.deepEqual(await importRequirements(project, [imported]), [imported]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
