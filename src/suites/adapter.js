import path from "node:path";
import { realpath } from "node:fs/promises";
import { resolveEnvironmentReferences } from "../auth.js";
import { runCommand } from "../tools/command.js";
import { fail, ok } from "./helpers.js";

function commandsFor(config, name) {
  const settings = config.adapters?.[name];
  if (!settings) return [];
  if (Array.isArray(settings.command)) return [{ name, argv: settings.command, timeoutMs: settings.timeoutMs, cwd: settings.cwd, env: settings.env }];
  if (Array.isArray(settings.commands)) return settings.commands.map((command, index) => Array.isArray(command) ? { name: `${name}-${index + 1}`, argv: command } : command);
  return [];
}

export function hasConfiguredAdapter(config, name) {
  return commandsFor(config, name).length > 0;
}

export async function runConfiguredAdapter(ctx, name, description) {
  const commands = commandsFor(ctx.config, name);
  if (!commands.length) return [fail(`${name} adapter`, `No ${name} adapter is configured. Add adapters.${name}.command or adapters.${name}.commands to .qualitylab.json`)];
  const checks = [];
  for (const command of commands) {
    if (!Array.isArray(command.argv) || !command.argv.length) {
      checks.push(fail(`${name} ${command.name || "command"}`, "Adapter argv must be a non-empty array"));
      continue;
    }
    try {
      const declaredRoot = path.resolve(ctx.manifest.root);
      const declaredCwd = path.resolve(declaredRoot, command.cwd || ".");
      const declaredRelative = path.relative(declaredRoot, declaredCwd);
      if (declaredRelative.startsWith("..") || path.isAbsolute(declaredRelative)) throw new Error("Adapter cwd escapes the project root");
      const root = await realpath(declaredRoot);
      const cwd = await realpath(declaredCwd);
      const relativeCwd = path.relative(root, cwd);
      if (relativeCwd.startsWith("..") || path.isAbsolute(relativeCwd)) throw new Error("Adapter cwd escapes the project root");
      const configuredEnv = resolveEnvironmentReferences(command.env || {});
      if (Object.values(configuredEnv).some((value) => typeof value !== "string")) throw new Error("Adapter environment values must resolve to strings");
      const toolEnv = {
        QUALITYLAB_WEB_BASE_URL: ctx.config.web?.baseURL || "",
        QUALITYLAB_API_BASE_URL: ctx.config.api?.baseURL || "",
        QUALITYLAB_RUN_DIR: ctx.runContext?.runDir || "",
        ...configuredEnv,
      };
      const replacements = {
        "{web}": toolEnv.QUALITYLAB_WEB_BASE_URL,
        "{api}": toolEnv.QUALITYLAB_API_BASE_URL,
        "{run}": toolEnv.QUALITYLAB_RUN_DIR,
        "{project}": root,
      };
      const argv = command.argv.map((part) => Object.entries(replacements).reduce((value, [marker, replacement]) => value.replaceAll(marker, replacement), part));
      if (Object.values(configuredEnv).some((secret) => secret && argv.some((part) => part.includes(secret)))) throw new Error("Adapter secrets must be supplied through env, never argv");
      const result = await runCommand(argv, { cwd, env: toolEnv, timeoutMs: command.timeoutMs || 600000 });
      const label = `${name} ${command.name || command.argv[0]}`;
      const redact = (value) => Object.values(configuredEnv).reduce((text, secret) => secret ? text.replaceAll(secret, "[REDACTED]") : text, String(value || ""));
      ctx.runContext?.writeText(`logs/${name}-${checks.length + 1}.log`, `$ ${argv.join(" ")}\n\n${redact(result.stdout)}\n${redact(result.stderr)}`, `${name}-log`);
      if (result.timedOut) checks.push(fail(label, `Timed out after ${result.durationMs}ms`));
      else if (result.code !== 0) checks.push(fail(label, `Exit ${result.code}: ${(result.stderr || result.stdout).slice(-1000)}`));
      else checks.push(ok(label, `${description}; ${result.durationMs}ms`));
    } catch (error) {
      checks.push(fail(`${name} ${command.name || command.argv[0]}`, error.message));
    }
  }
  return checks;
}

export function withOptionalAdapters(runBuiltIn, adapters) {
  return async function compositeSuite(ctx) {
    const checks = await runBuiltIn(ctx);
    for (const adapter of adapters) {
      if (!hasConfiguredAdapter(ctx.config, adapter.name)) continue;
      checks.push(...await runConfiguredAdapter(ctx, adapter.name, adapter.description));
    }
    return checks;
  };
}

export function configuredAdapterSuite(name, description) {
  return async function adapterSuite(ctx) {
    return runConfiguredAdapter(ctx, name, description);
  };
}

export const staticSuite = configuredAdapterSuite("static", "static/lint/type/build checks passed");
export const unitSuite = configuredAdapterSuite("unit", "unit tests passed");
export const componentSuite = configuredAdapterSuite("component", "component tests passed");
export const integrationSuite = configuredAdapterSuite("integration", "integration tests passed");
export const regressionSuite = configuredAdapterSuite("regression", "regression tests passed");
export const dataSuite = configuredAdapterSuite("data", "data integrity and migration tests passed");
export const observabilitySuite = configuredAdapterSuite("observability", "logs, metrics, traces, and alert checks passed");
export const deploymentSuite = configuredAdapterSuite("deployment", "deployment, canary, rollback, and synthetic checks passed");
export const chaosSuite = configuredAdapterSuite("chaos", "fault injection and recovery checks passed");
