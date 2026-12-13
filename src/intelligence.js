import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { sha256 } from "./tools/hash.js";

const IGNORED = new Set([".git", ".idea", ".next", ".qualitylab", ".venv", "build", "coverage", "dist", "node_modules", "venv", "__pycache__", "qualitylab-artifacts"]);
const TEXT_EXTENSIONS = new Set([".js", ".jsx", ".ts", ".tsx", ".py", ".go", ".rs", ".java", ".kt", ".rb", ".php", ".md", ".feature", ".txt", ".json", ".toml", ".yaml", ".yml", ".sql"]);
const AI_MARKERS = ["openai", "anthropic", "bedrock", "langchain", "llamaindex", "ollama", "generative-ai", "vertexai", "model.generate", "chat.completions"];
const ROLE_PATTERN = /\b(admin|administrator|owner|manager|agent|viewer|member|user|guest|moderator|support)\b/gi;

async function walk(directory, depth = 0, output = []) {
  if (depth > 8 || output.length >= 5000) return output;
  let entries = [];
  try { entries = await readdir(directory, { withFileTypes: true }); } catch { return output; }
  for (const entry of entries) {
    if (IGNORED.has(entry.name.toLowerCase())) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(full, depth + 1, output);
    else if (entry.isFile()) output.push(full);
    if (output.length >= 5000) break;
  }
  return output;
}

async function safeText(file) {
  try {
    if ((await stat(file)).size > 1_000_000) return "";
    return await readFile(file, "utf8");
  } catch { return ""; }
}

function unique(values) {
  return [...new Set(values.filter(Boolean))].sort();
}

function classify(files, root) {
  const relative = files.map((file) => path.relative(root, file));
  return {
    source: relative.filter((file) => /\.(jsx?|tsx?|py|go|rs|java|kt|rb|php)$/.test(file)),
    tests: relative.filter((file) => /(^|\/)(test|tests|spec|e2e)(\/|_|\.)/i.test(file)),
    migrations: relative.filter((file) => /(migration|migrations|alembic|prisma).*(\.sql|\.py|\.js|\.ts)$/i.test(file)),
    requirements: relative.filter((file) => /(readme|prd|requirements|specification|acceptance|adr)/i.test(file)),
    infrastructure: relative.filter((file) => /(dockerfile|compose|terraform|\.tf$|kubernetes|helm|cloudformation)/i.test(file)),
  };
}

function cells(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((value) => value.trim());
}

function normalizedHeading(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function stableCriterionId(description) {
  return `AC-GWT-${sha256(description).slice(0, 12).toUpperCase()}`;
}

export function extractRequirementRecords(text, file) {
  const userStories = [];
  const acceptanceCriteria = [];
  for (const match of text.matchAll(/^\s*(US-\d{3,}):\s*(.+)$/gmi)) {
    userStories.push({ id: match[1].toUpperCase(), title: match[2].trim(), file });
  }
  for (const match of text.matchAll(/^\s*[-*]?\s*(AC-\d{3,}(?:\.\d{2,})?):\s*(.+)$/gmi)) {
    acceptanceCriteria.push({ id: match[1].toUpperCase(), description: match[2].trim(), file });
  }

  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length - 2; index += 1) {
    if (!lines[index].includes("|") || !/^\s*\|?\s*:?-{3,}/.test(lines[index + 1])) continue;
    const headings = cells(lines[index]).map(normalizedHeading);
    const idIndex = headings.findIndex((heading) => heading === "id" || heading.endsWith(" id"));
    const descriptionIndex = headings.findIndex((heading) => ["acceptance criteria", "acceptance criterion", "scenario", "functional requirement", "requirement", "user story", "description"].includes(heading));
    if (idIndex < 0 || descriptionIndex < 0) continue;
    const acceptanceTable = /acceptance|scenario/.test(headings[descriptionIndex]);
    for (let row = index + 2; row < lines.length && lines[row].includes("|"); row += 1) {
      const values = cells(lines[row]);
      const id = values[idIndex]?.replaceAll("`", "").trim().toUpperCase();
      const description = values[descriptionIndex]?.trim();
      if (!/^[A-Z][A-Z0-9_.-]*\d[A-Z0-9_.-]*$/.test(id || "") || !description) continue;
      if (acceptanceTable) acceptanceCriteria.push({ id, description, file });
      else userStories.push({ id, title: description, file });
    }
  }

  for (const match of text.matchAll(/^\s*[-*]\s*(Given\s+.+?\bwhen\b.+?\bthen\b.+)$/gmi)) {
    const description = match[1].trim();
    acceptanceCriteria.push({ id: stableCriterionId(description), description, file });
  }
  for (const match of text.matchAll(/^\s*Scenario(?: Outline)?:\s*(.+)\n((?:\s+(?:Given|When|Then|And|But)\s+.+\n?)+)/gmi)) {
    const description = `${match[1].trim()}: ${match[2].trim().replace(/\s*\n\s*/g, " ")}`;
    acceptanceCriteria.push({ id: stableCriterionId(description), description, file });
  }

  return {
    userStories: [...new Map(userStories.map((item) => [item.id, item])).values()],
    acceptanceCriteria: [...new Map(acceptanceCriteria.map((item) => [item.id, item])).values()],
  };
}

