import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function urlReachable(url, timeoutMs = 1500) {
  try {
    await fetch(url, { method: "GET", signal: AbortSignal.timeout(timeoutMs) });
    return true;
  } catch {
    return false;
  }
}

async function waitForUrl(url, timeoutMs, exited) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (exited()) return false;
    if (await urlReachable(url)) return true;
    await sleep(250);
  }
  return false;
}

export async function startServers(config, root, log = () => {}) {
  const servers = Array.isArray(config.servers) ? config.servers.filter((server) => server?.command?.length) : [];
  if (!servers.length) return { names: [], async stop() {} };

  const logDir = path.resolve(root, config.report?.dir || ".qualitylab/reports", "servers");
  await mkdir(logDir, { recursive: true });

  const started = [];
  const managed = [];

  try {
    for (const server of servers) {
      const name = server.name || `server-${started.length + 1}`;
      if (server.url && (await urlReachable(server.url))) {
        log(`server ${name}: already running`);
        continue;
      }
      const command = server.command;
      const logFile = path.join(logDir, `${name}.log`);
      const out = createWriteStream(logFile, { flags: "a" });
      out.write(`\n$ ${command.join(" ")}\n`);
      const child = spawn(command[0], command.slice(1), {
        cwd: path.resolve(root, server.cwd || "."),
        env: { ...process.env, ...(server.env || {}) },
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.pipe(out);
      child.stderr.pipe(out);
      let exit = null;
      child.on("exit", (code, signal) => {
        exit = { code, signal };
      });
      managed.push({ name, child, out });

      if (server.url) {
        const ready = await waitForUrl(server.url, server.timeoutMs ?? 60000, () => Boolean(exit));
        if (!ready) {
          throw new Error(
            `server ${name} did not become ready at ${server.url}` +
              (exit ? ` (exited ${exit.code ?? exit.signal})` : "") +
              `; see ${logFile}`,
          );
        }
      } else {
        await sleep(500);
        if (exit) throw new Error(`server ${name} exited immediately; see ${logFile}`);
      }
      started.push(name);
      log(`server ${name}: ready${server.url ? ` at ${server.url}` : ""}`);
    }
  } catch (error) {
    await stopServers(managed);
    throw error;
  }

  return {
    names: started,
    async stop() {
      await stopServers(managed);
    },
  };
}

async function stopServers(managed) {
  for (const { child, out } of managed) {
    try {
      if (process.platform === "win32") child.kill("SIGTERM");
      else process.kill(-child.pid, "SIGTERM");
    } catch {
      try {
        child.kill("SIGTERM");
      } catch {
        // already gone
      }
    }
    out.end();
  }
}
