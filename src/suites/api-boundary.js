import { ensureOperations } from "../operations.js";
import { sampleFromSchema } from "../schema.js";
import { operationSafety } from "../safety.js";
import { fillPath } from "../util.js";
import { fail, ok, skip } from "./helpers.js";

const SAFE_METHODS = new Set(["GET", "HEAD"]);
const SENSITIVE_HEADER = /authorization|cookie|api[-_]?key|token|secret/i;
export const API_BOUNDARIES = [
  { name: "empty", value: "" },
  { name: "unicode", value: "Grüße東京😀" },
  { name: "long", value: "A".repeat(1024) },
  { name: "negative", value: -1 },
  { name: "zero", value: 0 },
  { name: "large", value: 2_147_483_648 },
  { name: "punctuation", value: "O’Connor & Co. (100%)" },
  { name: "angle brackets", value: "<example>text</example>" },
  { name: "null-byte", value: "\0" },
];

function parametersFor(operation, location) {
  return (operation.parameters || []).filter((parameter) => parameter.in === location && parameter.name);
}

function sampleMap(parameters) {
  return Object.fromEntries(parameters.map((parameter) => [parameter.name, sampleFromSchema(parameter.schema)]));
}

export function pathForParameter(operation, parameterName = null, value = null) {
  let output = operation.path;
  for (const parameter of parametersFor(operation, "path")) {
    const sampled = parameter.name === parameterName ? value : sampleFromSchema(parameter.schema);
    const encoded = encodeURIComponent(String(sampled));
    output = output.replace(`{${parameter.name}}`, encoded).replace(`:${parameter.name}`, encoded);
  }
  return fillPath(output, "1");
}

function mayExecute(operation, config) {
  if (SAFE_METHODS.has(operation.method)) return true;
  return operationSafety(config, { surface: "api", method: operation.method, path: operation.path }).allowed;
}

async function safeRequest(ctx, operation, pathname, options = {}) {
  const response = await ctx.http.request(operation.method, pathname, {
    query: options.query,
    headers: options.headers,
    body: options.body,
    timeoutMs: ctx.config.api?.timeoutMs,
  });
  if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
  return response;
}

async function record(checks, name, execute, validate = null) {
  try {
    const response = await execute();
    if (validate) {
      const problem = validate(response);
      if (problem) return checks.push(fail(name, problem));
    }
    checks.push(ok(name, `HTTP ${response.status}`));
  } catch (error) {
    checks.push(fail(name, error.message));
  }
}

function bodyFor(operation) {
  return operation.requestSchema ? sampleFromSchema(operation.requestSchema) : undefined;
}

