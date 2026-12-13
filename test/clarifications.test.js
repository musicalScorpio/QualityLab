import assert from "node:assert/strict";
import test from "node:test";
import { attachClarifications, buildClarificationQuestions, clarificationMarkdown } from "../src/clarifications.js";
import { DEFAULT_CONFIG } from "../src/config.js";

function model(overrides = {}) {
  return {
    surfaces: ["web_ui"],
    roles: [],
    requirements: { userStories: [], acceptanceCriteria: [] },
    ...overrides,
  };
}

test("clarification engine asks for missing requirements without blocking safe discovery", () => {
  const config = structuredClone(DEFAULT_CONFIG);
  config.generation.provider = "none";
  const questions = buildClarificationQuestions(model(), config);
  assert.ok(questions.some((item) => item.id === "QLQ-REQUIREMENTS" && item.required === false));
  assert.ok(questions.some((item) => item.id === "QLQ-GENERATOR"));
});

test("Codex is the default and does not trigger a generator clarification", () => {
  const config = structuredClone(DEFAULT_CONFIG);
  assert.equal(config.generation.provider, "codex");
  const questions = buildClarificationQuestions(model(), config);
  assert.equal(questions.some((item) => item.id === "QLQ-GENERATOR"), false);
});

test("clarification engine detects workflow, auth, and mutation context", () => {
  const config = structuredClone(DEFAULT_CONFIG);
  config.generation.provider = "codex";
  const questions = buildClarificationQuestions(model({
    roles: ["admin", "user"],
    requirements: {
      userStories: [{ id: "US-001", title: "Publish a report" }],
      acceptanceCriteria: [{ id: "AC-001.01", description: "An editor can submit a report for approval and publish it" }],
    },
  }), config);
  assert.deepEqual(new Set(questions.map((item) => item.id)), new Set(["QLQ-AUTH", "QLQ-WORKFLOWS", "QLQ-MUTATION-SAFETY"]));
});

test("clarification answers are attached and required gaps are tracked", () => {
  const questions = [{ id: "QLQ-X", answerKey: "x", required: true, question: "x?", reason: "test" }];
  const unresolved = attachClarifications(model(), questions, {});
  assert.deepEqual(unresolved.clarifications.unresolvedRequired, ["QLQ-X"]);
  const resolved = attachClarifications(model(), questions, { x: "answer" });
  assert.deepEqual(resolved.clarifications.unresolvedRequired, []);
  assert.match(clarificationMarkdown(questions, { x: "answer" }), /Answer: answer/);
});
