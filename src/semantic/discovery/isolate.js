import { spawn } from "node:child_process";
import { lstat, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { sha256 } from "../../tools/hash.js";

// Node permissions deny arbitrary file reads, native addons, workers and child
// processes. Seatbelt additionally denies network and access to user data.
const profile = `(version 1)(allow default)(deny network* process-fork)(deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders"))(deny file-write* (require-not (subpath "/dev")))`;
const probe = `
  const fs = require("node:fs");
  const net = require("node:net");
  if (process.env.QL_PRIVATE_MARKER || process.cwd() !== "/" ||
      !process.permission || process.permission.has("child") ||
      process.permission.has("worker") || process.permission.has("addons")) process.exit(2);
  for (const file of process.argv.slice(2)) {
    try { fs.readFileSync(file); process.exit(3); }
    catch (e) { if (!["EACCES", "EPERM", "ERR_ACCESS_DENIED"].includes(e.code)) process.exit(4); }
  }
  if (typeof process.getBuiltinModule("node:child_process")?.execFileSync !== "function") process.exit(8);
  try { require("node:child_process").execFileSync("/usr/bin/true"); process.exit(9); }
  catch (e) { if (!["ERR_ACCESS_DENIED", "EPERM", "EACCES"].includes(e.code)) process.exit(10); }
  const socket = net.connect(9,"127.0.0.1");
  socket.on("connect", () => process.exit(5));
  socket.on("error", e => {
    if (!["EPERM","EACCES","ERR_ACCESS_DENIED"].includes(e.code)) process.exit(6);
    process.stdout.write("ISOLATED\\n");
  });
`;

function invoke(markers, source, input) {
  const wire = JSON.stringify(input);
  if (Buffer.byteLength(wire) > 48000) throw new Error("Discovery budget exceeded");
  const child = spawn("/usr/bin/sandbox-exec", ["-p", profile, process.execPath, "--permission",
    "--no-addons", "-e", probe + "\n" + source, "--", "--qualitylab-worker", ...markers], {
    cwd: "/", env: { HOME: "/var/empty", PATH: "/usr/bin" }, stdio: ["pipe", "pipe", "ignore"],
  });
  return new Promise((resolve, reject) => {
    let output = "", ready = false;
    const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
    child.stdin.on("error", () => {});
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => {
      output += chunk;
      if (output.length > 65536) child.kill("SIGKILL");
      if (!ready && output.startsWith("ISOLATED\n")) {
        ready = true;
        child.stdin.end(wire);
      }
    });
    child.on("error", () => { clearTimeout(timer); reject(new Error("Sandbox unavailable")); });
    child.on("close", code => {
      clearTimeout(timer);
      if (!ready || code !== 0) return reject(new Error(ready ? "Worker failed" : "Isolation failed"));
      try { resolve(JSON.parse(output.slice(9))); }
      catch { reject(new Error("Invalid worker response")); }
    });
  });
}

export async function isolatedSession(stagedAlias) {
  if (process.platform !== "darwin") throw new Error("macOS isolation required");
  const temp = await mkdtemp(path.join(os.tmpdir(), "qualitylab-isolation-"));
  const close = () => rm(temp, { recursive: true, force: true });
  try {
    const markers = [];
    for (const name of ["registry", "golden", "evaluation", "cache", "other-project", "model-history"]) {
      const file = path.join(temp, name);
      await writeFile(file, "private", { mode: 0o600, flag: "wx" });
      markers.push(await realpath(file));
    }
    const alias = stagedAlias ?? path.join(temp, "outside-link");
    if (stagedAlias) {
      if (!(await lstat(alias)).isSymbolicLink() || !(await lstat(await realpath(alias))).isFile()) {
        throw new Error("Invalid test marker");
      }
    } else await symlink(markers[0], alias);
    markers.push(alias, path.join(temp, "..", path.basename(temp), "registry"));
    const script = await readFile(new URL("./worker.cjs", import.meta.url), "utf8");
    const result = await invoke(markers, script, { role: "probe" });
    if (result !== "ready") throw new Error("Isolation failed");
    return {
      identity: { runtime: process.version, worker: sha256(script), sandbox: sha256(profile + probe) },
      infer: request => invoke(markers, script, request),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
