import { authenticationProfiles } from "./auth.js";

function ratio(covered, total) {
  return total > 0 ? covered / total : null;
}

function metric(covered, total, uncovered = []) {
  return { covered, total, ratio: ratio(covered, total), uncovered };
}

function terminalChecks(result) {
  return (result.suites || []).flatMap((suite) => (suite.checks || []).map((check) => ({ suite: suite.name, ...check })));
}

export function buildCoverageSummary({ result, manifest, model, config, generatedTests = [] }) {
  const checks = terminalChecks(result);
  const graph = manifest.web?.runtimeGraph || null;
  const discoveredScreens = [...new Set((manifest.web?.screens || []).map((screen) => screen.resolvedPath || screen.path))];
  const visitedScreens = new Set((graph?.pages || []).map((page) => page.path));
  const operations = manifest.api?.operations || [];
  const operationNames = operations.map((operation) => `${operation.method} ${operation.path}`);
  const executedOperations = new Set(operationNames.filter((name) => checks.some((check) => check.status !== "skipped" && String(check.name || "").includes(name))));
  const acceptanceCriteria = model.requirements?.acceptanceCriteria || [];
  const knownRequirementIds = new Set(acceptanceCriteria.map((item) => item.id));
  const executedAssertions = checks.filter((check) => check.status !== "skipped" &&
    (check.executionMetrics?.assertionsExecuted ?? (check.status === "passed" ? 1 : 0)) > 0);
  const executedTestIds = new Set(executedAssertions.map((check) => check.testId).filter(Boolean));
  const coveredRequirementIds = new Set([
    ...generatedTests.filter((test) => executedTestIds.has(test.id)).flatMap((test) => test.requirement_ids || []),
    ...executedAssertions.filter((check) => check.suite === "journeys").flatMap((check) => check.metadata?.requirementIds || []),
  ].filter((id) => knownRequirementIds.has(id)));
  const identityNames = [...new Set([
    ...(config.authorization?.identities || []).map((identity) => identity.name),
    ...authenticationProfiles(config.auth || {}).map((identity) => identity.name),
  ].filter(Boolean))];
  const testedIdentities = new Set(checks.filter((check) => check.status !== "skipped" && check.identity).map((check) => check.identity));
  for (const profile of result.execution?.authentication?.profiles || []) {
    if (profile.browserAuthenticated || profile.tokenEstablished) testedIdentities.add(profile.identity);
  }
  const compatibilityExecuted = (result.suites || []).some((suite) => suite.name === "compatibility");
  const hasWebSurface = manifest.surfaces?.includes("web_ui") || discoveredScreens.length > 0;
  const browsers = !hasWebSurface ? [] : compatibilityExecuted
    ? config.compatibility?.browsers || [config.web?.browser || "chromium"]
    : [result.execution?.browser || config.web?.browser || "chromium"];
  const executedBrowsers = new Set(browsers.filter((browser) => checks.some((check) => check.status !== "skipped" && String(check.name).includes(browser)) || result.execution?.browser === browser));
  const generatedChecks = checks.filter((check) => check.testId);
  const assertionsPlanned = generatedChecks.reduce((total, check) => total + Number(check.executionMetrics?.assertionsPlanned || 0), 0);
  const assertionsExecuted = generatedChecks.reduce((total, check) => total + Number(check.executionMetrics?.assertionsExecuted || 0), 0);

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    pages: metric(visitedScreens.size, discoveredScreens.length, discoveredScreens.filter((screen) => !visitedScreens.has(screen))),
    controls: (() => {
      const actionInventory = graph?.actions || [];
      const eligibleActions = actionInventory.filter((action) => action.status !== "reused" &&
        !/external link inventoried|download link inventoried|(?:link|button) is not visible|button is disabled/i.test(String(action.detail || "")));
      const controlInventory = (graph?.pages || []).flatMap((page) => (page.controls || []).filter((control) => control.visible && !control.disabled).map((control) => ({ page: page.path, control })));
      const executedActions = eligibleActions.filter((action) => action.attempted ?? action.status !== "skipped");
      const executedControls = controlInventory.filter(({ page, control }) => {
        const label = control.accessibleName || control.name || `${control.type} #${control.index + 1}`;
        return checks.some((check) => check.status !== "skipped" && String(check.name).endsWith(`UI control ${page} ${label}`));
      });
      const uncovered = [
        ...eligibleActions.filter((action) => !(action.attempted ?? action.status !== "skipped")).map((action) => `${action.page} ${action.kind} ${action.label}`),
        ...controlInventory.filter((candidate) => !executedControls.includes(candidate)).map(({ page, control }) => `${page} control ${control.accessibleName || control.name || control.type}`),
      ];
      return metric(executedActions.length + executedControls.length, eligibleActions.length + controlInventory.length, uncovered);
    })(),
    apiOperations: metric(executedOperations.size, operationNames.length, operationNames.filter((name) => !executedOperations.has(name))),
    requirements: metric(coveredRequirementIds.size, acceptanceCriteria.length, acceptanceCriteria.map((item) => item.id).filter((id) => !coveredRequirementIds.has(id))),
    identities: metric(identityNames.filter((name) => testedIdentities.has(name)).length, identityNames.length, identityNames.filter((name) => !testedIdentities.has(name))),
    browsers: metric(executedBrowsers.size, browsers.length, browsers.filter((name) => !executedBrowsers.has(name))),
    assertions: metric(assertionsExecuted, assertionsPlanned),
    authentication: result.execution?.authentication || { configured: Boolean(config.auth), browserAuthenticated: false, tokenEstablished: false, method: "none" },
  };
}

export function evaluateCoverageGates(coverage, settings = {}) {
  const thresholds = {
    pages: settings.minimumPageRatio ?? 0.8,
    controls: settings.minimumControlRatio ?? 0.8,
    apiOperations: settings.minimumApiOperationRatio ?? 0.8,
    requirements: settings.minimumRequirementRatio ?? 0.8,
    identities: settings.minimumIdentityRatio ?? 1,
    browsers: settings.minimumBrowserRatio ?? 1,
    assertions: settings.minimumAssertionExecutionRatio ?? 0.9,
  };
  const gates = Object.entries(thresholds).map(([name, minimum]) => {
    const observed = coverage[name]?.ratio;
    if (observed == null) return { name, status: "not-applicable", minimum, observed: null };
    return { name, status: observed >= minimum ? "passed" : "failed", minimum, observed };
  });
  if (settings.requireAuthenticatedWhenConfigured !== false && coverage.authentication.configured) {
    const established = coverage.authentication.profiles?.length
      ? coverage.authentication.profiles.every((profile) => profile.browserAuthenticated || profile.tokenEstablished)
      : coverage.authentication.browserAuthenticated || coverage.authentication.tokenEstablished;
    gates.push({ name: "authentication", status: established ? "passed" : "failed", minimum: true, observed: established });
  }
  return { enforced: settings.enforce === true, status: gates.some((gate) => gate.status === "failed") ? "failed" : "passed", gates };
}
