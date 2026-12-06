import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const ICONS = { passed: "PASS", failed: "FAIL", skipped: "SKIP" };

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

export async function writeReport(reportDir, result) {
  await mkdir(reportDir, { recursive: true });
  const jsonFile = path.join(reportDir, "report.json");
  const mdFile = path.join(reportDir, "report.md");
  await writeFile(jsonFile, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  await writeFile(mdFile, markdown(result), "utf8");
  // Per-suite history so a later single-suite run does not erase the evidence
  // needed by other factory gates (for example the accessibility contract).
  for (const suite of result.suites) {
    const suiteFile = path.join(reportDir, `suite-${suite.name}.json`);
    await writeFile(suiteFile, `${JSON.stringify({ ...result, suites: [suite] }, null, 2)}\n`, "utf8");
  }
  return { jsonFile, mdFile };
}
