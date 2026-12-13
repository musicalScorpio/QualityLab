import { resolveEnvironmentReferences } from "./auth.js";
import { runCommand } from "./tools/command.js";

export async function runFixtureHook(ctx, phase, { log = () => {} } = {}) {
  const hook = ctx.config.testData?.[phase];
  if (!hook || hook === "browser-context") return null;
  if (Array.isArray(hook.command) && hook.command.length) {
    const resolvedEnv = resolveEnvironmentReferences(hook.env || {}, `testData.${phase}.env`);
    if (Object.values(resolvedEnv).some((secret) => secret && hook.command.some((part) => String(part).includes(secret)))) {
      throw new Error(`testData.${phase} secrets must be supplied through env, never command argv`);
    }
    const result = await runCommand(hook.command, {
      cwd: ctx.manifest.root,
      env: resolvedEnv,
      timeoutMs: hook.timeoutMs || 120000,
      maxOutput: 100000,
    });
    const redact = (value) => Object.values(resolvedEnv).reduce((text, secret) => secret ? text.replaceAll(secret, "[REDACTED]") : text, String(value || ""));
    ctx.runContext?.writeText(`logs/test-data-${phase}.log`, `${redact(result.stdout)}\n${redact(result.stderr)}`, "test-data-log");
    if (result.timedOut) throw new Error(`Test-data ${phase} command timed out`);
    if (result.code !== 0) throw new Error(`Test-data ${phase} command exited ${result.code}`);
    log(`test-data ${phase}: command completed`);
    return { type: "command", status: "passed" };
  }
  if (hook.request?.path) {
    const request = hook.request;
    const response = await ctx.http.request(request.method || "POST", request.path, {
      headers: resolveEnvironmentReferences(request.headers || {}, `testData.${phase}.request.headers`),
      query: resolveEnvironmentReferences(request.query || {}, `testData.${phase}.request.query`),
      body: resolveEnvironmentReferences(request.body, `testData.${phase}.request.body`),
    });
    const expected = request.expectedStatuses || [200, 201, 202, 204];
    if (!expected.includes(response.status)) throw new Error(`Test-data ${phase} request returned HTTP ${response.status}; expected ${expected.join(", ")}`);
    log(`test-data ${phase}: HTTP ${response.status}`);
    return { type: "request", status: "passed", httpStatus: response.status };
  }
  throw new Error(`testData.${phase} must define command[] or request.path`);
}
