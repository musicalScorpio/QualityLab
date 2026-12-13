import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildApplicationModel, extractRequirementRecords } from "../src/intelligence.js";

test("application intelligence ingests user stories and acceptance criteria", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-intelligence-"));
  try {
    await mkdir(path.join(root, "docs", "acceptance-criteria"), { recursive: true });
    await writeFile(path.join(root, "docs", "acceptance-criteria", "review.md"), [
      "US-001: Complete a document review",
      "- AC-001.01: Review state must persist after navigation.",
      "- AC-001.02: An empty review must not be submitted.",
    ].join("\n"));
    const model = await buildApplicationModel(root, {
      name: "workspace",
      language: { primary: "unknown" },
      surfaces: ["web_ui"],
      declaredSurfaces: ["web_ui"],
      web: { screens: [{ path: "/review" }] },
      api: { operations: [] },
    });
    assert.deepEqual(model.requirements.userStories.map((item) => item.id), ["US-001"]);
    assert.deepEqual(model.requirements.acceptanceCriteria.map((item) => item.id), ["AC-001.01", "AC-001.02"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("application intelligence excludes QualityLab evaluation artifacts", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-evaluation-exclusion-"));
  try {
    await mkdir(path.join(root, "QualityLab-Artifacts"), { recursive: true });
    await writeFile(path.join(root, "QualityLab-Artifacts", "README.md"), "US-999: leaked golden story\n- AC-999.01: leaked known bug\n");
    const manifest = {
      name: "demo", surfaces: ["web_ui"], declaredSurfaces: [],
      language: { primary: "unknown" }, web: { screens: [{ path: "/", resolvedPath: "/" }] }, api: { operations: [] },
    };
    const model = await buildApplicationModel(root, manifest);
    assert.equal(model.requirements.userStories.some((story) => story.id === "US-999"), false);
    assert.equal(model.requirements.acceptanceCriteria.some((criterion) => criterion.id === "AC-999.01"), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("requirement extraction accepts generic ID tables and Given When Then scenarios", () => {
  const text = [
    "# Functional requirements",
    "",
    "| ID | Interface | Functional requirement | Evidence |",
    "| --- | --- | --- | --- |",
    "| PST-002 | UI + API | A registered customer can sign in with valid credentials. | specification |",
    "| REQ.AUTH-12 | UI | Invalid credentials produce authentication feedback. | specification |",
    "",
    "## Explicit scenarios",
    "",
    "- Given a signed-out customer and valid credentials, when login is submitted, then the account page is displayed.",
  ].join("\n");
  const first = extractRequirementRecords(text, "docs/requirements.md");
  const second = extractRequirementRecords(text, "docs/requirements.md");
  assert.deepEqual(first.userStories.map((item) => item.id), ["PST-002", "REQ.AUTH-12"]);
  assert.equal(first.acceptanceCriteria.length, 1);
  assert.match(first.acceptanceCriteria[0].id, /^AC-GWT-[A-F0-9]{12}$/);
  assert.equal(first.acceptanceCriteria[0].id, second.acceptanceCriteria[0].id, "derived IDs must be stable");
});
