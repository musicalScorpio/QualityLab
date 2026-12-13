import { accessibilitySuite } from "./accessibility.js";
import { adversarialSuite } from "./adversarial.js";
import { apiSuite } from "./api.js";
import { apiBestPracticesSuite } from "./api-best-practices.js";
import { e2eSuite } from "./e2e.js";
import { fuzzingSuite } from "./fuzzing.js";
import { uiSuite } from "./ui.js";
import { visualSuite } from "./visual.js";
import { contractSuite } from "./contract.js";
import { evalsSuite } from "./evals.js";
import { gherkinSuite } from "./gherkin.js";
import { mutationSuite } from "./mutation.js";
import { performanceSuite } from "./performance.js";
import { reliabilitySuite } from "./reliability.js";
import { securitySuite } from "./security.js";
import { generatedSuite } from "./generated.js";
import { authorizationSuite } from "./authorization.js";
import { compatibilitySuite } from "./compatibility.js";
import { concurrencySuite } from "./concurrency.js";
import { boundarySuite } from "./boundary.js";
import { apiBoundarySuite } from "./api-boundary.js";
import { journeysSuite } from "./journeys.js";
import {
  chaosSuite,
  componentSuite,
  dataSuite,
  deploymentSuite,
  integrationSuite,
  observabilitySuite,
  regressionSuite,
  staticSuite,
  unitSuite,
  withOptionalAdapters,
} from "./adapter.js";

const accessibilityWithTools = withOptionalAdapters(accessibilitySuite, [
  { name: "lighthouse", description: "Lighthouse accessibility audit passed" },
]);
const contractWithTools = withOptionalAdapters(contractSuite, [
  { name: "schemathesis", description: "Schemathesis OpenAPI property and schema checks passed" },
]);
const gherkinWithTools = withOptionalAdapters(gherkinSuite, [
  { name: "cucumber", description: "Cucumber feature execution passed" },
]);
const securityWithTools = withOptionalAdapters(securitySuite, [
  { name: "semgrep", description: "Semgrep source security checks passed" },
]);
const performanceWithTools = withOptionalAdapters(performanceSuite, [
  { name: "k6", description: "k6 performance thresholds passed" },
  { name: "artillery", description: "Artillery performance thresholds passed" },
]);
const concurrencyWithTools = withOptionalAdapters(concurrencySuite, [
  { name: "concurrency", description: "Project-native concurrency and race checks passed" },
]);
const compatibilityWithTools = withOptionalAdapters(compatibilitySuite, [
  { name: "compatibility", description: "Project-native browser, device, locale, or network compatibility checks passed" },
]);