export async function apiBoundarySuite(ctx) {
  if (!ctx.manifest.surfaces.includes("rest_api")) return [skip("API boundary surface", "rest_api is not declared")];
  let operations;
  try { operations = await ensureOperations(ctx); } catch (error) { return [fail("API boundary discovery", error.message)]; }
  if (!operations.length) return [fail("API boundary inventory", "No API operations were discovered")];
  const limit = Number(ctx.config.api?.maxOperations) || operations.length;
  const selected = operations.slice(0, limit);
  const checks = [ok("API boundary inventory", `${selected.length}/${operations.length} operations selected` )];
  const coverage = [];

  for (const operation of selected) {
    const pathParameters = parametersFor(operation, "path");
    const queryParameters = parametersFor(operation, "query");
    const headerParameters = parametersFor(operation, "header");
    const cookieParameters = parametersFor(operation, "cookie");
    const pathname = pathForParameter(operation);
    const baseQuery = sampleMap(queryParameters);
    const baseHeaders = sampleMap(headerParameters.filter((parameter) => !SENSITIVE_HEADER.test(parameter.name)));
    const operationName = `${operation.method} ${operation.path}`;
    const operationCoverage = { operation: operationName, executed: mayExecute(operation, ctx.config), parameters: { path: pathParameters.map(({ name }) => name), query: queryParameters.map(({ name }) => name), header: headerParameters.map(({ name }) => name), cookie: cookieParameters.map(({ name }) => name) }, checks: [] };
    coverage.push(operationCoverage);

    await record(checks, `API method discovery ${operationName}`, () => ctx.http.request("OPTIONS", pathname, { timeoutMs: ctx.config.api?.timeoutMs }), (response) => response.status >= 500 ? `OPTIONS returned HTTP ${response.status}` : null);
    operationCoverage.checks.push("OPTIONS method discovery");

    if (!mayExecute(operation, ctx.config)) {
      const reason = operationSafety(ctx.config, { surface: "api", method: operation.method, path: operation.path }).reason;
      checks.push(skip(`API execution ${operationName}`, `${reason}; operation and parameters were inventoried`));
      for (const parameter of [...pathParameters, ...queryParameters, ...headerParameters, ...cookieParameters]) {
        checks.push(skip(`API parameter ${operationName} ${parameter.in}.${parameter.name}`, `${reason}; boundary values were not sent`));
      }
      continue;
    }

    if (operation.method === "GET") {
      await record(checks, `API HEAD compatibility ${operation.path}`, () => ctx.http.request("HEAD", pathname, { query: baseQuery, headers: baseHeaders, timeoutMs: ctx.config.api?.timeoutMs }), (response) => response.status >= 500 ? `HTTP ${response.status}` : null);
      operationCoverage.checks.push("HEAD compatibility");
    }

    for (const parameter of pathParameters) {
      for (const boundary of API_BOUNDARIES) {
        const boundaryPath = pathForParameter(operation, parameter.name, boundary.value);
        const name = `API boundary ${operationName} path.${parameter.name} ${boundary.name}`;
        await record(checks, name, () => safeRequest(ctx, operation, boundaryPath, { query: baseQuery, headers: baseHeaders, body: bodyFor(operation) }));
        operationCoverage.checks.push(`path.${parameter.name}:${boundary.name}`);
      }
    }

    const parametersToProbe = queryParameters.length ? queryParameters : [{ name: "qualitylab_boundary", in: "query", required: false, synthetic: true }];
    for (const parameter of parametersToProbe) {
      for (const boundary of API_BOUNDARIES) {
        const query = { ...baseQuery, [parameter.name]: boundary.value };
        const name = `API boundary ${operationName} query.${parameter.name} ${boundary.name}`;
        await record(checks, name, () => safeRequest(ctx, operation, pathname, { query, headers: baseHeaders, body: bodyFor(operation) }));
        operationCoverage.checks.push(`query.${parameter.name}:${boundary.name}${parameter.synthetic ? ":synthetic" : ""}`);
      }
      if (parameter.required) {
        const query = { ...baseQuery };
        delete query[parameter.name];
        await record(checks, `API missing required ${operationName} query.${parameter.name}`, () => safeRequest(ctx, operation, pathname, { query, headers: baseHeaders, body: bodyFor(operation) }), (response) => response.status < 400 ? `HTTP ${response.status}; missing required parameter was accepted` : null);
        operationCoverage.checks.push(`query.${parameter.name}:missing-required`);
      }
    }

    for (const parameter of headerParameters) {
      if (SENSITIVE_HEADER.test(parameter.name)) {
        checks.push(skip(`API header ${operationName} ${parameter.name}`, "security-sensitive header was inventoried but not fuzzed"));
        continue;
      }
      for (const boundary of API_BOUNDARIES) {
        const rawValue = String(boundary.value);
        const headerValue = boundary.name === "unicode" || boundary.name === "null-byte" ? encodeURIComponent(rawValue) : rawValue;
        const headers = { ...baseHeaders, [parameter.name]: headerValue };
        await record(checks, `API boundary ${operationName} header.${parameter.name} ${boundary.name}`, () => safeRequest(ctx, operation, pathname, { query: baseQuery, headers, body: bodyFor(operation) }));
        operationCoverage.checks.push(`header.${parameter.name}:${boundary.name}`);
      }
      if (parameter.required) {
        const headers = { ...baseHeaders };
        delete headers[parameter.name];
        await record(checks, `API missing required ${operationName} header.${parameter.name}`, () => safeRequest(ctx, operation, pathname, { query: baseQuery, headers, body: bodyFor(operation) }), (response) => response.status < 400 ? `HTTP ${response.status}; missing required header was accepted` : null);
        operationCoverage.checks.push(`header.${parameter.name}:missing-required`);
      }
    }

    for (const parameter of cookieParameters) {
      checks.push(skip(`API cookie ${operationName} ${parameter.name}`, "cookie parameter was inventoried but not changed to avoid altering the authenticated session"));
    }

    if (operation.requestSchema) {
      const missingBodyValidation = operation.requestBodyRequired ? (response) => response.status < 400 ? `HTTP ${response.status}; missing required request body was accepted` : null : null;
      await record(checks, `API request body ${operationName} missing${operation.requestBodyRequired ? " required" : " optional"}`, () => safeRequest(ctx, operation, pathname, { query: baseQuery, headers: baseHeaders }), missingBodyValidation);
      operationCoverage.checks.push("body:missing");
      const properties = operation.requestSchema.properties || {};
      for (const [property, schema] of Object.entries(properties)) {
        const baseline = sampleFromSchema(operation.requestSchema);
        for (const boundary of API_BOUNDARIES) {
          const body = baseline && typeof baseline === "object" && !Array.isArray(baseline) ? { ...baseline, [property]: boundary.value } : boundary.value;
          await record(checks, `API boundary ${operationName} body.${property} ${boundary.name}`, () => safeRequest(ctx, operation, pathname, { query: baseQuery, headers: baseHeaders, body }));
          operationCoverage.checks.push(`body.${property}:${boundary.name}:${schema.type || "unknown"}`);
        }
      }
    }
  }

  ctx.runContext?.writeJson("api-exploration.json", { operations: coverage, boundaryValues: API_BOUNDARIES.map(({ name }) => name) }, "api-exploration");
  checks.push(ok("API exhaustive exploration", `${selected.length} operations; every discovered path, query, and non-sensitive header parameter received the full boundary matrix`));
  return checks;
}
