import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { markdownCell } from "./tools/markdown.js";

const ICONS = { passed: "PASS", failed: "FAIL", skipped: "SKIP" };
const TELEMETRY_NOISE = /(?:google-analytics\.com|analytics\.google\.com|doubleclick\.net)/i;

function stripTelemetryNoise(detail) {
  return String(detail || "")
    .split(/;\s+/)
    .filter((part) => !TELEMETRY_NOISE.test(part))
    .join("; ")
    .trim();
}

function isTestDesignProblem(detail) {
  return /strict mode violation|unknown attribute|waiting for locator|locator\.(?:click|fill|press|isVisible)|invalid selector|selector (?:did not resolve|was ambiguous)|selector engine|test design failure|test generation|baseline (?:is )?missing|generated test blocked|state-mutating generated test blocked|destructive generated test blocked/i.test(String(detail || ""));
}

function observedPlaywrightValue(detail) {
  // Playwright logs locator waits for both selector failures and resolved value mismatches.
  const value = String(detail || "").match(/^Received (?:string|value|number):[^\S\r\n]+(.+)$/m)?.[1]?.trim();
  return value && !value.startsWith("<element(s) not found>") ? value : null;
}

function isSetupProblem(suite, check) {
  if (check.classification === "test-design-or-setup") return true;
  if (check.classification === "coverage-gap") return true;
  return /configure authorization\.cases|missing credential environment variable|authentication failed|browser authentication failed|is not configured|dependency.*not installed/i.test(String(check.detail || ""));
}

function severityFor(suite, check) {
  if (check.severity) return check.severity;
  const detail = String(check.detail || "");
  if (/critical/i.test(detail) || /HTTP 5\d\d/.test(detail)) return "high";
  if (suite === "security" || suite === "e2e") return "high";
  if (["accessibility", "boundary", "performance", "reliability", "concurrency"].includes(suite)) return "medium";
  return "low";
}

