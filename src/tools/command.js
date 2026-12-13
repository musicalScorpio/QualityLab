import { spawn } from "node:child_process";

export async function runCommand(argv, { cwd, env = {}, timeoutMs = 300000, maxOutput = 2_000_000 } = {}) {
  if (!Array.isArray(argv) || !argv.length || argv.some((part) => typeof part !== "string" || !part)) {
    throw new Error("Command must be a non-empty argv array");
  }
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(argv[0], argv.slice(1), {
      cwd,
      env: { ...process.env, ...env },
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const collect = (current, chunk) => `${current}${chunk}`.slice(-maxOutput);
    child.stdout.on("data", (chunk) => { stdout = collect(stdout, chunk); });
    child.stderr.on("data", (chunk) => { stderr = collect(stderr, chunk); });
    child.on("error", reject);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 2000).unref();
    }, timeoutMs);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ argv, code, signal, timedOut, stdout, stderr, durationMs: Date.now() - started });
    });
  });
}