export async function buildApplicationModel(projectDir, manifest) {
  const root = path.resolve(projectDir);
  const files = await walk(root);
  const groups = classify(files, root);
  const roles = [];
  const aiMarkers = [];
  const externalServices = [];
  const businessTerms = new Map();
  const userStories = new Map();
  const acceptanceCriteria = new Map();
  for (const file of files) {
    if (!TEXT_EXTENSIONS.has(path.extname(file).toLowerCase())) continue;
    const text = await safeText(file);
    if (!text) continue;
    for (const match of text.matchAll(ROLE_PATTERN)) roles.push(match[1].toLowerCase());
    const lower = text.toLowerCase();
    for (const marker of AI_MARKERS) if (lower.includes(marker)) aiMarkers.push(marker);
    for (const match of text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
      if (!/^(localhost|127\.0\.0\.1)$/.test(match[1])) externalServices.push(match[1]);
    }
    for (const match of text.matchAll(/\b(class|interface|model|table)\s+([A-Z][A-Za-z0-9_]{2,})/g)) {
      businessTerms.set(match[2], (businessTerms.get(match[2]) || 0) + 1);
    }
    const relativeFile = path.relative(root, file);
    if (groups.requirements.includes(relativeFile)) {
      const extracted = extractRequirementRecords(text, relativeFile);
      for (const item of extracted.userStories) {
        const existing = userStories.get(item.id);
        if (!existing || item.file.startsWith("docs/qualitylab-requirements/")) userStories.set(item.id, item);
      }
      for (const item of extracted.acceptanceCriteria) {
        const existing = acceptanceCriteria.get(item.id);
        if (!existing || item.file.startsWith("docs/qualitylab-requirements/")) acceptanceCriteria.set(item.id, item);
      }
    }
  }

  const risks = [];
  if (roles.length) risks.push({ id: "RISK-AUTHZ", category: "authorization", reason: "Role-related source markers detected", priority: "high" });
  if (manifest.declaredSurfaces?.includes("rest_api") || manifest.surfaces.includes("rest_api")) {
    risks.push({ id: "RISK-API", category: "api", reason: "Public API surface detected", priority: "high" });
  }
  if (groups.migrations.length) risks.push({ id: "RISK-DATA", category: "data-integrity", reason: "Database migrations detected", priority: "high" });
  if (aiMarkers.length) risks.push({ id: "RISK-AI", category: "ai-evaluation", reason: "AI integration markers detected", priority: "high" });
  if (externalServices.length) risks.push({ id: "RISK-DEPENDENCY", category: "reliability", reason: "External services detected", priority: "medium" });

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    project: { name: manifest.name, root, language: manifest.language },
    surfaces: manifest.surfaces,
    sourceInventory: {
      filesScanned: files.length,
      sourceFiles: groups.source.length,
      testFiles: groups.tests.length,
      migrationFiles: groups.migrations,
      requirementFiles: groups.requirements,
      infrastructureFiles: groups.infrastructure,
    },
    web: manifest.web,
    api: manifest.api,
    authentication: manifest.authentication || { configured: false, authenticated: false, method: "none" },
    roles: unique(roles),
    entities: [...businessTerms.entries()].sort((a, b) => b[1] - a[1]).slice(0, 100).map(([name, references]) => ({ name, references })),
    externalServices: unique(externalServices),
    ai: { detected: aiMarkers.length > 0, markers: unique(aiMarkers) },
    requirements: {
      files: groups.requirements,
      userStories: [...userStories.values()].slice(0, 1000),
      acceptanceCriteria: [...acceptanceCriteria.values()].slice(0, 5000),
    },
    risks,
    assumptions: [
      "Discovered routes and operations must be verified at runtime.",
      "Destructive testing requires an isolated, explicitly authorized target.",
    ],
    gaps: [
      ...(manifest.web?.screens?.length ? [] : ["No UI screen inventory was discovered."]),
      ...(manifest.api?.operations?.length || manifest.api?.openapiUrl ? [] : ["No API operation inventory was discovered."]),
    ],
  };
}
