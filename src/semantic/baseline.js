// M0 records the historical baseline without re-running tests or reading a golden
// dataset. Counts are descriptive, not a claim of ground-truth precision/recall.
import path from "node:path";
import { openFrozenRun, privateDirectory, readRegisteredArtifact, writeExclusiveJson } from "./artifacts.js";

const artifacts = [
  ["application-model.json", "application-model"],
  ["application-manifest.json", "application-manifest"],
  ["test-plan.json", "test-plan"],
  ["coverage/coverage-summary.json", "coverage-summary"],
  ["reports/report.json", "report-json"],
  ["summary.json", "run-summary"],
];

export async function snapshotBaseline(projectDir, runId) {
  const frozen = await openFrozenRun(projectDir, runId);
  let summary;
  try {
    const verified = [];
    for (const [name, type] of artifacts) {
      try {
        const result = await readRegisteredArtifact(frozen, name, type);
        // Hash only; do not parse reports with evaluation or defect descriptions.
        verified.push({ artifact: name, status: "verified", sha256: result.sha256 });
      } catch { verified.push({ artifact: name, status: "missing-or-unverified" }); }
    }
    const findings = frozen.db.prepare("SELECT status, COUNT(*) AS count FROM findings WHERE run_id = ? GROUP BY status ORDER BY status").all(runId);
    const checks = frozen.db.prepare("SELECT status, COUNT(*) AS count FROM test_executions WHERE run_id = ? GROUP BY status ORDER BY status").all(runId);
    const run = frozen.run;
    summary = {
      version: 1,
      kind: "historical-baseline",
      run,
      checkExecutionsByStatus: checks.map(({ status, count }) => ({ status, count })),
      findingsByStatus: findings.map(({ status, count }) => ({ status, count })),
      artifacts: verified,
      evidenceComplete: verified.every((item) => item.status === "verified"),
      limitations: ["Historical runs may not record the QualityLab source commit, token usage, model revision or deployed target version.",
        "Finding status counts are not independently confirmed ground-truth detections. Apply the same isolated evaluator to all experimental groups."],
    };
    const dir = await privateDirectory(frozen.root, ".qualitylab/benchmarks/baselines");
    const file = path.join(dir, `${runId}.json`);
    await writeExclusiveJson(file, summary);
    return { ...summary, file };
  } finally { frozen.db.close(); }
}
