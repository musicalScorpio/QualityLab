import { ensureOperations } from "../operations.js";
import { fillPath, truncate } from "../util.js";
import { fail, runCheck, skip } from "./helpers.js";

const PAYLOADS = [
  "' OR 1=1 --",
  "<script>alert(1)</script>",
  "../../../../etc/passwd",
  "\x00",
  "A".repeat(4096),
  "%00",
  "${jndi:ldap://127.0.0.1/a}",
  "{{7*7}}",
  "\u202e\u0000",
  "'; DROP TABLE records; --",
];

const HEADERS = {
  "X-Forwarded-For": "127.0.0.1' OR '1'='1",
  "X-Original-URL": "/admin",
  "X-HTTP-Method-Override": "DELETE",
  "User-Agent": "A".repeat(4096),
};

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH"]);
const LEAKS = [
  "traceback (most recent call last)",
  "sqlite3.",
  "psycopg",
  "secret_key",
  "password_hash",
];

function leaks(text) {
  const body = String(text || "").toLowerCase();
  return LEAKS.filter((marker) => body.includes(marker));
}

async function apiChecks(ctx) {
  const { manifest, config, http } = ctx;
  if (!manifest.surfaces.includes("rest_api")) {
    return [skip("adversarial api", "rest_api is not declared")];
  }
  let operations;
  try {
    operations = (await ensureOperations(ctx)).slice(0, config.adversarial?.maxOperations ?? 20);
  } catch (error) {
    return [fail("adversarial discovery", error.message)];
  }
  if (!operations.length) {
    return [skip("adversarial operations", "no OpenAPI operations discovered")];
  }

  const checks = [];
  for (const operation of operations) {
    for (let index = 0; index < PAYLOADS.length; index += 1) {
      const payload = PAYLOADS[index];
      const name = `attack ${operation.method} ${operation.path} [${index + 1}]`;
      checks.push(
        await runCheck(name, async () => {
          const response = await http.request(operation.method, fillPath(operation.path, payload), {
            query: { q: payload, adversarial: payload },
            body: WRITE_METHODS.has(operation.method)
              ? {
                  q: payload,
                  value: payload,
                  name: payload,
                  title: payload,
                  subject: payload,
                  description: payload,
                  email: payload,
                  password: payload,
                  tenant_id: payload,
                  role: payload,
                }
              : undefined,
            headers: HEADERS,
            timeoutMs: config.api?.timeoutMs,
          });
          if (response.status >= 500) {
            throw new Error(`HTTP ${response.status}: ${truncate(response.text)}`);
          }
          const found = leaks(response.text);
          if (found.length) throw new Error(`Leaked internals: ${found.join(", ")}`);
          return `HTTP ${response.status}`;
        }),
      );
    }
  }
  return checks;
}

async function uiChecks(ctx) {
  const { manifest, config, session } = ctx;
  if (!manifest.surfaces.includes("web_ui")) {
    return [skip("adversarial ui", "web_ui is not declared")];
  }
  if (!session) {
    return [fail("adversarial ui", "Playwright browser is not available")];
  }

  const checks = [];
  const screens = (manifest.web.screens || []).slice(0, config.adversarial?.maxScreens ?? 10);
  const timeout = config.web?.timeoutMs ?? 15000;

  for (const screen of screens) {
    for (let index = 0; index < Math.min(PAYLOADS.length, 3); index += 1) {
      const payload = PAYLOADS[index];
      const name = `attack screen ${screen.path} [${index + 1}]`;
      const page = await session.newPage();
      const dialogs = [];
      const pageErrors = [];
      page.on("dialog", async (dialog) => {
        dialogs.push(dialog.message());
        await dialog.dismiss().catch(() => {});
      });
      page.on("pageerror", (error) => pageErrors.push(error.message));

      try {
        await page.setExtraHTTPHeaders(HEADERS);
        const separator = screen.resolvedPath.includes("?") ? "&" : "?";
        const response = await page.goto(
          `${screen.resolvedPath}${separator}qualitylab=${encodeURIComponent(payload)}`,
          { waitUntil: "domcontentloaded", timeout },
        );
        const status = response ? response.status() : null;
        if (status !== null && status >= 500) throw new Error(`HTTP ${status}`);
        if (dialogs.length) throw new Error(`JavaScript dialog fired: ${dialogs.join(", ")}`);
        if (pageErrors.length) throw new Error(`pageerror: ${pageErrors.join("; ")}`);
        checks.push({ name, status: "passed", detail: `HTTP ${status}` });
      } catch (error) {
        checks.push({ name, status: "failed", detail: error.message });
      } finally {
        await page.close().catch(() => {});
      }
    }
  }

  return checks;
}

export async function adversarialSuite(ctx) {
  const checks = [...(await apiChecks(ctx)), ...(await uiChecks(ctx))];
  return checks;
}
