import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildIssueSummary, classifyFailure, statusOf, summarize, writeReport } from "../src/report.js";

const RESULTS = [
  {
    name: "api",
    status: "failed",
    checks: [
      { name: "GET /health", status: "passed", detail: "HTTP 200" },
      { name: "GET /users", status: "failed", detail: "HTTP 500" },
    ],
  },
  {
    name: "ui",
    status: "passed",
    checks: [{ name: "screen /", status: "passed", detail: "HTTP 200" }],
  },
  {
    name: "fuzzing",
    status: "skipped",
    checks: [{ name: "fuzz", status: "skipped", detail: "no operations" }],
  },
];

test("summarize counts check statuses", () => {
  assert.deepEqual(summarize(RESULTS), { passed: 2, failed: 1, skipped: 1 });
});

test("statusOf fails when any check fails", () => {
  assert.equal(statusOf(RESULTS), "failed");
  assert.equal(statusOf([{ checks: [{ status: "passed" }] }]), "passed");
  assert.equal(statusOf([{ checks: [{ status: "skipped" }] }]), "skipped");
});

test("statusOf honours a suite failed by fail-on-skipped policy", () => {
  assert.equal(statusOf([{ name: "required", status: "failed", checks: [{ status: "skipped" }] }]), "failed");
});

test("human triage separates selector defects from application issues", () => {
  const issues = buildIssueSummary({
    suites: [{ name: "generated", checks: [
      { name: "broken selector", status: "failed", detail: "locator.click: waiting for locator('missing')" },
      { name: "missing route", status: "failed", detail: "HTTP 404" },
    ] }],
  });
  assert.equal(issues.productIssues.length, 1);
  assert.equal(issues.testDesignIssues.length, 1);
});

test("human triage never reports missing authorization configuration as a product defect", () => {
  const issues = buildIssueSummary({ suites: [{ name: "authorization", checks: [
    { name: "authorization matrix", status: "failed", detail: "Configure authorization.cases for roles and ownership boundaries" },
  ] }] });
  assert.equal(issues.confirmedIssues.length, 0);
  assert.equal(issues.testDesignIssues.length, 1);
});

test("REST governance failures are not reported as confirmed product defects", () => {
  const issues = buildIssueSummary({ suites: [{ name: "api-best-practices", checks: [
    { name: "OpenAPI documentation", status: "failed", detail: "No OpenAPI document was discovered" },
  ] }] });
  assert.equal(issues.confirmedIssues.length, 0);
  assert.equal(issues.governanceObservations.length, 1);
});

test("failure classification keeps non-product outcomes out of defect scoring", () => {
  assert.equal(classifyFailure("api-best-practices", { detail: "pagination missing" }), "governance-observation");
  assert.equal(classifyFailure("generated", { detail: "selector did not resolve" }), "test-design-or-setup");
  assert.equal(classifyFailure("generated", { detail: "total was incorrect" }), "generated-candidate");
  assert.equal(classifyFailure("e2e", { detail: "total was incorrect" }), "confirmed-product-issue");
});

test("journey reports distinguish an observed value mismatch from a missing control", () => {
  const checks = [
    { name: "Updated price", status: "failed", classification: "confirmed-product-issue",
      detail: 'Expected pattern: /CAD/\nReceived string: "$10"\nCall log:\n  - waiting for locator(\'#price\')\n' },
    { name: "Missing control", status: "failed", classification: "confirmed-product-issue",
      detail: "Received: <element(s) not found>\nCall log:\n  - waiting for locator('#missing')" },
  ];
  const issues = buildIssueSummary({ suites: [{ name: "journeys", checks }] });
  assert.equal(issues.confirmedIssues.length, 1);
  assert.equal(issues.confirmedIssues[0].actualResult, 'Observed "$10".');
  assert.equal(issues.testDesignIssues.length, 1);
});

test("the same HTTP route failure is deduplicated across deterministic suites", () => {
  const issues = buildIssueSummary({ suites: [
    { name: "api", checks: [{ name: "GET /health", status: "failed", detail: "HTTP 500" }] },
    { name: "reliability", checks: [{ name: "GET /health repetition", status: "failed", detail: "HTTP 500" }] },
  ] });
  assert.equal(issues.confirmedIssues.length, 1);
  assert.equal(issues.confirmedIssues[0].occurrences, 2);
});

