import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { sha256 } from "./tools/hash.js";
import { markdownCell } from "./tools/markdown.js";

function list(value) {
  if (value == null) return [];
  return (Array.isArray(value) ? value : [value]).map((item) => String(item).trim()).filter(Boolean);
}

function normalized(value) {
  return String(value ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

function safeId(value, fallback) {
  const id = String(value || fallback).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return id || fallback;
}

function normalizeCase(item, index, datasetId) {
  if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error(`${datasetId} case ${index + 1} must be an object`);
  const match = item.match && typeof item.match === "object" ? item.match : {};
  const result = {
    id: String(item.id || `${datasetId}-${index + 1}`),
    title: String(item.title || item.name || "").trim(),
    description: String(item.description || "").trim(),
    severity: String(item.severity || "unknown").toLowerCase(),
    match: {
      suites: list(match.suites ?? match.suite),
      routes: list(match.routes ?? match.route),
      all: list(match.all),
      any: list(match.any),
    },
  };
  if (!result.title) throw new Error(`${datasetId} case ${result.id} has no title`);
  if (![...result.match.suites, ...result.match.routes, ...result.match.all, ...result.match.any].length) {
    throw new Error(`${datasetId} case ${result.id} requires match.suites, match.routes, match.all, or match.any`);
  }
  return result;
}

async function datasetFromFile(file) {
  const text = await readFile(file, "utf8");
  const extension = path.extname(file).toLowerCase();
  const fallbackId = safeId(path.basename(file, extension), "evaluation-set");
  let raw;
  if (extension === ".jsonl") {
    raw = { id: fallbackId, name: fallbackId, cases: text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line, index) => {
      try { return JSON.parse(line); } catch (error) { throw new Error(`${path.basename(file)} line ${index + 1}: ${error.message}`); }
    }) };
  } else {
    raw = JSON.parse(text);
    if (Array.isArray(raw)) raw = { id: fallbackId, name: fallbackId, cases: raw };
  }
  const datasetId = safeId(raw.id, fallbackId);
  const cases = raw.cases || raw.defects;
  if (!Array.isArray(cases) || !cases.length) throw new Error(`${path.basename(file)} must contain a non-empty cases[] or defects[]`);
  return {
    version: Number(raw.version) || 1,
    id: datasetId,
    name: String(raw.name || datasetId),
    description: String(raw.description || ""),
    exhaustive: raw.exhaustive === true,
    source: path.basename(file),
    sourceHash: sha256(text),
    cases: cases.map((item, index) => normalizeCase(item, index, datasetId)),
  };
}

export async function loadEvaluationDatasets(projectDir, config = {}) {
  const registryRoot = path.resolve(projectDir, ".qualitylab", "registries");
  const directory = path.resolve(projectDir, config.evaluation?.directory || ".qualitylab/registries");
  if (directory !== registryRoot && !directory.startsWith(`${registryRoot}${path.sep}`)) {
    throw new Error("evaluation.directory must remain inside .qualitylab/registries so generation cannot ingest holdout data");
  }
  let files;
  try { files = (await readdir(directory, { withFileTypes: true })).filter((entry) => entry.isFile() && /\.jsonl?$/i.test(entry.name)).map((entry) => path.join(directory, entry.name)).sort(); }
  catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const datasets = [];
  for (const file of files) datasets.push(await datasetFromFile(file));
  return datasets;
}

