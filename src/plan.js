import { createId } from "./ids.js";
import { QUALITYLAB_AGENT, reasonAboutTesting } from "./reasoning.js";

export const PROFILE_SUITES = QUALITYLAB_AGENT.profiles;

function caseFor(suite, title, metadata = {}) {
  return { testId: createId("TST"), suite, title, generated: true, status: "planned", metadata };
}

export function buildTestPlan(model, { profile = "standard", suites = null, config = {} } = {}) {
  const reasoning = reasonAboutTesting(model, { profile, suites, config });
  const requested = reasoning.decisions.map((decision) => decision.suite);
  const selected = reasoning.selectedSuites;
  const cases = [];
  if (selected.includes("journeys")) {
    for (const journey of config.journeys || []) {
      for (const [index, step] of (journey.steps || []).entries()) {
        cases.push({ testId: `${journey.id}-${index + 1}`, suite: "journeys", title: `${journey.name} · ${step.name}`,
          generated: false, status: "planned", metadata: { journeyId: journey.id, requirementIds: step.requirementIds || [] } });
      }
    }
  }
  for (const screen of model.web?.screens || []) {
    if (selected.includes("ui")) cases.push(caseFor("ui", `Load screen ${screen.path}`, { screen: screen.path }));
    if (selected.includes("accessibility")) cases.push(caseFor("accessibility", `WCAG scan ${screen.path}`, { screen: screen.path }));
    if (selected.includes("visual")) cases.push(caseFor("visual", `Visual regression ${screen.path}`, { screen: screen.path }));
  }
  for (const operation of model.api?.operations || []) {
    if (selected.includes("api")) cases.push(caseFor("api", `${operation.method} ${operation.path}`, { operation }));
    if (selected.includes("api-best-practices")) cases.push(caseFor("api-best-practices", `REST best practices ${operation.method} ${operation.path}`, { operation }));
    if (selected.includes("contract")) cases.push(caseFor("contract", `Contract ${operation.method} ${operation.path}`, { operation }));
    if (selected.includes("fuzzing")) cases.push(caseFor("fuzzing", `Fuzz ${operation.method} ${operation.path}`, { operation }));
    if (selected.includes("adversarial") && ["GET", "HEAD"].includes(operation.method)) {
      cases.push(caseFor("adversarial", `Invalid query input for ${operation.method} ${operation.path}`, { operation }));
    }
  }
  for (const risk of model.risks || []) {
    cases.push(caseFor(risk.category, `Validate ${risk.reason}`, { riskId: risk.id, priority: risk.priority }));
  }
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    profile,
    requestedSuites: [...new Set(requested)],
    suites: [...new Set(selected)],
    notApplicableSuites: [...new Set(reasoning.notApplicableSuites)],
    reasoning,
    cases,
    coverageTargets: {
      screens: model.web?.screens?.length || 0,
      apiOperations: model.api?.operations?.length || 0,
      risks: model.risks?.length || 0,
      roles: model.roles?.length || 0,
      userStories: model.requirements?.userStories?.length || 0,
      acceptanceCriteria: model.requirements?.acceptanceCriteria?.length || 0,
    },
  };
}
