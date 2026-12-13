import { runCommand } from "./command.js";

function unique(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim()))];
}

export function parseCodexModelCatalog(value) {
  const text = String(value || "").trim();
  const start = text.indexOf("{");
  if (start < 0) return [];
  let document;
  try {
    document = JSON.parse(text.slice(start));
  } catch {
    return [];
  }
  if (!Array.isArray(document.models)) return [];
  return document.models
    .filter((model) => typeof model?.slug === "string" && model.visibility !== "hide")
    .sort((left, right) => {
      const leftPriority = Number(left.priority);
      const rightPriority = Number(right.priority);
      return (Number.isFinite(leftPriority) ? leftPriority : Number.MAX_SAFE_INTEGER)
        - (Number.isFinite(rightPriority) ? rightPriority : Number.MAX_SAFE_INTEGER);
    })
    .map((model) => model.slug);
}

export function codexModelUnavailable(result) {
  const diagnostic = `${result?.stderr || ""}\n${result?.stdout || ""}`;
  return /model_not_found|not supported when using Codex|not in accessible catalog|unknown model|does not exist/i.test(diagnostic);
}

export async function codexModelCandidates(settings = {}, { run = runCommand } = {}) {
  if (settings.model) return [settings.model];
  const configured = unique(settings.modelCandidates || []);
  const executable = settings.executable || "codex";
  try {
    const result = await run([executable, "debug", "models"], {
      timeoutMs: 30000,
      maxOutput: 2_000_000,
    });
    if (result.code === 0) {
      const discovered = parseCodexModelCatalog(result.stdout);
      const candidates = unique([...configured, ...discovered]);
      if (candidates.length) return candidates;
    }
  } catch {
    // Older or wrapped Codex executables may not implement model discovery.
  }
  return configured.length ? configured : [null];
}

export function codexExecArgv(settings = {}, {
  model = null,
  prompt,
  projectDir = null,
  schemaFile = null,
  outputFile = null,
} = {}) {
  const executable = settings.executable || "codex";
  const argv = [executable, "exec", "--ephemeral", "--sandbox", "read-only", "--skip-git-repo-check"];
  if (settings.ignoreUserConfig !== false) argv.push("--ignore-user-config");
  if (schemaFile) argv.push("--output-schema", schemaFile);
  if (outputFile) argv.push("--output-last-message", outputFile);
  if (projectDir) argv.push("-C", projectDir);
  if (model) argv.push("--model", model);
  argv.push(prompt);
  return argv;
}

function probeDiagnostic(result, fallback = "unknown failure") {
  return (result?.stderr || result?.stdout || fallback)
    .split("\n")
    .filter(Boolean)
    .slice(-3)
    .join(" ");
}

export async function probeCodexGeneration(settings = {}, {
  run = runCommand,
  cwd,
  timeoutMs = 60000,
} = {}) {
  const executable = settings.executable || "codex";
  try {
    const versionCheck = await run([executable, "--version"], { timeoutMs: 10000, maxOutput: 20000 });
    if (versionCheck.code !== 0) {
      return { ready: false, stage: "executable", version: null, authenticated: false, selectedModel: null, result: versionCheck, diagnostic: probeDiagnostic(versionCheck, "Codex executable failed") };
    }
    const version = (versionCheck.stdout || versionCheck.stderr).trim() || "codex available";
    const authCheck = await run([executable, "login", "status"], { timeoutMs: 15000, maxOutput: 20000 });
    if (authCheck.code !== 0) {
      return { ready: false, stage: "authentication", version, authenticated: false, selectedModel: null, result: authCheck, diagnostic: "codex is not authenticated; run: codex login" };
    }
    const candidates = await codexModelCandidates(settings, { run });
    const maximumAttempts = Math.max(1, Math.min(Number(settings.maxModelAttempts) || 10, 10));
    let result = null;
    let selectedModel = null;
    for (const model of candidates.slice(0, maximumAttempts)) {
      selectedModel = model;
      result = await run(codexExecArgv(settings, {
        model,
        prompt: "Return exactly QUALITYLAB_CODEX_READY.",
      }), { cwd, timeoutMs, maxOutput: 20000 });
      if (result.code === 0 || !codexModelUnavailable(result)) break;
    }
    const ready = result?.code === 0 && /QUALITYLAB_CODEX_READY/.test(`${result.stdout}\n${result.stderr}`);
    return {
      ready,
      stage: ready ? "ready" : "generation",
      version,
      authenticated: true,
      candidates,
      selectedModel,
      result,
      diagnostic: ready ? null : probeDiagnostic(result, "Codex model discovery returned no usable candidates"),
    };
  } catch (error) {
    return { ready: false, stage: "unavailable", version: null, authenticated: false, selectedModel: null, result: null, diagnostic: `codex unavailable: ${error.message}` };
  }
}
