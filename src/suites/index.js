import { accessibilitySuite } from "./accessibility.js";
import { adversarialSuite } from "./adversarial.js";
import { apiSuite } from "./api.js";
import { e2eSuite } from "./e2e.js";
import { fuzzingSuite } from "./fuzzing.js";
import { uiSuite } from "./ui.js";
import { visualSuite } from "./visual.js";

export const SUITES = [
  {
    name: "api",
    description: "Probe every OpenAPI operation for crashes",
    requires: "rest_api",
    usesBrowser: false,
    run: apiSuite,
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
    run: accessibilitySuite,
  },
  {
    name: "fuzzing",
    description: "Fuzz API operations with random input",
    requires: "rest_api",
    usesBrowser: false,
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
    description: "Send hostile API and UI inputs",
    requires: null,
    usesBrowser: true,
    run: adversarialSuite,
  },
];
