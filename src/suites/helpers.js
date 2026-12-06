export function ok(name, detail = null) {
  return { name, status: "passed", detail };
}

export function fail(name, detail = "") {
  return { name, status: "failed", detail: String(detail ?? "") };
}

export function skip(name, detail = null) {
  return { name, status: "skipped", detail };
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
