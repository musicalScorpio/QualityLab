// Private, append-only receipts. Reuse is confined to the same plan and
// artifact hashes. Reserve before calling inference, never repeat a lost call.
import path from "node:path";
import { readFile, realpath, lstat, writeFile, mkdtemp } from "node:fs/promises";
import { sha256 } from "../../../tools/hash.js";
import { regularFile } from "../../artifacts.js";
import { contractHash } from "./contract.js";

export function limits(overrides = {}) {
  const max = { passes: 5, candidates: 384, bytes: 48000, responseBytes: 32768, ms: 45000,
    calls: 0, tokens: 0, micros: 0, retries: 0 };
  if (Object.keys(overrides).some(key => !Object.hasOwn(max,key))) throw new Error("Unknown budget");
  for (const [name,value] of Object.entries(overrides)) {
    if (!Number.isSafeInteger(value) || value < 0 || value > max[name]) throw new Error("Budget exceeds policy");
  }
  return Object.freeze({ ...max, ...overrides });
}

async function exclusive(file, obj) {
  const bytes = JSON.stringify(obj);
  await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
  return sha256(bytes);
}

export async function checkpoints(parent, identity, resume) {
  const dir = resume ? await realpath(resume) : await mkdtemp(path.join(parent,"checkpoint-"));
  if (path.dirname(dir) !== parent || (resume && dir !== resume) ||
      !/^checkpoint-[A-Za-z0-9_-]+$/.test(path.basename(dir)) || ((await lstat(dir)).mode & 0o077)) {
    throw new Error("Unexpected checkpoint");
  }
  const binding = sha256([contractHash, identity]);
  if (resume) {
    try { await regularFile(dir,"closed.json"); throw new Error("Completed attempts are immutable"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  let head = binding, position = 0;
  const file = name => path.join(dir, name + ".json");
  async function load(name) {
    return JSON.parse(await readFile(await regularFile(dir,name + ".json"), "utf8"));
  }
  if (resume) {
    if ((await load("identity")).binding !== binding) throw new Error("Incompatible checkpoint");
  } else await exclusive(file("identity"), { version: 1, binding, identity });

  return {
    directory: dir,
    async step(role, request, run) {
      const id = String(++position);
      const key = sha256([head, binding, role, sha256(request)]);
      const receipt = "receipt-" + id;
      if (resume) {
        let marker;
        try { marker = await load(receipt); } catch (error) { if (error.code !== "ENOENT") throw error; }
        if (marker) {
          const payload = await load("pass-" + id);
          if (key !== marker.key || sha256(payload) !== marker.digest) throw new Error("Invalid checkpoint chain");
          head = sha256(marker);
          return payload;
        }
      }
      await exclusive(file("reserved-" + id), { key, role });
      const payload = await run();
      const digest = await exclusive(file("pass-" + id), payload);
      const marker = { key, digest };
      await exclusive(file(receipt), marker);
      head = sha256(marker);
      return payload;
    },
    async freeze() {
      const marker = { binding, head, passes: position };
      await exclusive(file("closed"), marker);
      return marker;
    },
  };
}

export async function boundedInference(invoke, request, deadline, budget, parse) {
  const input = JSON.stringify(request);
  const remaining = Math.min(budget.ms, deadline - Date.now());
  if (remaining <= 0 || Buffer.byteLength(input) > budget.bytes) throw new Error("Pass budget exceeded");
  const controller = new AbortController();
  let timer;
  try {
    const timeout = new Promise((_,reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error("Inference timed out")); }, remaining);
    });
    const output = await Promise.race([Promise.resolve().then(() => invoke(JSON.parse(input), controller.signal)),timeout]);
    if (Date.now() > deadline || Buffer.byteLength(JSON.stringify(output)) > budget.responseBytes) throw new Error("Output budget exceeded");
    return parse(output);
  } finally { clearTimeout(timer); }
}