test("human triage builds reproducible defect fields and honours explicit metadata", () => {
  const issues = buildIssueSummary({
    runId: "run-123",
    manifest: { web: { baseURL: "https://example.test" } },
    suites: [{ name: "e2e", checks: [{
      name: "approval workflow",
      status: "failed",
      detail: "The approved state was not saved",
      stepsToReproduce: ["Open the application.", "Submit an item for approval."],
      expectedResult: "The item moves to the approved state.",
      actualResult: "The item remains pending.",
    }] }],
  });
  const [defect] = issues.confirmedIssues;
  assert.deepEqual(defect.stepsToReproduce, ["Open the application.", "Submit an item for approval."]);
  assert.equal(defect.expectedResult, "The item moves to the approved state.");
  assert.equal(defect.actualResult, "The item remains pending.");
  assert.equal(defect.testingType, "End-to-End Functional");
  assert.match(defect.evidence.join("\n"), /run-123/);
});

test("human triage excludes third-party analytics failures but keeps first-party errors", () => {
  const issues = buildIssueSummary({
    targets: { web: "https://example.test" },
    suites: [{ name: "e2e", checks: [
      { name: "crawl /", status: "failed", detail: "console: Failed to load resource: net::ERR_CONNECTION_REFUSED @ https://www.google-analytics.com/analytics.js:1" },
      { name: "crawl /broken", status: "failed", detail: "HTTP 404; console: Failed to load resource @ https://analytics.google.com/collect:1" },
    ] }],
  });
  assert.equal(issues.environmentalNoiseFailures, 1);
  assert.equal(issues.confirmedIssues.length, 1);
  assert.equal(issues.confirmedIssues[0].actualResult, "https://example.test/broken returned HTTP 404.");
});

test("writeReport writes every production report format", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-report-"));
  try {
    const reportResults = [...RESULTS, {
      name: "e2e",
      status: "passed",
      checks: [
        { name: "e2e open workspace", status: "passed", detail: "Workspace loaded" },
        { name: "e2e submit approval", status: "passed", detail: "Approval state persisted" },
        { name: "e2e safe completion boundary", status: "passed", detail: "Destructive finalization was not executed" },
      ],
    }];
    const result = {
      name: "demo",
      project: "/tmp/demo",
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 12,
      status: "failed",
      summary: summarize(reportResults),
      targets: { web: "https://example.test", api: "https://api.example.test" },
      manifest: { surfaces: ["rest_api"], screens: 0, operations: 2, warnings: [] },
      suites: reportResults,
    };
    const files = await writeReport(dir, result);
    const json = JSON.parse(await readFile(files.jsonFile, "utf8"));
    assert.equal(json.status, "failed");
    const md = await readFile(files.mdFile, "utf8");
    assert.match(md, /# QualityLab report: demo/);
    assert.match(md, /GET \/users/);
    const html = await readFile(files.htmlFile, "utf8");
    assert.match(html, /QualityLab report: demo/);
    assert.match(html, /GET \/users/);
    const junit = await readFile(files.junitFile, "utf8");
    assert.match(junit, /<testsuite /);
    assert.match(junit, /GET \/users/);
    const sarif = JSON.parse(await readFile(files.sarifFile, "utf8"));
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results.length, 1);
    const human = await readFile(files.humanFile, "utf8");
    assert.match(human, /Human-readable quality findings/);
    assert.match(human, /deterministic product issue groups/);
    assert.match(human, /\*\*Testing Type:\*\*/);
    assert.match(human, /\*\*Scenario:\*\*/);
    assert.match(human, /\*\*Expected Result:\*\*/);
    assert.match(human, /\*\*Actual Result:\*\*/);
    const defectReport = await readFile(files.defectFile, "utf8");
    assert.match(defectReport, /Reproducible defect report/);
    assert.match(defectReport, /\*\*Testing Type:\*\* REST API Functional/);
    assert.match(defectReport, /\*\*Scenario:\*\* Send GET https:\/\/api\.example\.test\/users/);
    assert.doesNotMatch(defectReport, /Steps to Reproduce/);
    const defects = JSON.parse(await readFile(files.defectsJsonFile, "utf8"));
    assert.equal(defects.defects.length, 1);
    assert.equal(defects.defects[0].actualResult, "https://api.example.test/users returned HTTP 500.");
    const journeys = await readFile(files.journeyFile, "utf8");
    assert.match(journeys, /Playwright functional journey report/);
    assert.match(journeys, /3 passed, 0 failed/);
    assert.match(journeys, /e2e submit approval/);
    assert.match(journeys, /State-changing or destructive actions/);
    const summary = await readFile(files.summaryFile, "utf8");
    assert.match(summary, /QualityLab run summary/);
    assert.match(summary, /External golden sets are intentionally excluded/);
    const passing = await readFile(files.passingLogFile, "utf8");
    assert.match(passing, /GET \/health/);
    const apiSuite = JSON.parse(await readFile(path.join(dir, "suite-api.json"), "utf8"));
    assert.deepEqual(apiSuite.suites.map((suite) => suite.name), ["api"]);
    assert.equal(apiSuite.suites[0].checks.length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
