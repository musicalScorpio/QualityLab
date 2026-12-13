import { ensureOperations } from "../operations.js";
import { pathFor, queryFor } from "./api.js";
import { fail, runCheck, skip } from "./helpers.js";

const READ_METHODS = new Set(["GET", "HEAD"]);
const SENSITIVE_INPUT = /authorization|credential|password|cookie|token|secret|api[-_]?key/i;
const UNEXPECTED_TEXT = "QualityLab example — café & 雪";
const INTERNAL_ERROR = /traceback \(most recent call last\)|fatal error:|stack trace:|sql syntax/i;

function negativeQueries(operation) {
  const query = queryFor(operation);
  const candidates = (operation.parameters || []).filter((parameter) =>
    parameter.in === "query" && parameter.name && !SENSITIVE_INPUT.test(parameter.name));
  const required = candidates.find((parameter) => parameter.required);
  const text = candidates.find((parameter) => parameter.schema?.type === "string");
  const cases = [];
  if (required) {
    // Vary one parameter at a time so the response can be attributed to that input.
    const omitted = { ...query };
    delete omitted[required.name];
    cases.push({ name: `missing ${required.name}`, query: omitted });
  }
  if (text) cases.push({ name: `unusual text in ${text.name}`, query: { ...query, [text.name]: UNEXPECTED_TEXT } });
  return cases;
}

async function apiChecks(ctx) {
  let operations;
  try {
    operations = (await ensureOperations(ctx)).filter(({ method }) => READ_METHODS.has(method));
  } catch (error) {
    return [fail("adversarial discovery", error.message)];
  }
  const checks = [];
  const limit = Number(ctx.config.adversarial?.maxOperations) || operations.length;
  for (const operation of operations.slice(0, limit)) {
    const label = `${operation.method} ${operation.path}`;
    for (const sample of negativeQueries(operation)) {
      checks.push(await runCheck(`invalid query ${label} · ${sample.name}`, async () => {
        const response = await ctx.http.request(operation.method, pathFor(operation), {
          query: sample.query,
          timeoutMs: ctx.config.api?.timeoutMs,
        });
        if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
        if (INTERNAL_ERROR.test(response.text || "")) throw new Error("The response exposed an internal error.");
        return `HTTP ${response.status} without an internal error`;
      }));
    }
  }
  return checks.length ? checks : [skip("adversarial API", "No documented query inputs for a read-only misuse check")];
}

async function uiChecks({ manifest, config, session }) {
  if (!session) return [fail("adversarial UI", "Playwright browser is not available")];
  const checks = [];
  const screens = (manifest.web?.screens || []).slice(0, config.adversarial?.maxScreens ?? 10);
  const origin = new URL(manifest.web.baseURL).origin;
  for (const screen of screens) {
    checks.push(await runCheck(`unexpected query value ${screen.path}`, async () => {
      const url = new URL(screen.resolvedPath || screen.path, origin);
      if (url.origin !== origin) throw new Error("Screen is outside the web origin");
      url.searchParams.set("qualitylab", UNEXPECTED_TEXT);
      const page = await session.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      try {
        const response = await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: config.web?.timeoutMs ?? 15000 });
        if (!response || response.status() >= 500) throw new Error(response ? `HTTP ${response.status()}` : "No navigation response");
        if (errors.length) throw new Error(`Page error: ${errors[0]}`);
        return `HTTP ${response.status()} without a page error`;
      } finally {
        await page.close().catch(() => {});
      }
    }));
  }
  return checks.length ? checks : [skip("adversarial UI", "No browser screens for a misuse check")];
}

export async function adversarialSuite(ctx) {
  const { surfaces } = ctx.manifest;
  const checks = [];
  if (surfaces.includes("rest_api")) checks.push(...await apiChecks(ctx));
  if (surfaces.includes("web_ui")) checks.push(...await uiChecks(ctx));
  return checks.length ? checks : [skip("adversarial surface", "No API or browser surface was discovered")];
}
