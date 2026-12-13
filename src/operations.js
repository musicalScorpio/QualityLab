import { readFile } from "node:fs/promises";
import { parseApiDocument } from "./discover.js";
import { parseOpenApi } from "./schema.js";

const documents = new WeakMap();

export async function operationDocument(manifest, http) {
  if (!documents.has(manifest) && manifest.api?.openapiFile) {
    const file = manifest.api.openapiFile;
    const document = parseOpenApi(await readFile(file, "utf8"));
    documents.set(manifest, document ? { document, location: file } : null);
  }
  if (!documents.has(manifest) && manifest.api?.openapiUrl && http) {
    const location = manifest.api.openapiUrl;
    const response = await http.request("GET", location, { redirect: "manual" });
    const document = response.ok ? parseOpenApi(response.json) || parseOpenApi(response.text) : null;
    documents.set(manifest, document ? { document, location } : null);
  }
  return documents.get(manifest) || null;
}

export const API_DISCOVERY_PATHS = [
  "/openapi.json",
  "/swagger.json",
  "/swagger/v1/swagger.json",
  "/v3/api-docs",
  "/api-docs.json",
  "/openapi.yaml",
  "/openapi.yml",
];

function namespaceSelected(operation, apiConfig = {}) {
  const included = Array.isArray(apiConfig.includeNamespaces) ? apiConfig.includeNamespaces.filter(Boolean) : [];
  const excluded = Array.isArray(apiConfig.excludeNamespaces) ? apiConfig.excludeNamespaces.filter(Boolean) : [];
  const namespace = operation.namespace || null;
  if (included.length && (!namespace || !included.includes(namespace))) return false;
  if (namespace && excluded.includes(namespace)) return false;
  return true;
}

export function filterOperations(operations, apiConfig = {}) {
  const methods = new Set((apiConfig.includeMethods || []).map((method) => String(method).toUpperCase()));
  const excluded = new Set(apiConfig.excludePaths || []);
  return operations.filter((operation) => !excluded.has(operation.path) &&
    (!methods.size || methods.has(operation.method)) && namespaceSelected(operation, apiConfig));
}

export async function ensureOperations(ctx, { redirect } = {}) {
  const { manifest, http } = ctx;
  if (Array.isArray(manifest.api?.operations) && manifest.api.operations.length) {
    const filtered = filterOperations(manifest.api.operations, ctx.config.api);
    manifest.api.operations = filtered;
    return filtered;
  }
  const configured = manifest.api?.openapiUrl || ctx.config.api?.openapi || null;
  const extra = Array.isArray(ctx.config.api?.bestPractices?.openapiPaths) ? ctx.config.api.bestPractices.openapiPaths : [];
  const candidates = [...new Set([configured, ...extra, ...API_DISCOVERY_PATHS].filter(Boolean))];
  if (!candidates.length) return [];
  const failures = [];
  for (const candidate of candidates) {
    let response;
    try {
      response = await http.request("GET", candidate, { redirect });
    } catch (error) {
      failures.push(`${candidate}: ${error.message}`);
      continue;
    }
    if (response.status >= 400 || (redirect === "manual" && response.status >= 300)) {
      failures.push(`${candidate}: HTTP ${response.status}`);
      continue;
    }
    const document = parseOpenApi(response.json) || parseOpenApi(response.text);
    const discovered = parseApiDocument(document || response.json, ctx.config.api?.discovery || "auto");
    const operations = filterOperations(discovered, ctx.config.api);
    if (!operations.length) {
      failures.push(`${candidate}: no operations`);
      continue;
    }
    manifest.api.openapiUrl = response.url || candidate;
    manifest.api.operations = operations;
    if (document) documents.set(manifest, { document, location: manifest.api.openapiUrl });
    return operations;
  }
  throw new Error(`No usable API discovery document found; tried ${failures.join("; ")}`);
}
