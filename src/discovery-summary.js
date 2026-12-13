function oneLine(value) {
  return String(value).replace(/\s+/g, " ").replace(/[<>`]/g, "").trim();
}

export function writeDiscoverySummary(run, manifest, model, discovery) {
  const coverage = discovery.graph?.coverage || {};
  const summary = {
    status: "passed",
    mode: "discovery",
    surfaces: manifest.surfaces,
    screens: coverage.pages || 0,
    exploredActions: coverage.exercisedActions || 0,
    reusedActions: coverage.reusedActions || 0,
    apiOperations: manifest.api?.operations?.length || 0,
    sitemapCandidates: manifest.web?.siteMetadata?.candidatePaths.length || 0,
    clarificationQuestions: model.clarifications?.questions?.length || 0,
  };
  const lines = [
    "# Application discovery", "",
    `Run ${run.runId}`, "",
    `Mapped ${summary.screens} browser states and ${summary.apiOperations} API operations. Exercised ${summary.exploredActions} distinct controls and reused ${summary.reusedActions} equivalent controls.`, "",
    "## Observed screens", "",
  ];
  for (const page of discovery.graph?.pages || []) {
    lines.push(`- \`${oneLine(page.path)}\`${page.identity ? ` (${oneLine(page.identity)})` : ""}. ${page.links.length} links, ${page.buttons.length} buttons, ${page.forms.length} forms.`);
  }
  lines.push("", "## Site metadata", "");
  for (const document of manifest.web?.siteMetadata?.documents || []) {
    lines.push(`- \`${oneLine(document.path)}\` · ${document.status ?? "unavailable"}${document.note ? ` · ${oneLine(document.note)}` : ""}`);
  }
  lines.push("", `Sitemaps supplied ${summary.sitemapCandidates} same-origin route candidates.`);
  if (manifest.warnings.length) {
    lines.push("", "## Discovery notes", "", ...manifest.warnings.map((warning) => `- ${oneLine(warning)}`));
  }
  lines.push("", "The application model, runtime graph and clarification questions are saved alongside this report.", "");
  const artifactPath = "reports/discovery.md";
  run.writeText(artifactPath, lines.join("\n"), "discovery-report", "text/markdown");
  return { summary, reportFile: `${run.runDir}/${artifactPath}` };
}
