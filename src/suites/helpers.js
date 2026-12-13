export function ok(name, detail = null, metadata = {}) {
  return { ...metadata, name, status: "passed", detail };
}

export function fail(name, detail = "", metadata = {}) {
  return {
    ...metadata,
    name,
    status: "failed",
    detail: String(detail ?? ""),
  };
}

export function skip(name, detail = null, metadata = {}) {
  return { ...metadata, name, status: "skipped", detail };
}

const DEFAULT_IGNORED_CONSOLE_SOURCES = [
  "google-analytics.com",
  "analytics.google.com",
  "doubleclick.net",
];

export function ignoredConsoleError(message, source = "", configuredPatterns = [], network = null) {
  if (network && /ERR_BLOCKED_BY_CLIENT/.test(message) && /^https?:\/\//i.test(source)) {
    if (!network.permits(source)) return true;
  }
  const value = `${message || ""} ${source || ""}`.toLowerCase();
  return [...DEFAULT_IGNORED_CONSOLE_SOURCES, ...(configuredPatterns || [])]
    .some((pattern) => value.includes(String(pattern).toLowerCase()));
}

export async function runCheck(name, fn) {
  try {
    const detail = await fn();
    return ok(name, detail);
  } catch (error) {
    return fail(name, error?.message || String(error));
  }
}

export function statusOf(checks) {
  if (!checks.length) return "skipped";
  if (checks.some((check) => check.status === "failed")) return "failed";
  if (checks.every((check) => check.status === "skipped")) return "skipped";
  return "passed";
}
