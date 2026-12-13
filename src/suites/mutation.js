import { runCommand } from "../tools/command.js";
import { fail, ok } from "./helpers.js";

function scoreFrom(output, pattern) {
  if (!pattern) return null;
  const match = output.match(new RegExp(pattern, "im"));
  if (!match) return null;
  const score = Number(match[1]);
  return Number.isFinite(score) ? score : null;
}

export async function mutationSuite(ctx) {
  const settings = ctx.config.mutation || {};
  if (!Array.isArray(settings.command) || !settings.command.length) {
    return [fail("mutation adapter", "Configure mutation.command as an argv array (mutmut, Stryker, PIT, cargo-mutants, or equivalent)")];
  }
  try {
    const result = await runCommand(settings.command, {
      cwd: ctx.manifest.root,
      env: settings.env || {},
      timeoutMs: settings.timeoutMs || 900000,
    });
    if (result.timedOut) return [fail("mutation execution", `Timed out after ${result.durationMs}ms`)];
    if (result.code !== 0) return [fail("mutation execution", `Exit ${result.code}: ${(result.stderr || result.stdout).slice(-1000)}`)];
    const score = scoreFrom(`${result.stdout}\n${result.stderr}`, settings.scorePattern);
    const minimum = settings.minimumScore ?? 80;
    if (score == null) return [fail("mutation score", "Mutation command passed but no score was parsed; configure mutation.scorePattern with a capturing group")];
    if (score < minimum) return [fail("mutation score", `${score}% is below required ${minimum}%`)];
    return [ok("mutation score", `${score}% (minimum ${minimum}%)`)];
  } catch (error) {
    return [fail("mutation execution", error.message)];
  }
}