function evidenceFrom(result) {
  return (result.suites || []).flatMap((suite) => (suite.checks || []).map((check) => {
    const route = check.route || check.path || check.url || String(check.name || "").match(/\b(?:GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\s+(\/[^\s;]*)/i)?.[1] || null;
    return {
      suite: suite.name,
      status: check.status,
      name: String(check.name || ""),
      detail: String(check.detail || ""),
      route: route ? String(route) : null,
      text: normalized([suite.name, check.name, check.detail, check.scenario, check.expectedResult, check.actualResult, route].filter(Boolean).join(" | ")),
    };
  }));
}

function matchParts(item, goldenCase) {
  const suites = goldenCase.match.suites.map(normalized);
  const routes = goldenCase.match.routes.map(normalized);
  const all = goldenCase.match.all.map(normalized);
  const any = goldenCase.match.any.map(normalized);
  const suite = !suites.length || suites.includes(normalized(item.suite));
  const route = !routes.length || routes.some((value) => item.text.includes(value));
  const allTerms = !all.length || all.every((value) => item.text.includes(value));
  const anyTerms = !any.length || any.some((value) => item.text.includes(value));
  const hasStructure = suites.length > 0 || routes.length > 0;
  const partialText = [...all, ...any].some((value) => item.text.includes(value));
  return { exact: suite && route && allTerms && anyTerms, structural: hasStructure && suite && route, partialText };
}

function compact(item) {
  return item ? { suite: item.suite, status: item.status, name: item.name, detail: item.detail.slice(0, 1000), route: item.route } : null;
}

function evidenceKey(item) {
  return `${item.suite}\n${item.status}\n${item.name}\n${item.detail}\n${item.route || ""}`;
}

function evaluateCase(goldenCase, evidence) {
  const failed = evidence.filter((item) => item.status === "failed");
  const skipped = evidence.filter((item) => item.status === "skipped");
  const passed = evidence.filter((item) => item.status === "passed");
  const exact = failed.find((item) => matchParts(item, goldenCase).exact);
  if (exact) return { ...goldenCase, classification: "exact", detected: true, evidenceFingerprint: sha256(evidenceKey(exact)), evidence: compact(exact) };
  const blocked = skipped.find((item) => {
    const parts = matchParts(item, goldenCase);
    return parts.exact || parts.structural || parts.partialText;
  });
  if (blocked) return { ...goldenCase, classification: "blocked", detected: false, evidenceFingerprint: sha256(evidenceKey(blocked)), evidence: compact(blocked) };
  const adjacent = failed.find((item) => {
    const parts = matchParts(item, goldenCase);
    return parts.structural || parts.partialText;
  });
  if (adjacent) return { ...goldenCase, classification: "adjacent-oracle-gap", detected: false, evidenceFingerprint: sha256(evidenceKey(adjacent)), evidence: compact(adjacent) };
  const exercised = passed.find((item) => {
    const parts = matchParts(item, goldenCase);
    return parts.structural || parts.partialText;
  });
  if (exercised) return { ...goldenCase, classification: "exercised-not-observed", detected: false, evidenceFingerprint: sha256(evidenceKey(exercised)), evidence: compact(exercised) };
  return { ...goldenCase, classification: "not-covered", detected: false, evidenceFingerprint: null, evidence: null };
}

function datasetMarkdown(evaluation) {
  const lines = [
    `# Holdout evaluation: ${evaluation.name}`,
    "",
    `- Run ID: \`${evaluation.runId}\``,
    `- Dataset: \`${evaluation.datasetId}\``,
    `- Dataset SHA-256: \`${evaluation.datasetHash}\``,
    `- Frozen execution evidence SHA-256: \`${evaluation.executionEvidenceHash}\``,
    `- Exact detections: **${evaluation.summary.exact}/${evaluation.summary.total}**`,
    `- Recall: **${(evaluation.summary.recall * 100).toFixed(1)}%**`,
    "",
    "The holdout dataset was loaded only after test generation and execution completed. It was not present in the generation workspace.",
    "",
    "| ID | Golden case | Classification | Matched execution evidence |",
    "| --- | --- | --- | --- |",
  ];
  for (const item of evaluation.cases) lines.push(`| ${markdownCell(item.id)} | ${markdownCell(item.title)} | ${item.classification} | ${markdownCell(item.evidence ? `${item.evidence.suite}: ${item.evidence.name}` : "none")} |`);
  lines.push("", "Classification meanings: `exact`, `adjacent-oracle-gap`, `blocked`, `exercised-not-observed`, and `not-covered`.", "");
  return `${lines.join("\n")}\n`;
}

function aggregateMarkdown(aggregate) {
  const lines = [
    "# QualityLab holdout evaluation summary",
    "",
    `- Run ID: \`${aggregate.runId}\``,
    `- Datasets: **${aggregate.datasets.length}**`,
    `- Exact detections: **${aggregate.summary.exact}/${aggregate.summary.total}**`,
    `- Aggregate recall: **${(aggregate.summary.recall * 100).toFixed(1)}%**`,
    `- Gate status: **${aggregate.status}**`,
    "",
    "| Dataset | Exact | Total | Recall |",
    "| --- | ---: | ---: | ---: |",
  ];
  for (const item of aggregate.datasets) lines.push(`| ${markdownCell(item.name)} | ${item.summary.exact} | ${item.summary.total} | ${(item.summary.recall * 100).toFixed(1)}% |`);
  lines.push("");
  return `${lines.join("\n")}\n`;
}

function threshold(config) {
  if (config.evaluation?.minimumRecall == null) return null;
  const value = Number(config.evaluation.minimumRecall);
  if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error("evaluation.minimumRecall must be between 0 and 100");
  return value > 1 ? value / 100 : value;
}

export async function evaluateGoldenSets({ projectDir, config, result, runContext }) {
  if (config.evaluation?.enabled === false) return { enabled: false, status: "disabled", datasets: [], summary: { total: 0, exact: 0, recall: 0 } };
  const datasets = await loadEvaluationDatasets(projectDir, config);
  if (!datasets.length) {
    if (config.evaluation?.requireDataset === true) throw new Error("No holdout evaluation datasets were found in .qualitylab/registries");
    return { enabled: false, status: "not-configured", datasets: [], summary: { total: 0, exact: 0, recall: 0 } };
  }
  const evidence = evidenceFrom(result);
  const executionEvidenceHash = sha256(result.suites || []);
  const evaluated = datasets.map((dataset) => {
    const cases = dataset.cases.map((goldenCase) => evaluateCase(goldenCase, evidence));
    const counts = cases.reduce((output, item) => ({ ...output, [item.classification]: (output[item.classification] || 0) + 1 }), {});
    const exact = counts.exact || 0;
    const matchedEvidence = new Set(cases.filter((item) => item.classification === "exact" && item.evidenceFingerprint).map((item) => item.evidenceFingerprint));
    const failedEvidence = evidence.filter((item) => item.status === "failed");
    const additionalFindings = failedEvidence.filter((item) => !matchedEvidence.has(sha256(evidenceKey(item)))).map(compact);
    const precision = dataset.exhaustive ? (failedEvidence.length ? matchedEvidence.size / failedEvidence.length : 1) : null;
    return {
      version: 1,
      runId: runContext.runId,
      evaluatedAt: new Date().toISOString(),
      datasetId: dataset.id,
      name: dataset.name,
      description: dataset.description,
      exhaustive: dataset.exhaustive,
      source: dataset.source,
      datasetHash: dataset.sourceHash,
      executionEvidenceHash,
      matchingPolicy: "deterministic-case-insensitive-substring-v1",
      summary: { total: cases.length, exact, recall: cases.length ? exact / cases.length : 0, precision, classifications: counts, additionalFindings: additionalFindings.length },
      cases,
      additionalFindings,
    };
  });
  const total = evaluated.reduce((sum, item) => sum + item.summary.total, 0);
  const exact = evaluated.reduce((sum, item) => sum + item.summary.exact, 0);
  const recall = total ? exact / total : 0;
  const minimumRecall = threshold(config);
  const gateFailed = minimumRecall != null && recall < minimumRecall;
  const aggregate = {
    version: 1,
    enabled: true,
    runId: runContext.runId,
    evaluatedAt: new Date().toISOString(),
    status: gateFailed ? "failed" : "passed",
    minimumRecall,
    executionEvidenceHash,
    summary: { total, exact, recall },
    datasets: evaluated,
  };
  const reusableRoot = path.join(projectDir, ".qualitylab", "evaluations", runContext.runId);
  await mkdir(reusableRoot, { recursive: true });
  for (const item of evaluated) {
    const relative = `evaluations/${safeId(item.datasetId, "dataset")}`;
    const markdown = datasetMarkdown(item);
    runContext.writeJson(`${relative}/evaluation.json`, item, "holdout-evaluation");
    runContext.writeText(`${relative}/evaluation.md`, markdown, "holdout-evaluation", "text/markdown");
    const directory = path.join(reusableRoot, safeId(item.datasetId, "dataset"));
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "evaluation.json"), `${JSON.stringify(item, null, 2)}\n`, "utf8");
    await writeFile(path.join(directory, "evaluation.md"), markdown, "utf8");
  }
  const summaryMarkdown = aggregateMarkdown(aggregate);
  runContext.writeJson("evaluations/evaluation-summary.json", aggregate, "holdout-evaluation-summary");
  runContext.writeText("evaluations/evaluation-summary.md", summaryMarkdown, "holdout-evaluation-summary", "text/markdown");
  await writeFile(path.join(reusableRoot, "evaluation-summary.json"), `${JSON.stringify(aggregate, null, 2)}\n`, "utf8");
  await writeFile(path.join(reusableRoot, "evaluation-summary.md"), summaryMarkdown, "utf8");
  runContext.event({ phase: "EVALUATING", level: gateFailed ? "error" : "info", event: "holdout_evaluation_finished", message: `${exact}/${total} exact golden cases detected`, data: { recall, minimumRecall, datasets: evaluated.length } });
  return aggregate;
}
