import { parseOperations } from "./discover.js";

export async function ensureOperations(ctx) {
  const { manifest, http } = ctx;
  if (Array.isArray(manifest.api?.operations) && manifest.api.operations.length) {
    return manifest.api.operations;
  }
  const url = manifest.api?.openapiUrl;
  if (!url) return [];
  const response = await http.request("GET", url);
  if (response.status >= 400) {
    throw new Error(`GET ${url} -> HTTP ${response.status}`);
  }
  const operations = parseOperations(response.json);
  manifest.api.operations = operations;
  return operations;
}
