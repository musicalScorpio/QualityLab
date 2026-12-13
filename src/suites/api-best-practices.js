import { readFile } from "node:fs/promises";
import { parseApiDocument } from "../discover.js";
import { API_DISCOVERY_PATHS, ensureOperations } from "../operations.js";
import { parseOpenApi } from "../schema.js";
import { fail, ok, skip } from "./helpers.js";
import { pathFor, queryFor } from "./api.js";

export const OPENAPI_PATHS = API_DISCOVERY_PATHS;

export const DOCUMENTATION_PATHS = [
  "/docs",
  "/swagger",
  "/swagger-ui",
  "/swagger-ui.html",
  "/api-docs",
  "/redoc",
  "/reference",
];

const PAGE_NUMBER_NAMES = new Set(["page", "page_number", "pagenumber", "offset", "skip", "$skip", "start"]);
const OFFSET_NAMES = new Set(["offset", "skip", "$skip", "start"]);
const PAGE_SIZE_NAMES = new Set(["limit", "page_size", "pagesize", "per_page", "perpage", "size", "take", "$top", "max_results", "maxresults"]);
const CURSOR_NAMES = new Set(["cursor", "after", "before", "continuation_token", "continuationtoken", "page_token", "pagetoken"]);
const COLLECTION_WORDS = /\b(list|search|browse|collection|feed|all)\b/i;
const COLLECTION_KEYS = ["items", "data", "results", "records", "content", "values"];
const PAGINATION_META_KEYS = ["next", "next_page", "nextpage", "cursor", "next_cursor", "nextcursor", "total", "total_count", "totalcount", "page", "page_count", "pagecount", "has_more", "hasmore"];

