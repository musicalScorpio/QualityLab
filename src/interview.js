import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseApiDocument } from "./discover.js";
import { extractRequirementRecords } from "./intelligence.js";

const REQUIREMENT_DIRECTORY = path.join("docs", "qualitylab-requirements");
const TEXT_EXTENSIONS = new Set([".md", ".txt", ".feature", ".json", ".yaml", ".yml"]);

function urlsInLine(line) {
  return [...line.matchAll(/https?:\/\/[^\s)<>{}\]]+/gi)].map((match) => match[0].replace(/[.,;]+$/, ""));
}

function addSuggestion(suggestions, type, url) {
  if (!url || suggestions[type].includes(url)) return;
  suggestions[type].push(url);
  if (["openapi", "swagger"].includes(type)) {
    try {
      const origin = new URL(url).origin;
      if (!suggestions.apiBase.includes(origin)) suggestions.apiBase.push(origin);
    } catch {
      // URL validity is reported by the interactive validator.
    }
  }
}

function classifyUrl(line, url, suggestions) {
  const label = line.toLowerCase();
  if (/openapi|api definition|api-docs|swagger json/.test(label) || /(?:openapi|api-docs|swagger\.json)/i.test(url)) addSuggestion(suggestions, "openapi", url);
  else if (/swagger|redoc|api documentation|api reference/.test(label)) addSuggestion(suggestions, "swagger", url);
  else if (/rest api|api base|api endpoint/.test(label)) addSuggestion(suggestions, "apiBase", url);
  else if (/web application|website|web ui|browser application|test target/.test(label)) addSuggestion(suggestions, "web", url);
}

