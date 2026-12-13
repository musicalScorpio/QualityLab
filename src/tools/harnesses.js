import { runCommand } from "./command.js";

export const ALTERNATIVE_HARNESSES = Object.freeze([
  { id: "opencode", name: "OpenCode", executable: "opencode" },
  { id: "claude", name: "Claude Code", executable: "claude" },
  { id: "pi", name: "Pi", executable: "pi" },
]);

function definitionFor(id) {
  const definition = ALTERNATIVE_HARNESSES.find((item) => item.id === id);
  if (!definition) throw new Error(`Unsupported generation harness: ${id}`);
  return definition;
}

export async function detectAlternativeHarnesses(config = {}, { run = runCommand } = {}) {
  const results = [];
  for (const definition of ALTERNATIVE_HARNESSES) {
    const settings = config.generation?.[definition.id] || {};
    const executable = settings.executable || definition.executable;
    try {
      const result = await run([executable, "--version"], { timeoutMs: 10000, maxOutput: 20000 });
      results.push({
        ...definition,
        executable,
        available: result.code === 0,
        version: result.code === 0 ? (result.stdout || result.stderr).trim().split("\n").at(-1) : null,
        diagnostic: result.code === 0 ? null : (result.stderr || result.stdout || `exit ${result.code}`).trim().slice(-500),
      });
    } catch (error) {
      results.push({ ...definition, executable, available: false, version: null, diagnostic: error.message });
    }
  }
  return results;
}

export function alternativeHarnessArgv(id, settings = {}, prompt) {
  const definition = definitionFor(id);
  const executable = settings.executable || definition.executable;
  if (id === "opencode") {
    const argv = [executable, "run", "--format", "json", "--archived"];
    if (settings.model) argv.push("--model", settings.model);
    argv.push(prompt);
    return argv;
  }
  if (id === "claude") {
    const argv = [executable, "-p", "--output-format", "text", "--tools", ""];
    if (settings.model) argv.push("--model", settings.model);
    argv.push(prompt);
    return argv;
  }
  const argv = [
    executable,
    "--mode", "text",
    "--print",
    "--no-session",
    "--tools", "read,grep,find,ls",
    "--no-extensions",
    "--no-mcp",
    "--no-skills",
    "--no-context-files",
  ];
  if (settings.model) argv.push("--model", settings.model);
  argv.push(prompt);
  return argv;
}

function parsed(value) {
  try { return JSON.parse(value); } catch { return null; }
}

function nestedText(value, output = []) {
  if (typeof value === "string") output.push(value);
  else if (Array.isArray(value)) for (const item of value) nestedText(item, output);
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (["text", "content", "message", "output", "result", "data", "part"].includes(key)) nestedText(item, output);
    }
  }
  return output;
}

export function extractHarnessJson(output) {
  const text = String(output || "").trim();
  const direct = parsed(text);
  if (direct?.tests && direct?.notes) return direct;
  for (const match of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    const document = parsed(match[1].trim());
    if (document?.tests && document?.notes) return document;
  }
  const lines = text.split(/\r?\n/).filter(Boolean);
  for (const line of lines.toReversed()) {
    const event = parsed(line);
    if (event?.tests && event?.notes) return event;
    for (const candidate of nestedText(event)) {
      const document = parsed(candidate.trim());
      if (document?.tests && document?.notes) return document;
    }
  }
  for (const marker of ["{\"notes\"", "{\"tests\""]) {
    const start = text.indexOf(marker);
    if (start >= 0) {
      const document = parsed(text.slice(start, text.lastIndexOf("}") + 1));
      if (document?.tests && document?.notes) return document;
    }
  }
  throw new Error("Harness did not return the required QualityLab JSON document");
}

export async function probeAlternativeHarness(id, config, projectDir, { run = runCommand } = {}) {
  const settings = config.generation?.[id] || {};
  const argv = alternativeHarnessArgv(id, settings, "Return exactly QUALITYLAB_HARNESS_READY.");
  const result = await run(argv, {
    cwd: projectDir,
    timeoutMs: Math.min(Number(settings.timeoutMs) || 60000, 120000),
    maxOutput: 50000,
  });
  return { ...result, ready: result.code === 0 && /QUALITYLAB_HARNESS_READY/.test(`${result.stdout}\n${result.stderr}`) };
}