export const SUITES = [
  {
    name: "journeys",
    description: "Run configured multi-step browser journeys with outcome checkpoints",
    requires: "web_ui and configured journeys",
    usesBrowser: true,
    ownsBrowserSession: true,
    run: journeysSuite,
  },
  {
    name: "api",
    description: "Probe every selected OpenAPI or WordPress REST operation for crashes",
    requires: "rest_api",
    usesBrowser: false,
    usesIdentities: true,
    run: apiSuite,
  },
  {
    name: "api-best-practices",
    description: "Audit OpenAPI/Swagger discovery, interactive docs, versioning, collection pagination and continuation, media types, error contracts, and unknown-route semantics",
    requires: "rest_api",
    usesBrowser: false,
    usesIdentities: true,
    run: apiBestPracticesSuite,
  },
  {
    name: "api-boundary",
    description: "Exercise every discovered API with malformed paths, missing required values, Unicode, long, negative, and oversized inputs",
    requires: "rest_api",
    usesBrowser: false,
    usesIdentities: true,
    run: apiBoundarySuite,
  },
  {
    name: "ui",
    description: "Load every discovered screen and catch UI errors",
    requires: "web_ui",
    usesBrowser: true,
    run: uiSuite,
  },
  {
    name: "e2e",
    description: "Crawl the app from / and check every reachable page",
    requires: "web_ui",
    usesBrowser: true,
    run: e2eSuite,
  },
  {
    name: "accessibility",
    description: "Run WCAG axe checks on every discovered screen",
    requires: "web_ui",
    usesBrowser: true,
    run: accessibilityWithTools,
  },
  {
    name: "fuzzing",
    description: "Fuzz API operations with random input",
    requires: "rest_api",
    usesBrowser: false,
    usesIdentities: true,
    run: fuzzingSuite,
  },
  {
    name: "visual",
    description: "Compare every screen against Playwright snapshots",
    requires: "web_ui",
    usesBrowser: true,
    run: visualSuite,
  },
  {
    name: "adversarial",
    description: "Check API and UI behavior with benign invalid inputs",
    requires: null,
    usesBrowser: true,
    usesIdentities: true,
    run: adversarialSuite,
  },
  {
    name: "contract",
    description: "Validate live API responses against OpenAPI contracts or WordPress REST discovery metadata",
    requires: "rest_api",
    usesBrowser: false,
    usesIdentities: true,
    run: contractWithTools,
  },
  {
    name: "gherkin",
    description: "Generate a traceable Gherkin acceptance inventory",
    requires: "any surface",
    usesBrowser: true,
    usesIdentities: true,
    run: gherkinWithTools,
  },
  {
    name: "mutation",
    description: "Run a configured language-specific mutation engine and enforce its score",
    requires: "source",
    usesBrowser: false,
    run: mutationSuite,
  },
  {
    name: "security",
    description: "Run black-box web security-header, cookie, CORS, disclosure checks plus source checks when source is available",
    requires: "web/API target or source",
    usesBrowser: false,
    usesIdentities: true,
    run: securityWithTools,
  },
  {
    name: "performance",
    description: "Enforce page navigation and transfer budgets",
    requires: "web_ui",
    usesBrowser: true,
    run: performanceWithTools,
  },
  {
    name: "reliability",
    description: "Repeat safe operations and detect crashes or unstable behavior",
    requires: "rest_api",
    usesBrowser: false,
    usesIdentities: true,
    run: reliabilitySuite,
  },
  {
    name: "evals",
    description: "Execute deterministic AI/application eval cases",
    requires: "rest_api",
    usesBrowser: false,
    usesIdentities: true,
    run: evalsSuite,
  },
  {
    name: "generated",
    description: "Execute schema-validated HTTP and browser test DSL cases from Codex or an approved external harness",
    requires: "generation.provider=codex, opencode, claude, pi, or command",
    usesBrowser: true,
    ownsBrowserSession: true,
    run: generatedSuite,
  },
  {
    name: "authorization",
    description: "Verify role, ownership, and tenant-isolation access matrices",
    requires: "rest_api and configured identities/cases",
    usesBrowser: false,
    run: authorizationSuite,
  },
  {
    name: "compatibility",
    description: "Run responsive viewport and horizontal-overflow checks",
    requires: "web_ui",
    usesBrowser: true,
    run: compatibilityWithTools,
  },
  {
    name: "concurrency",
    description: "Run safe parallel-load consistency checks",
    requires: "web_ui",
    usesBrowser: false,
    run: concurrencyWithTools,
  },
  {
    name: "boundary",
    description: "Exercise empty, limit, long, Unicode, markup, and numeric boundary values without submitting destructive actions",
    requires: "web_ui",
    usesBrowser: true,
    run: boundarySuite,
  },
  ...[
    ["static", "Run stack-specific lint, type, compile, and build checks", staticSuite],
    ["unit", "Run stack-specific unit tests", unitSuite],
    ["component", "Run component tests", componentSuite],
    ["integration", "Run component and service integration tests", integrationSuite],
    ["regression", "Run the persistent regression corpus", regressionSuite],
    ["data", "Validate migrations, constraints, backup, restore, and data invariants", dataSuite],
    ["observability", "Validate logs, metrics, traces, alerts, and correlation", observabilitySuite],
    ["deployment", "Validate deployment smoke, canary, rollback, and synthetics", deploymentSuite],
    ["chaos", "Run controlled fault injection and recovery drills", chaosSuite],
  ].map(([name, description, run]) => ({ name, description, requires: "configured adapter", usesBrowser: false, run })),
];