function normalizedName(name) {
  return String(name || "").replace(/[-.]/g, "_").toLowerCase();
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function specDocumentFrom(responseValue) {
  const document = parseOpenApi(responseValue?.json) || parseOpenApi(responseValue?.text);
  return document?.paths && typeof document.paths === "object" ? document : null;
}

function isDocumentationUi(responseValue) {
  if (!responseValue || responseValue.status >= 400) return false;
  const contentType = String(responseValue.headers?.["content-type"] || "").toLowerCase();
  const text = String(responseValue.text || "");
  return (contentType.includes("text/html") || /<html/i.test(text))
    && /(swagger-ui|swagger ui|redoc|rapidoc|openapi explorer|api reference)/i.test(text);
}

function responseSchemaIsCollection(schema) {
  if (!schema || typeof schema !== "object") return false;
  if (schema.type === "array") return true;
  return COLLECTION_KEYS.some((key) => schema.properties?.[key]?.type === "array");
}

export function paginationParameters(operation) {
  const query = (operation.parameters || []).filter((parameter) => parameter.in === "query" && parameter.name);
  const page = query.find((parameter) => PAGE_NUMBER_NAMES.has(normalizedName(parameter.name))) || null;
  const size = query.find((parameter) => PAGE_SIZE_NAMES.has(normalizedName(parameter.name))) || null;
  const cursor = query.find((parameter) => CURSOR_NAMES.has(normalizedName(parameter.name))) || null;
  return { page, size, cursor, all: query.filter((parameter) => page === parameter || size === parameter || cursor === parameter) };
}

export function isCollectionOperation(operation) {
  if (operation.method !== "GET") return false;
  if (paginationParameters(operation).all.length) return true;
  if (responseSchemaIsCollection(operation.responseSchema)) return true;
  const description = `${operation.operationId || ""} ${operation.summary || ""}`.replace(/([a-z])([A-Z])/g, "$1 $2");
  return COLLECTION_WORDS.test(description);
}

function collectionItems(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return null;
  for (const key of COLLECTION_KEYS) if (Array.isArray(value[key])) return value[key];
  return null;
}

function hasPaginationMetadata(responseValue) {
  const headers = responseValue.headers || {};
  if (["link", "x-total-count", "x-total-pages", "x-next-page", "x-page", "content-range"].some((name) => headers[name] != null)) return true;
  const roots = [responseValue.json, responseValue.json?.meta, responseValue.json?.pagination].filter((value) => value && typeof value === "object");
  return roots.some((value) => Object.keys(value).some((key) => PAGINATION_META_KEYS.includes(normalizedName(key))));
}

function jsonContentType(responseValue) {
  const contentType = String(responseValue.headers?.["content-type"] || "").toLowerCase();
  return contentType.includes("application/json") || contentType.includes("+json");
}

function documentedError(operation) {
  return (operation.responseStatuses || []).some((status) => /^4\d\d$/.test(String(status)) || /^4xx$/i.test(String(status)) || String(status).toLowerCase() === "default");
}

function checkMetadata(name, severity, route, scenario, expectedResult, actualResult) {
  return { name, severity, route, scenario, expectedResult, actualResult };
}

async function loadLocalSpec(file) {
  if (!file) return null;
  try {
    const text = await readFile(file, "utf8");
    try { return specDocumentFrom({ json: JSON.parse(text), text }); } catch { return specDocumentFrom({ text }); }
  } catch {
    return null;
  }
}

async function findSpec(ctx, candidates) {
  const local = await loadLocalSpec(ctx.manifest.api?.openapiFile);
  if (local) return { document: local, location: ctx.manifest.api.openapiFile, response: null };
  for (const candidate of candidates) {
    try {
      const result = await ctx.http.request("GET", candidate, { timeoutMs: ctx.config.api?.timeoutMs });
      if (result.status >= 400) continue;
      const document = specDocumentFrom(result);
      if (document) return { document, location: result.url || candidate, response: result };
    } catch {
      // Missing conventional documentation paths are recorded by one aggregate check.
    }
  }
  return null;
}

async function findDocumentationUi(ctx, candidates) {
  for (const candidate of candidates) {
    try {
      const result = await ctx.http.request("GET", candidate, { timeoutMs: ctx.config.api?.timeoutMs });
      if (isDocumentationUi(result)) return { location: result.url || candidate, response: result };
    } catch {
      // Continue through all configured and conventional documentation locations.
    }
  }
  return null;
}

function versionDeclared(document, operations, baseURL) {
  if (document?.info?.version && String(document.info.version).trim()) return `OpenAPI info.version=${document.info.version}`;
  const versionedPath = operations.find((operation) => /(?:^|\/)v\d+(?:\/|$)/i.test(operation.path));
  if (versionedPath) return `versioned route ${versionedPath.path}`;
  try {
    if (/(?:^|\/)v\d+(?:\/|$)/i.test(new URL(baseURL).pathname)) return `versioned base URL ${baseURL}`;
  } catch {
    // Invalid or missing base URLs are handled by API target validation.
  }
  return null;
}

function operationQualityChecks(operations, settings) {
  const checks = [];
  if (!operations.length) return checks;
  if (settings.requireOperationIds !== false) {
    const missing = operations.filter((operation) => !operation.operationId);
    const duplicateIds = Object.entries(operations.reduce((counts, operation) => {
      if (operation.operationId) counts[operation.operationId] = (counts[operation.operationId] || 0) + 1;
      return counts;
    }, {})).filter(([, count]) => count > 1).map(([id]) => id);
    if (missing.length || duplicateIds.length) {
      checks.push(fail("OpenAPI operation identifiers", `${missing.length} operation(s) lack operationId; ${duplicateIds.length} duplicate operationId value(s): ${duplicateIds.join(", ") || "none"}`, checkMetadata(
        "OpenAPI operation identifiers", "low", null,
        "Inspect every operation in the API contract for a stable, unique operationId.",
        "Every operation declares a unique operationId for generated clients, tracing, and test identity.",
        `${missing.length} missing and ${duplicateIds.length} duplicate operation identifiers were found.`,
      )));
    } else {
      checks.push(ok("OpenAPI operation identifiers", `${operations.length} operations have unique operationId values`));
    }
  }
  if (settings.requireErrorResponses !== false) {
    const missing = operations.filter((operation) => !documentedError(operation));
    if (missing.length) {
      checks.push(fail("Documented API error responses", `${missing.length}/${operations.length} operation(s) do not document a 4xx or default error response`, checkMetadata(
        "Documented API error responses", "medium", null,
        "Inspect the response contract for every discovered REST operation.",
        "Every operation documents at least one client-error response or a reusable default error schema.",
        `${missing.length} operations have no documented client-error response.`,
      )));
    } else {
      checks.push(ok("Documented API error responses", `${operations.length} operations document client-error behavior`));
    }
  }
  return checks;
}

function continuationQuery(pagination, query, first, items) {
  if (!items?.length) return null;
  const roots = [first.json?.pagination, first.json?.meta, first.json];
  if (pagination.cursor) {
    const cursor = roots.map((root) => root?.next_cursor ?? root?.nextCursor ?? root?.continuation_token ?? root?.next_page_token)
      .find((value) => typeof value === "string" && value.length);
    return cursor ? { ...query, [pagination.cursor.name]: cursor } : null;
  }
  if (!pagination.page || !pagination.size) return null;
  const total = Number(first.headers?.["x-total-count"] ?? roots.find((root) => root?.total != null)?.total);
  const hasNext = roots.some((root) => root?.has_more === true || root?.hasMore === true || root?.next_page != null);
  if (!hasNext && !(total > items.length)) return null;
  const key = pagination.page.name;
  return { ...query, [key]: Number(query[key]) + (OFFSET_NAMES.has(normalizedName(key)) ? items.length : 1) };
}

async function verifyNextPage(ctx, operation, query, firstItems) {
  const name = `Pagination advances GET ${operation.path}`;
  const metadata = { route: operation.path, severity: "medium" };
  try {
    const next = await ctx.http.request("GET", pathFor(operation), { query, timeoutMs: ctx.config.api?.timeoutMs });
    if (next.status >= 400) return fail(name, `The advertised continuation returned HTTP ${next.status}`, metadata);
    const nextItems = collectionItems(next.json);
    if (!nextItems?.length) return fail(name, "The API advertised more results but returned no collection items", metadata);
    const identifier = (item) => item?.id ?? item?.uuid;
    const previousIds = new Set(firstItems.map(identifier).filter((value) => value != null));
    const repeated = nextItems.some((item) => previousIds.has(identifier(item)));
    return repeated
      ? fail(name, "The next page repeated a record ID from the previous page", metadata)
      : ok(name, previousIds.size ? "The next page returned a distinct set of record IDs" : "The continuation returned records");
  } catch (error) {
    return fail(name, error.message, metadata);
  }
}

async function liveCollectionChecks(ctx, operation, settings) {
  const checks = [];
  const pagination = paginationParameters(operation);
  const operationName = `GET ${operation.path}`;
  if (!pagination.all.length) {
    checks.push(fail(`Pagination contract ${operationName}`, "Collection operation has no page, page-size, offset, or cursor query parameter", checkMetadata(
      `Pagination contract ${operationName}`, "medium", operation.path,
      `Inspect and call the collection endpoint ${operation.path}.`,
      "The collection exposes bounded page/limit, offset/limit, or cursor pagination in its API contract.",
      "No recognized pagination parameters were declared.",
    )));
    return checks;
  }
  checks.push(ok(`Pagination contract ${operationName}`, `Parameters: ${pagination.all.map((parameter) => parameter.name).join(", ")}`));

  const query = queryFor(operation);
  if (pagination.page) query[pagination.page.name] = pagination.page.schema?.minimum ?? pagination.page.schema?.default
    ?? (OFFSET_NAMES.has(normalizedName(pagination.page.name)) ? 0 : 1);
  const pageSize = Math.max(1, pagination.size?.schema?.minimum ?? 1);
  if (pagination.size) query[pagination.size.name] = pageSize;
  if (pagination.cursor && !pagination.cursor.required) delete query[pagination.cursor.name];
  let first;
  try {
    first = await ctx.http.request("GET", pathFor(operation), { query, timeoutMs: ctx.config.api?.timeoutMs });
  } catch (error) {
    checks.push(fail(`Pagination execution ${operationName}`, error.message, { severity: "medium", route: operation.path }));
    return checks;
  }
  if ([401, 403].includes(first.status)) {
    checks.push(skip(`Pagination execution ${operationName}`, `HTTP ${first.status}; provide authorized API credentials to validate live pagination`));
    return checks;
  }
  if (first.status >= 400) {
    checks.push(fail(`Pagination execution ${operationName}`, `Page-size request returned HTTP ${first.status}`, { severity: "medium", route: operation.path }));
    return checks;
  }
  if (!jsonContentType(first)) {
    checks.push(fail(`JSON media type ${operationName}`, `Expected a JSON media type but received ${first.headers?.["content-type"] || "no Content-Type header"}`, { severity: "medium", route: operation.path }));
  } else {
    checks.push(ok(`JSON media type ${operationName}`, first.headers["content-type"]));
  }
  const items = collectionItems(first.json);
  if (pagination.size && items && items.length > pageSize) {
    checks.push(fail(`Page-size enforcement ${operationName}`, `Requested ${pagination.size.name}=${pageSize} but received ${items.length} collection items`, { severity: "medium", route: operation.path }));
  } else {
    checks.push(ok(`Page-size enforcement ${operationName}`, pagination.size && items ? `Requested ${pageSize} and received ${items.length}` : "No testable page-size parameter or count"));
  }
  if (settings.requirePaginationMetadata !== false && !hasPaginationMetadata(first)) {
    checks.push(fail(`Pagination metadata ${operationName}`, "Response has no Link, total/count, next-page, cursor, or pagination metadata", checkMetadata(
      `Pagination metadata ${operationName}`, "medium", operation.path,
      `Request one item from ${operation.path} using its documented pagination parameters.`,
      "The response exposes navigation or total-count metadata so clients can traverse the collection safely.",
      "No pagination metadata was found in response headers or the JSON body.",
    )));
  } else {
    checks.push(ok(`Pagination metadata ${operationName}`, "Pagination navigation/count metadata is present"));
  }
  const continuation = continuationQuery(pagination, query, first, items);
  if (continuation) checks.push(await verifyNextPage(ctx, operation, continuation, items));

  if (pagination.size) {
    const maximum = Number(settings.maximumPageSize) > 0 ? Number(settings.maximumPageSize) : 100;
    const oversizedQuery = { ...query, [pagination.size.name]: maximum + 1 };
    try {
      const oversized = await ctx.http.request("GET", pathFor(operation), { query: oversizedQuery, timeoutMs: ctx.config.api?.timeoutMs });
      const oversizedItems = collectionItems(oversized.json);
      if (oversized.status >= 500) {
        checks.push(fail(`Maximum page size ${operationName}`, `Oversized page request returned HTTP ${oversized.status}`, { severity: "high", route: operation.path }));
      } else if (oversized.status < 400 && oversizedItems && oversizedItems.length > maximum) {
        checks.push(fail(`Maximum page size ${operationName}`, `Configured maximum is ${maximum}, but the endpoint returned ${oversizedItems.length} items`, { severity: "medium", route: operation.path }));
      } else {
        checks.push(ok(`Maximum page size ${operationName}`, oversized.status >= 400 ? `HTTP ${oversized.status}; oversized value rejected` : `HTTP ${oversized.status}; response is capped at ${maximum} or fewer items`));
      }
    } catch (error) {
      checks.push(fail(`Maximum page size ${operationName}`, error.message, { severity: "medium", route: operation.path }));
    }
  }

  const invalidParameter = pagination.page || pagination.size;
  if (invalidParameter) {
    const invalidQuery = { ...query, [invalidParameter.name]: -1 };
    try {
      const invalid = await ctx.http.request("GET", pathFor(operation), { query: invalidQuery, timeoutMs: ctx.config.api?.timeoutMs });
      if (invalid.status >= 500) checks.push(fail(`Invalid pagination ${operationName}`, `Negative ${invalidParameter.name} returned HTTP ${invalid.status}`, { severity: "high", route: operation.path }));
      else checks.push(ok(`Invalid pagination ${operationName}`, `HTTP ${invalid.status}; invalid value was rejected or normalized without a server error`));
    } catch (error) {
      checks.push(fail(`Invalid pagination ${operationName}`, error.message, { severity: "medium", route: operation.path }));
    }
  }
  return checks;
}

export async function apiBestPracticesSuite(ctx) {
  if (!ctx.manifest.surfaces.includes("rest_api")) return [skip("REST API best-practices surface", "rest_api is not declared")];
  if (!ctx.http.baseURL && !ctx.manifest.api?.openapiUrl && !ctx.manifest.api?.openapiFile) return [fail("REST API best-practices target", "api.baseURL or an OpenAPI document is required")];

  const settings = ctx.config.api?.bestPractices || {};
  const checks = [];
  const specCandidates = unique([ctx.manifest.api?.openapiUrl, ctx.config.api?.openapi, ...(settings.openapiPaths || []), ...OPENAPI_PATHS]);
  const spec = await findSpec(ctx, specCandidates);
  if (spec) {
    checks.push(ok("OpenAPI/Swagger specification", `Machine-readable API contract found at ${spec.location}`));
  } else if (settings.requireOpenApi !== false) {
    checks.push(fail("OpenAPI/Swagger specification", `No valid OpenAPI/Swagger document found; checked ${specCandidates.join(", ")}`, checkMetadata(
      "OpenAPI/Swagger specification", "medium", specCandidates[0] || "/openapi.json",
      "Request the configured and conventional OpenAPI/Swagger document endpoints.",
      "At least one endpoint returns a valid machine-readable OpenAPI 3.x or Swagger 2.x document.",
      "No valid OpenAPI or Swagger document was available.",
    )));
  } else {
    checks.push(skip("OpenAPI/Swagger specification", "api.bestPractices.requireOpenApi is disabled"));
  }

  const uiCandidates = unique([...(settings.documentationPaths || []), ...DOCUMENTATION_PATHS]);
  const docsUi = await findDocumentationUi(ctx, uiCandidates);
  if (docsUi) {
    checks.push(ok("Interactive API documentation", `Swagger UI, ReDoc, or equivalent found at ${docsUi.location}`));
  } else if (settings.requireDocumentationUi !== false) {
    checks.push(fail("Interactive API documentation", `No Swagger UI, ReDoc, or equivalent found; checked ${uiCandidates.join(", ")}`, checkMetadata(
      "Interactive API documentation", "low", uiCandidates[0] || "/docs",
      "Request the configured and conventional interactive REST API documentation endpoints.",
      "A discoverable Swagger UI, ReDoc, or equivalent API reference is available.",
      "No interactive API documentation endpoint was detected.",
    )));
  } else {
    checks.push(skip("Interactive API documentation", "api.bestPractices.requireDocumentationUi is disabled"));
  }

  let operations = Array.isArray(ctx.manifest.api?.operations) ? ctx.manifest.api.operations : [];
  if (!operations.length && spec?.document) operations = parseApiDocument(spec.document, ctx.config.api?.discovery || "auto");
  if (!operations.length) {
    try { operations = await ensureOperations(ctx); } catch (error) { checks.push(fail("REST operation inventory", error.message, { severity: "medium" })); }
  }
  if (!operations.length) {
    checks.push(fail("REST operation inventory", "No REST operations were available for best-practices analysis", { severity: "medium" }));
  } else {
    checks.push(ok("REST operation inventory", `${operations.length} operation(s) analyzed`));
    checks.push(...operationQualityChecks(operations, settings));
  }

  if (settings.requireVersioning !== false) {
    const version = versionDeclared(spec?.document, operations, ctx.config.api?.baseURL || ctx.manifest.api?.baseURL);
    if (version) checks.push(ok("API version declaration", version));
    else checks.push(fail("API version declaration", "No OpenAPI info.version, versioned base URL, or versioned route was found", { severity: "low" }));
  }

  const collections = operations.filter(isCollectionOperation);
  if (!collections.length) {
    checks.push(ok("Collection pagination inventory", "No collection operation was identified; pagination is not applicable"));
  } else {
    const maximum = Number(settings.maxCollectionOperations);
    const selected = collections.slice(0, maximum > 0 ? maximum : collections.length);
    checks.push(ok("Collection pagination inventory", `${selected.length}/${collections.length} collection operation(s) selected`));
    for (const operation of selected) checks.push(...await liveCollectionChecks(ctx, operation, settings));
  }

  try {
    const missingPath = `/__qualitylab_missing_${Date.now()}`;
    const missing = await ctx.http.request("GET", missingPath, { timeoutMs: ctx.config.api?.timeoutMs });
    if ([400, 401, 403, 404, 405, 410].includes(missing.status)) checks.push(ok("Unknown-route HTTP semantics", `HTTP ${missing.status}`));
    else checks.push(fail("Unknown-route HTTP semantics", `Unknown route returned HTTP ${missing.status}; expected 400, 401, 403, 404, 405, or 410`, { severity: missing.status >= 500 ? "high" : "medium", route: missingPath }));
  } catch (error) {
    checks.push(fail("Unknown-route HTTP semantics", error.message, { severity: "medium" }));
  }

  ctx.runContext?.writeJson("api-best-practices.json", {
    specification: spec?.location || null,
    documentation: docsUi?.location || null,
    operations: operations.length,
    collections: collections.map((operation) => ({ method: operation.method, path: operation.path, pagination: paginationParameters(operation).all.map((parameter) => parameter.name) })),
    checks,
  }, "api-best-practices");
  return checks;
}
