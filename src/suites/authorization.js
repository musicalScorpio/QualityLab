import { valueAtPath } from "../util.js";
import { fail, ok } from "./helpers.js";
import { operationSafety } from "../safety.js";
import { ensureOperations } from "../operations.js";
import { fillPath } from "../util.js";

function identityHeaders(identity) {
  const headers = { ...(identity?.headers || {}) };
  if (identity?.tokenEnv) {
    const token = process.env[identity.tokenEnv];
    if (!token) throw new Error(`Missing credential environment variable ${identity.tokenEnv}`);
    headers.authorization = `Bearer ${token}`;
  }
  for (const [name, value] of Object.entries(headers)) {
    const match = /^\$ENV\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(String(value));
    if (match) {
      if (!process.env[match[1]]) throw new Error(`Missing credential environment variable ${match[1]}`);
      headers[name] = process.env[match[1]];
    }
  }
  return headers;
}

export async function authorizationSuite(ctx) {
  const settings = ctx.config.authorization || {};
  let cases = Array.isArray(settings.cases) ? settings.cases : [];
  const identities = new Map((settings.identities || []).map((identity) => [identity.name, identity]));
  if (!cases.length && identities.size) {
    let operations = [];
    try { operations = await ensureOperations(ctx); } catch { /* explicit configuration message below remains actionable */ }
    const protectedReads = operations.filter((operation) => ["GET", "HEAD"].includes(operation.method) && Array.isArray(operation.security) && operation.security.length);
    cases = protectedReads.flatMap((operation) => {
      const successfulStatuses = (operation.responseStatuses || []).filter((status) => /^2\d\d$/.test(String(status))).map(Number);
      return [
        { name: `anonymous denied ${operation.method} ${operation.path}`, method: operation.method, path: fillPath(operation.path, "1"), expectedStatuses: [401, 403] },
        ...[...identities.keys()].map((identity) => ({ name: `${identity} protected read ${operation.method} ${operation.path}`, identity, method: operation.method, path: fillPath(operation.path, "1"), expectedStatuses: successfulStatuses.length ? successfulStatuses : [200] })),
      ];
    });
  }
  if (!cases.length) return [fail("authorization matrix", "Configure authorization identities/cases for roles, ownership, and tenant-isolation boundaries", { classification: "test-design-or-setup" })];
  const checks = [];
  for (const testCase of cases) {
    const name = testCase.name || `${testCase.identity || "anonymous"} ${testCase.method || "GET"} ${testCase.path}`;
    try {
      const identity = testCase.identity ? identities.get(testCase.identity) : null;
      if (testCase.identity && !identity) throw new Error(`Unknown identity ${testCase.identity}`);
      const method = String(testCase.method || "GET").toUpperCase();
      const safety = operationSafety(ctx.config, { surface: "api", method, path: testCase.path });
      if (!safety.allowed) throw new Error(`${method} is blocked: ${safety.reason}`);
      const client = identity?.authProfile
        ? await ctx.httpForIdentity(identity.authProfile)
        : typeof ctx.anonymousHttp === "function" ? await ctx.anonymousHttp() : ctx.http;
      const response = await client.request(method, testCase.path, {
        headers: identityHeaders(identity), query: testCase.query, body: testCase.body,
      });
      const statuses = testCase.expectedStatuses || (testCase.expectedStatus == null ? null : [testCase.expectedStatus]);
      if (statuses && !statuses.includes(response.status)) throw new Error(`HTTP ${response.status}, expected one of ${statuses.join(", ")}`);
      if (testCase.expectedMaximumStatus != null && response.status > testCase.expectedMaximumStatus) throw new Error(`HTTP ${response.status}, expected at most ${testCase.expectedMaximumStatus}`);
      for (const marker of testCase.bodyNotContains || []) if (response.text.includes(marker)) throw new Error(`Response leaks forbidden marker ${JSON.stringify(marker)}`);
      for (const [jsonPath, expected] of Object.entries(testCase.jsonPathEquals || {})) {
        const actual = valueAtPath(response.json, jsonPath);
        if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${jsonPath}=${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
      }
      checks.push(ok(`authorization ${name}`, `HTTP ${response.status}`, { identity: testCase.identity || null, method, path: testCase.path }));
    } catch (error) { checks.push(fail(`authorization ${name}`, error.message, { identity: testCase.identity || null, method: String(testCase.method || "GET").toUpperCase(), path: testCase.path })); }
  }
  return checks;
}