export function issueKey(suite, check) {
  if (check.issueKey) return check.issueKey;
  const detail = String(check.detail || "");
  const unresolved = detail.match(/ERR_NAME_NOT_RESOLVED[^@]*@\s*(https?:\/\/[^\s;]+)/i);
  if (unresolved) return `network:${unresolved[1]}`;
  const route404 = String(check.name || "").match(/(\/[^\s;]*)/);
  if (route404 && /(?:HTTP\s*)?404|Statuses?:[^\n]*\b404\b/i.test(detail)) return `http404:${route404[1].replace(/[?#].*$/, "")}`;
  const status = detail.match(/\bHTTP\s+(\d{3})\b/i)?.[1];
  const route = routeFromCheck(check);
  if (status && route) {
    let normalized = route;
    try {
      const parsed = new URL(route, "https://qualitylab.invalid");
      normalized = parsed.pathname;
    } catch { normalized = String(route).replace(/[?#].*$/, ""); }
    return `http:${status}:${normalized}`;
  }
  return `${suite}:${check.name.replace(/\s*\[\d+\]\s*$/, "").replace(/QLG-[A-Z0-9-]+:?\s*/i, "")}`;
}

function isGovernanceObservation(suite, check) {
  return suite === "api-best-practices" || check.classification === "governance-observation";
}

export function classifyFailure(suite, check) {
  if (check.classification === "coverage-gap") return "coverage-gap";
  if (isGovernanceObservation(suite, check)) return "governance-observation";
  if (isSetupProblem(suite, check)) return "test-design-or-setup";
  if (check.classification === "generated-candidate") return "generated-candidate";
  if (suite === "journeys" && check.classification === "confirmed-product-issue" && observedPlaywrightValue(check.detail)) {
    return "confirmed-product-issue";
  }
  if (isTestDesignProblem(check.detail)) return "test-design-or-setup";
  if (String(suite).startsWith("generated")) return "generated-candidate";
  return "confirmed-product-issue";
}

function expandedFailures(suite, check) {
  if (suite !== "accessibility") return [check];
  const parts = String(check.detail || "").split(/;\s+(?=[a-z0-9-]+\s+\([^)]+\):)/i).filter(Boolean);
  if (!parts.length) return [check];
  return parts.map((part) => {
    const match = part.match(/^([a-z0-9-]+)\s+\(([^)]+)\):\s*(.*)$/i);
    if (!match) return check;
    return {
      ...check,
      issueKey: `accessibility:${match[1].toLowerCase()}`,
      name: `${match[1]} accessibility violation`,
      detail: `${match[3]} Detected by ${check.name}.`,
      severity: match[2].toLowerCase() === "critical" ? "high" : match[2].toLowerCase() === "serious" ? "medium" : "low",
      sourceCheck: check.name,
    };
  });
}

function recommendationFor(suite, detail) {
  if (/HTTP 404/i.test(detail)) return "Repair or remove the broken route and add a permanent navigation regression test.";
  if (/ERR_NAME_NOT_RESOLVED/i.test(detail)) return "Replace the unavailable third-party dependency or serve a pinned first-party fallback.";
  if (suite === "security") return "Add the missing defense at the web server or CDN layer and verify it in deployment.";
  if (suite === "api-best-practices") return "Update the REST contract and runtime behavior to satisfy the named API best practice, then retain this check as an API governance gate.";
  if (suite === "accessibility") return "Fix the reported WCAG rule at the component level, then rerun axe across every affected page.";
  if (suite === "performance") return "Profile the page payload and remove, compress, defer, or cache the largest resources.";
  if (suite === "boundary") return "Add explicit client and server validation for this boundary and preserve the case as a regression test.";
  if (suite === "e2e") return "Repair the broken user journey and keep this scenario as a release-blocking Playwright test.";
  return "Reproduce with the named automated check, correct the behavior, and retain the test as regression coverage.";
}

function configuredBaseURL(result, suite = null) {
  const apiSuite = ["api", "api-best-practices", "api-boundary", "contract", "authorization"].includes(suite);
  if (apiSuite) return result.targets?.api || result.targets?.web || result.manifest?.api?.baseURL || result.manifest?.web?.baseURL || result.manifest?.baseURL || result.baseURL || null;
  return result.targets?.web || result.targets?.api || result.manifest?.web?.baseURL || result.manifest?.api?.baseURL || result.manifest?.baseURL || result.baseURL || null;
}

function routeFromCheck(check) {
  if (check.url) return String(check.url);
  if (check.route) return String(check.route);
  if (check.path) return String(check.path);
  const name = String(check.name || "");
  const absolute = name.match(/https?:\/\/[^\s;]+/i);
  if (absolute) return absolute[0];
  const methodRoute = name.match(/\b(?:GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\s+(\/[^\s;]*)/i);
  if (methodRoute) return methodRoute[1];
  const route = name.match(/(?:^|\s)(\/(?:[^\s;]*))/);
  return route?.[1]?.replace(/[,:.)]+$/, "") || null;
}

function absoluteTarget(result, check, suite = null) {
  const route = routeFromCheck(check);
  const baseURL = configuredBaseURL(result, suite);
  if (!route) return baseURL;
  if (/^https?:\/\//i.test(route)) return route;
  if (!baseURL) return route;
  try {
    return new URL(route, baseURL).toString();
  } catch {
    return `${String(baseURL).replace(/\/$/, "")}/${String(route).replace(/^\//, "")}`;
  }
}

function normalizeSteps(value) {
  if (Array.isArray(value)) return value.map((step) => String(step).trim()).filter(Boolean);
  if (typeof value === "string") return value.split(/\r?\n/).map((step) => step.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean);
  return [];
}

function methodFromCheck(check) {
  return String(check.method || check.name || "").match(/\b(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b/i)?.[1]?.toUpperCase() || "GET";
}

function reproductionFor(result, suite, check) {
  const explicit = normalizeSteps(check.stepsToReproduce || check.reproductionSteps || check.steps);
  if (explicit.length) return explicit;
  const target = absoluteTarget(result, check, suite);
  const baseURL = configuredBaseURL(result, suite);
  const label = String(check.name || "automated check");
  const apiSuites = new Set(["api", "api-best-practices", "api-boundary", "contract", "authorization"]);
  if (apiSuites.has(suite)) {
    return [
      baseURL ? `Use the API target ${baseURL}.` : "Start the configured API target.",
      `Send a ${methodFromCheck(check)} request to ${target || routeFromCheck(check) || "the route named by the check"}.`,
      `Apply the request conditions from the automated check \`${label}\`.`,
      "Record the HTTP status, response headers, and response body.",
    ];
  }
  if (suite === "accessibility") {
    return [
      `Open ${target || baseURL || "the page named by the check"}.`,
      `Run the configured WCAG/axe scan for \`${label}\`.`,
      "Inspect each reported node and rule in the accessibility result.",
    ];
  }
  if (suite === "visual") {
    return [
      `Open ${target || baseURL || "the page named by the check"} at the configured viewport.`,
      `Capture the page using the same state and viewport as \`${label}\`.`,
      "Compare the capture with the approved visual baseline.",
    ];
  }
  if (suite === "performance") {
    return [
      `Open ${target || baseURL || "the page named by the check"} in a clean browser context.`,
      `Run the configured performance measurement for \`${label}\`.`,
      "Compare the observed metric with the configured budget.",
    ];
  }
  if (suite === "concurrency") {
    return [
      `Open or request ${target || baseURL || "the route named by the check"}.`,
      `Execute the concurrent workload defined by \`${label}\`.`,
      "Collect every response status and transport error.",
    ];
  }
  if (suite === "boundary" || suite === "fuzzing" || suite === "adversarial" || suite === "security") {
    return [
      `Open ${target || baseURL || "the target named by the check"}.`,
      `Locate the input or request exercised by \`${label}\`.`,
      "Submit the boundary or negative value named in the automated check.",
      "Observe validation, page state, response status, and console/network errors.",
    ];
  }
  return [
    `Open ${baseURL || target || "the configured application target"}.`,
    target && target !== baseURL ? `Navigate to ${target}.` : "Open the page or feature named by the check.",
    `Perform the workflow described by \`${label}\`.`,
    "Observe the resulting page state, response, and captured evidence.",
  ];
}

function expectedFor(suite, check) {
  if (check.expectedResult != null) return String(check.expectedResult);
  if (check.expected != null) return String(check.expected);
  const detail = String(check.detail || "");
  if (/HTTP\s*404|Statuses?:[^\n]*\b404\b/i.test(detail)) return "The route is available, returns a successful non-error response, and renders the expected content.";
  if (/status of 404/i.test(detail)) return "Every required first-party image and asset loads successfully with a non-error HTTP response.";
  if (suite === "api-best-practices") return "The REST API satisfies the configured documentation, pagination, versioning, media-type, and HTTP-semantics policy.";
  if (suite === "api" || suite === "api-boundary" || suite === "contract") return "The API request satisfies the configured status, schema, and behavior contract.";
  if (suite === "accessibility") return "The page has no violations of the configured WCAG rules and conformance level.";
  if (suite === "visual") return "The rendered page remains within the configured visual-difference threshold.";
  if (suite === "performance") return "The measured performance result remains within the configured budget.";
  if (suite === "boundary" || suite === "fuzzing") return "The application safely accepts valid input and rejects or normalizes invalid input without crashing or corrupting state.";
  if (suite === "security" || suite === "authorization" || suite === "adversarial") return "The application safely rejects the negative case without exposing data, privileges, or unsafe behavior.";
  if (suite === "concurrency" || suite === "reliability") return "All requests complete reliably with the expected status and consistent application state.";
  if (suite === "compatibility") return "The page fits within the configured viewport without horizontal scrolling, clipping, or overlapping content.";
  if (suite === "e2e" || suite === "gherkin" || suite === "journeys" || suite.startsWith("generated")) return "The named user journey completes successfully and the final state matches its automated assertions.";
  return "The automated check passes and the observed behavior matches its configured assertion.";
}

function evidenceFor(result, suite, check) {
  const explicit = Array.isArray(check.evidence) ? check.evidence : check.evidence ? [check.evidence] : [];
  const evidence = explicit.map(String);
  evidence.push(`Run ID: ${result.runId || "unassigned"}`);
  evidence.push(`Suite: ${suite}`);
  evidence.push(`Automated check: ${check.name}`);
  if (["ui", "e2e", "gherkin", "journeys", "accessibility", "visual", "boundary", "compatibility", "generated"].some((name) => suite === name || suite.startsWith(`${name}-`))) {
    evidence.push(`Screenshots: ../screenshots/by-suite/${suite}/`);
  }
  return [...new Set(evidence)];
}

function testingTypeFor(suite) {
  const types = {
    api: "REST API Functional",
    "api-best-practices": "REST API Best Practices",
    "api-boundary": "REST API Boundary / Negative",
    contract: "REST API Contract",
    ui: "UI Functional",
    e2e: "End-to-End Functional",
    journeys: "Playwright End-to-End Functional",
    gherkin: "BDD / Gherkin Functional",
    accessibility: "Accessibility / WCAG",
    boundary: "UI Boundary / Negative",
    compatibility: "Cross-Device Compatibility",
    concurrency: "Concurrency / Reliability",
    reliability: "Reliability",
    security: "Web Security",
    authorization: "Authorization",
    adversarial: "Adversarial / Abuse Case",
    fuzzing: "Property / Fuzz",
    visual: "Visual Regression",
    performance: "Performance",
    mutation: "Mutation",
    evals: "AI Evaluation",
  };
  if (suite.startsWith("generated")) return "AI-Generated Functional";
  return types[suite] || "Automated Functional";
}

function scenarioFor(result, suite, check) {
  if (check.scenario) return String(check.scenario);
  const target = absoluteTarget(result, check, suite) || "the configured target";
  const name = String(check.name || "the automated check");
  const detail = String(check.detail || "");
  if (/^(?:HTTP\s*)?404\b/i.test(detail) || /^Statuses?:[^;]*\b404\b/i.test(detail)) return `Open ${target} and verify the page renders successfully.`;
  if (/status of 404/i.test(detail)) return `Open ${target} and verify every first-party image and asset loads successfully.`;
  if (["api", "api-best-practices", "api-boundary", "contract", "authorization"].includes(suite)) return `Send ${methodFromCheck(check)} ${target} and validate \`${name}\`.`;
  if (suite === "compatibility") {
    const viewport = name.match(/\b(mobile|tablet|desktop)\b/i)?.[1]?.toLowerCase() || "configured";
    return `Open ${target} in the ${viewport} viewport and verify the layout fits without unintended scrolling or clipping.`;
  }
  if (suite === "concurrency") return `Send the configured concurrent requests to ${target} and compare every response.`;
  if (suite === "accessibility") return `Open ${target} and run the configured WCAG/axe rules.`;
  if (["boundary", "fuzzing", "adversarial", "security"].includes(suite)) return `Exercise ${target} with the negative or boundary case \`${name}\`.`;
  if (suite === "gherkin") return `Execute the Gherkin scenario \`${name}\` against ${target}.`;
  return `Open ${target} and execute \`${name}\`.`;
}

function conciseActual(result, suite, check) {
  const explicit = check.actualResult ?? check.actual;
  const observed = suite === "journeys" && explicit == null && observedPlaywrightValue(check.detail);
  if (observed) return `Observed ${observed.slice(0, 240)}.`;
  const detail = String(explicit ?? check.detail ?? "The automated check failed without additional detail.")
    .replace(/\u001b\[[0-9;]*m/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const target = absoluteTarget(result, check, suite);
  const overflow = detail.match(/Horizontal overflow\s+(\d+)px\s+exceeds viewport\s+(\d+)px/i);
  if (overflow) return `The page rendered at ${overflow[1]}px wide in a ${overflow[2]}px viewport, causing horizontal overflow.`;
  if (/^(?:HTTP\s*)?404\b/i.test(detail) || /^Statuses?:[^;]*\b404\b/i.test(detail)) return `${target || "The requested route"} returned HTTP 404.`;
  const firstParty404 = detail.match(/status of 404[^@]*@\s*(https?:\/\/[^\s;]+)/i);
  if (firstParty404) return `A required first-party resource returned HTTP 404: ${firstParty404[1].replace(/:\d+$/, "")}.`;
  if (/\bfetch failed\b/i.test(detail)) return `The request to ${target || "the target"} failed before a valid response was received.`;
  const httpError = detail.match(/HTTP\s*(5\d\d|4\d\d)/i);
  if (httpError) return `${target || "The request"} returned HTTP ${httpError[1]}.`;
  const callLog = detail.indexOf("Call log:");
  const summary = callLog >= 0 ? detail.slice(0, callLog).trim() : detail;
  return summary.length > 280 ? `${summary.slice(0, 277)}...` : summary;
}

function findingTitleFor(result, suite, check) {
  const detail = String(check.detail || "");
  const route = routeFromCheck(check) || "target";
  if (/^(?:HTTP\s*)?404\b/i.test(detail) || /^Statuses?:[^;]*\b404\b/i.test(detail)) return `${route} returns HTTP 404`;
  if (/status of 404/i.test(detail)) return `Missing first-party resource on ${route}`;
  if (/Horizontal overflow/i.test(detail)) {
    const viewport = String(check.name || "").match(/\b(mobile|tablet|desktop)\b/i)?.[1]?.toLowerCase() || "configured viewport";
    return `${route} overflows the ${viewport} layout`;
  }
  if (/\bfetch failed\b/i.test(detail)) return `Request failed for ${route}`;
  return String(check.name || "Automated check failed");
}

function defectFields(result, suite, check) {
  return {
    testingType: testingTypeFor(suite),
    scenario: scenarioFor(result, suite, check),
    stepsToReproduce: reproductionFor(result, suite, check),
    expectedResult: expectedFor(suite, check),
    actualResult: conciseActual(result, suite, check),
    evidence: evidenceFor(result, suite, check),
  };
}

export function buildIssueSummary(result) {
  const product = new Map();
  const testDesign = new Map();
  const governance = new Map();
  let rawFailures = 0;
  let environmentalNoiseFailures = 0;
  for (const suite of result.suites || []) {
    for (const check of suite.checks || []) {
      if (check.status !== "failed") continue;
      rawFailures += 1;
      const meaningfulDetail = stripTelemetryNoise(check.detail);
      if (!meaningfulDetail) {
        environmentalNoiseFailures += 1;
        continue;
      }
      const normalizedCheck = meaningfulDetail === String(check.detail || "").trim()
        ? check
        : { ...check, detail: meaningfulDetail, actualResult: meaningfulDetail };
      for (const expanded of expandedFailures(suite.name, normalizedCheck)) {
        const classification = classifyFailure(suite.name, expanded);
        const target = classification === "governance-observation"
          ? governance
          : ["test-design-or-setup", "coverage-gap"].includes(classification) ? testDesign : product;
        const key = issueKey(suite.name, expanded);
        const existing = target.get(key);
        if (existing) {
          existing.occurrences += 1;
          existing.checks.push(expanded.sourceCheck || check.name);
          continue;
        }
        target.set(key, {
          key,
          title: findingTitleFor(result, suite.name, expanded),
          area: suite.name,
          severity: severityFor(suite.name, expanded),
          observed: String(expanded.detail || "Automated check failed").slice(0, 1200),
          recommendation: recommendationFor(suite.name, expanded.detail),
          occurrences: 1,
          checks: [expanded.sourceCheck || check.name],
          ...defectFields(result, suite.name, expanded),
        });
      }
    }
  }
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  const sort = (items) => items.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9) || a.title.localeCompare(b.title));
  const productIssues = sort([...product.values()]);
  const generatedCandidates = productIssues.filter((issue) => issue.area.startsWith("generated"));
  const confirmedIssues = productIssues.filter((issue) => !issue.area.startsWith("generated"));
  return {
    rawFailures,
    environmentalNoiseFailures,
    productIssues,
    confirmedIssues,
    generatedCandidates,
    governanceObservations: sort([...governance.values()]),
    testDesignIssues: sort([...testDesign.values()]),
  };
}

function allDefects(result) {
  const issues = buildIssueSummary(result);
  return issues.confirmedIssues.map((issue, index) => ({
    id: `QL-${String(index + 1).padStart(3, "0")}`,
    classification: "confirmed-product-issue",
    ...issue,
  }));
}

function pushDefectMarkdown(lines, defect, headingLevel = 3) {
  const runId = defect.evidence.find((item) => item.startsWith("Run ID:"))?.replace("Run ID: ", "") || "unassigned";
  const evidence = [`Run ${runId}`, `${defect.area} / ${defect.checks[0]}`];
  if (defect.evidence.some((item) => item.startsWith("Screenshots:"))) evidence.push(`screenshots/by-suite/${defect.area}/`);
  lines.push(
    `${"#".repeat(headingLevel)} ${defect.id ? `${defect.id} — ` : ""}${defect.title}`,
    "",
    `**Testing Type:** ${defect.testingType}`,
    "",
    `**Scenario:** ${defect.scenario}`,
    "",
    `**Expected Result:** ${defect.expectedResult}`,
    "",
    `**Actual Result:** ${defect.actualResult}`,
    "",
    `**Evidence:** ${evidence.map((item) => `\`${item}\``).join(" · ")}`,
    "",
  );
}

function defectMarkdown(result) {
  const defects = allDefects(result);
  const lines = [
    `# Reproducible defect report: ${result.name}`,
    "",
    `- Run ID: \`${result.runId || "unassigned"}\``,
    `- Generated: ${result.finishedAt}`,
    `- Confirmed product findings: **${defects.length}**`,
    "",
    "Only confirmed product findings are listed here. Third-party telemetry noise, generated-test problems, and raw diagnostics remain in `report.json` and the engineering logs.",
    "",
  ];
  if (!defects.length) lines.push("No failed checks were detected.", "");
  defects.forEach((defect) => pushDefectMarkdown(lines, defect, 2));
  return `${lines.join("\n")}\n`;
}

function playwrightJourneyMarkdown(result) {
  const journeys = (result.suites || [])
    .filter((suite) => suite.name === "e2e" || suite.name === "gherkin" || suite.name === "journeys" || suite.name.startsWith("generated"))
    .flatMap((suite) => (suite.checks || []).map((check) => ({ suite: suite.name, check })));
  const passed = journeys.filter(({ check }) => check.status === "passed").length;
  const failed = journeys.filter(({ check }) => check.status === "failed").length;
  const lines = [
    `# Playwright functional journey report: ${result.name}`,
    "",
    `- Run ID: \`${result.runId || "unassigned"}\``,
    `- Testing type: **Application End-to-End / Playwright**`,
    `- Result: **${passed} passed, ${failed} failed**`,
    `- Screenshot evidence: \`../screenshots/by-suite/\``,
    "",
    "The report includes configured checkpoints and any executed discovery-based or generated journeys. State-changing or destructive actions follow the run safety policy.",
    "",
  ];
  if (!journeys.length) {
    lines.push("No Playwright journey suite was executed for this run.", "");
    return `${lines.join("\n")}\n`;
  }
  lines.push(
    "| Status | Suite | Scenario | Expected Result | Actual Result |",
    "| --- | --- | --- | --- | --- |",
  );
  for (const { suite, check } of journeys) {
    const actual = check.status === "failed" ? conciseActual(result, suite, check) : check.actualResult || check.detail || check.status;
    lines.push(`| ${check.status.toUpperCase()} | ${markdownCell(suite)} | ${markdownCell(check.scenario || check.name)} | ${markdownCell(expectedFor(suite, check))} | ${markdownCell(actual)} |`);
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

function escapeHtml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function escapeXml(value) {
  return escapeHtml(value);
}

export function summarize(results) {
  const counts = { passed: 0, failed: 0, skipped: 0 };
  for (const suite of results) {
    for (const check of suite.checks) {
      counts[check.status] = (counts[check.status] || 0) + 1;
    }
  }
  return counts;
}

export function statusOf(results) {
  if (results.some((suite) => suite.status === "failed")) return "failed";
  const counts = summarize(results);
  if (counts.failed > 0) return "failed";
  if (counts.passed === 0) return "skipped";
  return "passed";
}

export function printResult(result) {
  for (const suite of result.suites) {
    const label = `${suite.name} (${suite.status})`;
    console.log(`\n${label}`);
    for (const check of suite.checks) {
      const detail = check.detail ? ` - ${check.detail}` : "";
      console.log(`  [${ICONS[check.status] || check.status}] ${check.name}${detail}`);
    }
  }

  const counts = result.summary;
  console.log(
    `\n${result.name}: ${counts.passed} passed, ${counts.failed} failed, ${counts.skipped} skipped ` +
      `(${Math.round(result.durationMs)}ms)`,
  );
  if (result.manifest.warnings.length) {
    console.log("\nWarnings");
    for (const warning of result.manifest.warnings) console.log(`  - ${warning}`);
  }
  console.log(`\nReports: ${result.reportDir}`);
}

function markdown(result) {
  const lines = [
    `# QualityLab report: ${result.name}`,
    "",
    `- Project: \`${result.project}\``,
    `- Generated: ${result.finishedAt}`,
    `- Duration: ${Math.round(result.durationMs)}ms`,
    `- Surfaces: ${result.manifest.surfaces.join(", ") || "none"}`,
    `- Result: **${result.status}**`,
    "",
    `| Passed | Failed | Skipped |`,
    `| --- | --- | --- |`,
    `| ${result.summary.passed} | ${result.summary.failed} | ${result.summary.skipped} |`,
    "",
  ];

  if (result.plan) {
    lines.push(
      "## Coverage and exclusions", "",
      `- Profile: ${result.plan.profile}`,
      `- Requested suites: ${(result.plan.requestedSuites || []).join(", ") || "none"}`,
      `- Executed suites: ${(result.plan.suites || []).join(", ") || "none"}`,
      `- Not applicable: ${(result.plan.notApplicableSuites || []).join(", ") || "none"}`,
      `- Planned cases: ${result.plan.plannedCases || 0}`,
      `- Coverage targets: ${JSON.stringify(result.plan.coverageTargets || {})}`,
      "",
    );
  }

  if (result.coverage) {
    lines.push("## Measured coverage", "", "| Dimension | Covered | Total | Ratio |", "| --- | ---: | ---: | ---: |");
    for (const name of ["pages", "controls", "apiOperations", "requirements", "identities", "browsers", "assertions"]) {
      const item = result.coverage[name];
      lines.push(`| ${name} | ${item.covered} | ${item.total} | ${item.ratio == null ? "n/a" : `${(item.ratio * 100).toFixed(1)}%`} |`);
    }
    lines.push("", `Coverage gate: **${result.coverage.gate?.status || "not evaluated"}**${result.coverage.gate?.enforced ? " (enforced)" : " (informational)"}`, "");
  }

  for (const suite of result.suites) {
    lines.push(`## ${suite.name} (${suite.status})`, "");
    for (const check of suite.checks) {
      const detail = check.detail ? ` - ${check.detail}` : "";
      lines.push(`- \`${check.status.toUpperCase()}\` ${check.name}${detail}`);
    }
    lines.push("");
  }

  if (result.manifest.warnings.length) {
    lines.push("## Warnings", "");
    for (const warning of result.manifest.warnings) lines.push(`- ${warning}`);
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

function humanMarkdown(result) {
  const issues = buildIssueSummary(result);
  const lines = [
    `# Human-readable quality findings: ${result.name}`,
    "",
    "## Executive outcome",
    "",
    `QualityLab executed **${result.summary.passed + result.summary.failed + result.summary.skipped} automated checks**: **${result.summary.passed} passed**, **${result.summary.failed} failed**, and **${result.summary.skipped} skipped**.`,
    "",
    `The failures were consolidated into **${issues.confirmedIssues.length} deterministic product issue groups** and **${issues.generatedCandidates.length} generated behavior candidates that need confirmation**. Separately, QualityLab recorded **${issues.governanceObservations.length} standards/governance observations** and **${issues.testDesignIssues.length} generated-test, selector, baseline, or setup issues**; neither category is misrepresented as an application defect.`,
    "",
    "No destructive account action, irreversible finalization, or unauthorized access attempt was performed.",
    "",
    "## What was tested",
    "",
    "| Area | Passed | Failed | Skipped |",
    "| --- | ---: | ---: | ---: |",
  ];
  for (const suite of result.suites || []) {
    const counts = summarize([suite]);
    lines.push(`| ${suite.name} | ${counts.passed} | ${counts.failed} | ${counts.skipped} |`);
  }
  lines.push("", "## Product issue candidates", "");
  if (!issues.confirmedIssues.length) lines.push("No deterministic product issues were detected by this run.", "");
  issues.confirmedIssues.forEach((issue, index) => {
    pushDefectMarkdown(lines, { ...issue, id: String(index + 1), classification: "confirmed-product-issue" });
  });
  lines.push("## Generated behavior candidates requiring confirmation", "");
  if (!issues.generatedCandidates.length) lines.push("No generated-only behavior candidates were detected.", "");
  issues.generatedCandidates.forEach((issue, index) => {
    pushDefectMarkdown(lines, { ...issue, id: `G${index + 1}`, classification: "generated-candidate", recommendation: "Reproduce with a deterministic selector and oracle before treating this as a confirmed product defect." });
  });
  lines.push("## Standards and governance observations (not counted as product defects)", "");
  if (!issues.governanceObservations.length) lines.push("No standards or governance observations were detected.", "");
  issues.governanceObservations.forEach((issue, index) => {
    pushDefectMarkdown(lines, { ...issue, id: `S${index + 1}`, classification: "governance-observation" });
  });
  lines.push("## Test-design issues (not counted as product defects)", "");
  if (!issues.testDesignIssues.length) lines.push("No generated-test or selector problems were detected.", "");
  issues.testDesignIssues.forEach((issue, index) => {
    pushDefectMarkdown(lines, { ...issue, id: `T${index + 1}`, classification: "test-design-or-setup", recommendation: "Stabilize or correct the selector/oracle, then rerun before treating it as a product defect." });
  });
  lines.push("## Evidence", "", "Playwright screenshots are stored in `../screenshots/`. Machine-readable results remain available in `report.json`, JUnit, and SARIF formats.", "");
  return `${lines.join("\n")}\n`;
}

function runSummaryMarkdown(result) {
  const issues = buildIssueSummary(result);
  const total = result.summary.passed + result.summary.failed + result.summary.skipped;
  const lines = [
    `# QualityLab run summary: ${result.name}`,
    "",
    `- Run ID: \`${result.runId || "unassigned"}\``,
    `- Result: **${result.status}**`,
    `- Duration: **${(result.durationMs / 1000).toFixed(1)} seconds**`,
    `- Automated checks: **${total}** — ${result.summary.passed} passed, ${result.summary.failed} failed, ${result.summary.skipped} skipped`,
    `- Triage: **${issues.confirmedIssues.length} confirmed deterministic issue groups**, **${issues.generatedCandidates.length} generated candidates**, **${issues.governanceObservations.length} governance observations**, **${issues.testDesignIssues.length} test-design/setup groups**`,
    "",
    "## Suite results",
    "",
    "| Suite | Status | Passed | Failed | Skipped |",
    "| --- | --- | ---: | ---: | ---: |",
  ];
  for (const suite of result.suites || []) {
    const counts = summarize([suite]);
    lines.push(`| ${suite.name} | ${suite.status} | ${counts.passed} | ${counts.failed} | ${counts.skipped} |`);
  }
  if (result.coverage) {
    lines.push("", "## Coverage truth", "", "| Dimension | Coverage | Uncovered |", "| --- | ---: | ---: |");
    for (const name of ["pages", "controls", "apiOperations", "requirements", "identities", "browsers", "assertions"]) {
      const item = result.coverage[name];
      lines.push(`| ${name} | ${item.ratio == null ? "n/a" : `${(item.ratio * 100).toFixed(1)}%`} | ${item.total - item.covered} |`);
    }
    lines.push("", `Coverage gate: **${result.coverage.gate?.status || "not evaluated"}**${result.coverage.gate?.enforced ? " (enforced)" : " (informational)"}`, "");
  }
  lines.push("", "## Highest-priority confirmed findings", "");
  if (!issues.confirmedIssues.length) lines.push("No deterministic product issues were detected.");
  for (const issue of issues.confirmedIssues.slice(0, 10)) {
    lines.push(`- **${issue.severity.toUpperCase()} — ${issue.title}:** ${issue.observed}`);
  }
  lines.push(
    "",
    "## Report map",
    "",
    "- Full human triage: `issues-human-readable.md`",
    "- Reproducible defect report: `defect-report.md`",
    "- Structured defect records: `defects.json`",
    "- Every passing check: `passing-checks.log`",
    "- Every failing check: `failing-checks.log`",
    "- Complete details: `report.md`, `report.html`, and `report.json`",
    "- CI/security interchange: `junit.xml` and `report.sarif.json`",
    "",
    "External golden sets are intentionally excluded from this run summary and from test generation. Benchmark comparisons must run only after execution against immutable run evidence.",
    "",
  );
  return `${lines.join("\n")}\n`;
}

function html(result) {
  const suites = result.suites.map((suite) => `<section><h2>${escapeHtml(suite.name)} <span class="${escapeHtml(suite.status)}">${escapeHtml(suite.status)}</span></h2><table><thead><tr><th>Status</th><th>Check</th><th>Detail</th></tr></thead><tbody>${suite.checks.map((check) => `<tr><td class="${escapeHtml(check.status)}">${escapeHtml(check.status)}</td><td>${escapeHtml(check.name)}</td><td><pre>${escapeHtml(check.detail || "")}</pre></td></tr>`).join("")}</tbody></table></section>`).join("");
  const coverage = result.plan ? `<section><h2>Coverage and exclusions</h2><ul><li>Profile: ${escapeHtml(result.plan.profile)}</li><li>Requested: ${escapeHtml((result.plan.requestedSuites || []).join(", "))}</li><li>Executed: ${escapeHtml((result.plan.suites || []).join(", "))}</li><li>Not applicable: ${escapeHtml((result.plan.notApplicableSuites || []).join(", ") || "none")}</li><li>Planned cases: ${escapeHtml(result.plan.plannedCases || 0)}</li></ul></section>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>QualityLab ${escapeHtml(result.name)}</title><style>body{font:15px system-ui,sans-serif;margin:2rem;max-width:1200px}header{border-bottom:1px solid #ddd;margin-bottom:2rem}table{border-collapse:collapse;width:100%;margin-bottom:2rem}th,td{border:1px solid #ddd;padding:.55rem;text-align:left;vertical-align:top}pre{white-space:pre-wrap;margin:0}.passed{color:#087a33}.failed{color:#b42318}.skipped{color:#8a6100}.summary{display:flex;gap:1rem}.card{padding:1rem;border:1px solid #ddd;border-radius:.5rem}</style></head><body><header><h1>QualityLab report: ${escapeHtml(result.name)}</h1><p>Run ${escapeHtml(result.runId || "unassigned")} · ${escapeHtml(result.finishedAt)} · ${escapeHtml(result.status)}</p></header><div class="summary"><div class="card">Passed: ${result.summary.passed}</div><div class="card">Failed: ${result.summary.failed}</div><div class="card">Skipped: ${result.summary.skipped}</div></div>${coverage}${suites}</body></html>\n`;
}

function junit(result) {
  const tests = result.suites.flatMap((suite) => suite.checks.map((check) => ({ suite: suite.name, check })));
  const failures = tests.filter(({ check }) => check.status === "failed").length;
  const skipped = tests.filter(({ check }) => check.status === "skipped").length;
  const cases = tests.map(({ suite, check }) => {
    const child = check.status === "failed" ? `<failure message="${escapeXml(check.detail || check.name)}"/>` : check.status === "skipped" ? `<skipped message="${escapeXml(check.detail || "skipped")}"/>` : "";
    return `<testcase classname="qualitylab.${escapeXml(suite)}" name="${escapeXml(check.name)}">${child}</testcase>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><testsuite name="QualityLab" tests="${tests.length}" failures="${failures}" skipped="${skipped}" time="${(result.durationMs / 1000).toFixed(3)}">${cases}</testsuite>\n`;
}

function sarif(result) {
  const failed = result.suites.flatMap((suite) => suite.checks.filter((check) => check.status === "failed").map((check) => ({ suite: suite.name, check })));
  return {
    version: "2.1.0",
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    runs: [{
      tool: { driver: { name: "QualityLab", version: "0.1.0", rules: [...new Set(failed.map(({ suite }) => suite))].map((suite) => ({ id: suite, name: suite })) } },
      results: failed.map(({ suite, check }) => ({ ruleId: suite, level: suite === "security" ? "error" : "warning", message: { text: `${check.name}: ${check.detail || "failed"}` } })),
    }],
  };
}

function checkLog(result, status) {
  const lines = [
    `QualityLab ${status} checks`,
    `Run: ${result.runId || "unassigned"}`,
    `Generated: ${result.finishedAt}`,
    "",
  ];
  for (const suite of result.suites || []) {
    const checks = (suite.checks || []).filter((check) => check.status === status);
    if (!checks.length) continue;
    lines.push(`[${suite.name}]`);
    for (const check of checks) lines.push(`${check.name}${check.detail ? ` - ${check.detail}` : ""}`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

export async function writeReport(reportDir, result) {
  await mkdir(reportDir, { recursive: true });
  const jsonFile = path.join(reportDir, "report.json");
  const mdFile = path.join(reportDir, "report.md");
  const htmlFile = path.join(reportDir, "report.html");
  const junitFile = path.join(reportDir, "junit.xml");
  const sarifFile = path.join(reportDir, "report.sarif.json");
  const humanFile = path.join(reportDir, "issues-human-readable.md");
  const summaryFile = path.join(reportDir, "run-summary.md");
  const passingLogFile = path.join(reportDir, "passing-checks.log");
  const failingLogFile = path.join(reportDir, "failing-checks.log");
  const defectFile = path.join(reportDir, "defect-report.md");
  const defectsJsonFile = path.join(reportDir, "defects.json");
  const journeyFile = path.join(reportDir, "playwright-journey-report.md");
  await writeFile(jsonFile, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  await writeFile(mdFile, markdown(result), "utf8");
  await writeFile(htmlFile, html(result), "utf8");
  await writeFile(junitFile, junit(result), "utf8");
  await writeFile(sarifFile, `${JSON.stringify(sarif(result), null, 2)}\n`, "utf8");
  await writeFile(humanFile, humanMarkdown(result), "utf8");
  await writeFile(summaryFile, runSummaryMarkdown(result), "utf8");
  await writeFile(passingLogFile, checkLog(result, "passed"), "utf8");
  await writeFile(failingLogFile, checkLog(result, "failed"), "utf8");
  await writeFile(defectFile, defectMarkdown(result), "utf8");
  await writeFile(defectsJsonFile, `${JSON.stringify({
    runId: result.runId || null,
    generatedAt: result.finishedAt,
    defects: allDefects(result),
  }, null, 2)}\n`, "utf8");
  await writeFile(journeyFile, playwrightJourneyMarkdown(result), "utf8");
  // Per-suite history so a later single-suite run does not erase the evidence
  // needed by other factory gates (for example the accessibility contract).
  for (const suite of result.suites) {
    const suiteFile = path.join(reportDir, `suite-${suite.name}.json`);
    await writeFile(suiteFile, `${JSON.stringify({ ...result, suites: [suite] }, null, 2)}\n`, "utf8");
  }
  return { jsonFile, mdFile, htmlFile, junitFile, sarifFile, humanFile, summaryFile, passingLogFile, failingLogFile, defectFile, defectsJsonFile, journeyFile };
}