export async function inspectRequirementEvidence(projectDir) {
  const root = path.resolve(projectDir);
  const directory = path.join(root, REQUIREMENT_DIRECTORY);
  let entries = [];
  try { entries = await readdir(directory, { withFileTypes: true }); } catch { /* no imported requirements */ }
  const files = entries.filter((entry) => entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => path.join(directory, entry.name))
    .sort();
  const stories = new Map();
  const criteria = new Map();
  const suggestions = { web: [], apiBase: [], swagger: [], openapi: [] };
  const authentication = { detected: false, signals: [], roles: [], loginPaths: [] };
  for (const file of files) {
    let text;
    try { text = await readFile(file, "utf8"); } catch { continue; }
    const relative = path.relative(root, file).split(path.sep).join("/");
    const extracted = extractRequirementRecords(text, relative);
    for (const item of extracted.userStories) stories.set(item.id, item);
    for (const item of extracted.acceptanceCriteria) criteria.set(item.id, item);
    const authMatches = text.match(/\b(?:authenticat(?:e|ed|ion)|authoriz(?:e|ed|ation)|log[ -]?in|sign[ -]?in|session|password|account|role|permission)\b/gi) || [];
    if (authMatches.length) {
      authentication.detected = true;
      authentication.signals.push(`${relative}: ${[...new Set(authMatches.map((item) => item.toLowerCase()))].slice(0, 8).join(", ")}`);
    }
    for (const match of text.matchAll(/\b(?:as an?|role[: ]+)\s*(administrator|admin|customer|user|support|agent|manager|owner|staff|editor|viewer)\b/gi)) {
      authentication.roles.push(match[1].toLowerCase() === "administrator" ? "admin" : match[1].toLowerCase());
    }
    for (const match of text.matchAll(/(?:^|[\s`"'(])(\/(?:[a-z0-9_-]+\/)*(?:auth\/login|login|signin|sign-in))(?:[\s`"')]|$)/gim)) authentication.loginPaths.push(match[1]);
    for (const line of text.split(/\r?\n/)) {
      if (line.includes("|")) continue;
      for (const url of urlsInLine(line)) classifyUrl(line, url, suggestions);
    }
  }
  return {
    files: files.map((file) => path.relative(root, file).split(path.sep).join("/")),
    userStories: stories.size,
    acceptanceCriteria: criteria.size,
    suggestions,
    authentication: { ...authentication, signals: [...new Set(authentication.signals)], roles: [...new Set(authentication.roles)], loginPaths: [...new Set(authentication.loginPaths)] },
  };
}

export function normalizeHttpUrl(value, label) {
  let parsed;
  try { parsed = new URL(String(value).trim()); } catch { throw new Error(`${label} must be an absolute URL`); }
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error(`${label} must use http or https`);
  // Preserve flag-style query keys such as `?api-docs.json`; URLSearchParams
  // serializes them as `api-docs.json=`, which can change endpoint behavior.
  const keptQuery = parsed.search.slice(1).split("&").filter(Boolean).filter((part) => {
    const key = part.split("=", 1)[0];
    try { return decodeURIComponent(key) !== "utm_source"; } catch { return key !== "utm_source"; }
  });
  parsed.search = keptQuery.length ? `?${keptQuery.join("&")}` : "";
  return parsed.toString();
}

export function looksLikeApiDocumentationUrl(value) {
  try {
    const url = new URL(String(value));
    return /(?:^|\/)(?:swagger(?:-ui)?|api\/documentation|api-docs|openapi|docs)(?:\/|$)/i.test(url.pathname)
      || /(?:^|[?&])(?:api-docs|swagger|openapi)(?:\.|=|&|$)/i.test(url.search);
  } catch {
    return false;
  }
}

export async function inspectOpenApi(url, { fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const target = normalizeHttpUrl(url, "OpenAPI URL");
  const response = await fetchImpl(target, { headers: { accept: "application/json, application/yaml, text/yaml" }, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`OpenAPI request returned HTTP ${response.status}`);
  const text = await response.text();
  let document;
  try { document = JSON.parse(text); } catch { throw new Error("OpenAPI endpoint did not return JSON"); }
  if ((!document.openapi && !document.swagger) || !document.paths || typeof document.paths !== "object") throw new Error("Document is not an OpenAPI 3.x or Swagger 2.x contract");
  const operations = parseApiDocument(document, "auto");
  const loginCandidates = [];
  for (const [operationPath, pathItem] of Object.entries(document.paths || {})) {
    for (const method of ["post", "put", "patch"]) {
      const operation = pathItem?.[method];
      if (!operation || !/(?:auth|login|sign.?in|token|session)/i.test(`${operationPath} ${operation.operationId || ""} ${operation.summary || ""}`)) continue;
      const schema = operation.requestBody?.content?.["application/json"]?.schema || null;
      const resolvedSchema = schema?.$ref?.startsWith("#/components/schemas/")
        ? document.components?.schemas?.[schema.$ref.split("/").at(-1)] || schema
        : schema;
      const fields = Object.keys(resolvedSchema?.properties || {});
      const passwordField = fields.find((field) => /password|passcode|secret/i.test(field));
      if (!passwordField && !/(?:login|sign.?in)/i.test(`${operationPath} ${operation.operationId || ""} ${operation.summary || ""}`)) continue;
      const responseSchemas = Object.values(operation.responses || {}).flatMap((response) => Object.values(response?.content || {}).map((media) => media?.schema).filter(Boolean));
      const responseFields = responseSchemas.flatMap((responseSchema) => {
        const resolved = responseSchema?.$ref?.startsWith("#/components/schemas/") ? document.components?.schemas?.[responseSchema.$ref.split("/").at(-1)] : responseSchema;
        return Object.keys(resolved?.properties || {});
      });
      loginCandidates.push({
        method: method.toUpperCase(),
        path: operationPath,
        userField: fields.find((field) => /^(?:email|username|user|login)$/i.test(field)) || "email",
        passwordField: passwordField || "password",
        tokenPath: responseFields.find((field) => /^(?:access_token|accessToken|token|jwt)$/i.test(field)) || "access_token",
      });
    }
  }
  const securitySchemes = Object.keys(document.components?.securitySchemes || {});
  return {
    url: target,
    title: document.info?.title || null,
    version: document.info?.version || null,
    specification: document.openapi ? `OpenAPI ${document.openapi}` : `Swagger ${document.swagger}`,
    operations: operations.length,
    authentication: {
      detected: Boolean(loginCandidates.length || securitySchemes.length || document.security?.length),
      loginCandidates: loginCandidates.sort((left, right) => Number(/login|sign.?in/i.test(right.path)) - Number(/login|sign.?in/i.test(left.path))),
      securitySchemes,
    },
  };
}

export function documentationLocation(value, apiBaseURL) {
  const url = new URL(normalizeHttpUrl(value, "Swagger UI URL"));
  if (apiBaseURL && url.origin === new URL(apiBaseURL).origin) return `${url.pathname}${url.search}`;
  return url.toString();
}
