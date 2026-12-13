import { operationSafety } from "../safety.js";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function valuesMatch(expected, actual) {
  return Object.entries(expected || {}).every(([name, value]) => {
    const values = actual.getAll(name);
    return values.length === 1 && values[0] === String(value);
  });
}

async function formValues(request) {
  const body = request.postDataBuffer();
  if (!body) return new URLSearchParams();
  const contentType = request.headers()["content-type"] || "";
  if (!/^(application\/x-www-form-urlencoded|multipart\/form-data)\b/i.test(contentType)) return new URLSearchParams();
  return new Request(request.url(), { method: "POST", headers: { "content-type": contentType }, body }).formData();
}

export async function guardJourneyRequests(context, origin, config, journey) {
  let state = { rules: [], used: new Set(), blocked: [] };
  const guardedQuery = new Set(journey.stateQueryKeys || []);
  const blockedPaths = config.e2e?.blockedPaths || [];

  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || (request.isNavigationRequest() && blockedPaths.some((path) =>
      url.pathname === path || url.pathname.startsWith(`${path}/`)))) {
      return route.abort("blockedbyclient");
    }
    const method = request.method();
    const scoped = state;
    if (READ_METHODS.has(method) && !Array.from(url.searchParams.keys()).some((key) => guardedQuery.has(key))) {
      return route.fallback();
    }
    const matchesRoute = (rule) => rule.method === method && rule.path === url.pathname && valuesMatch(rule.query, url.searchParams);
    const reads = (journey.readRequests || []).filter(matchesRoute);
    const writes = scoped.rules.filter((rule) => !scoped.used.has(rule) && matchesRoute(rule));
    const form = [...reads, ...writes].some((rule) => rule.form)
      ? await formValues(request).catch(() => new URLSearchParams())
      : null;
    if (reads.some((candidate) => valuesMatch(candidate.form, form))) return route.fallback();
    const rule = writes.find((candidate) => !scoped.used.has(candidate) && (!candidate.form || valuesMatch(candidate.form, form)));
    const safety = rule && operationSafety(config, {
      surface: "browser", method, path: url.pathname, description: scoped.name, mutatesState: true,
    });
    if (scoped === state && rule && safety.allowed) {
      scoped.used.add(rule);
      return route.fallback();
    }
    scoped.blocked.push(`${method} ${url.pathname}`);
    return route.abort("blockedbyclient");
  });

  return {
    start({ name, allowRequests = [] }) {
      state = { name, rules: allowRequests, used: new Set(), blocked: [] };
    },
    rejected() { return [...new Set(state.blocked)]; },
    wasSent() { return state.used.size; },
  };
}
