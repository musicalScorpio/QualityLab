import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServers, urlReachable } from "../src/servers.js";

test("urlReachable reports false for a closed port", async () => {
  assert.equal(await urlReachable("http://127.0.0.1:59999", 300), false);
});

test("startServers starts a command, waits for readiness, and stops it", async () => {
  const port = 41100 + Math.floor(Math.random() * 500);
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-servers-"));
  try {
    const script = `const http=require("http");http.createServer((q,s)=>{s.writeHead(200);s.end("ok")}).listen(${port},"127.0.0.1")`;
    const manager = await startServers(
      {
        report: { dir: "reports" },
        servers: [
          {
            name: "smoke",
            command: [process.execPath, "-e", script],
            url: `http://127.0.0.1:${port}`,
            timeoutMs: 15000,
          },
        ],
      },
      dir,
    );
    assert.deepEqual(manager.names, ["smoke"]);
    assert.equal(await urlReachable(`http://127.0.0.1:${port}`, 1000), true);
    await manager.stop();
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(await urlReachable(`http://127.0.0.1:${port}`, 300), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
