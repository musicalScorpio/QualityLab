import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { discoverApp, parseOperations } from "../src/discover.js";
import { DEFAULT_CONFIG } from "../src/config.js";

const OPENAPI = {
  openapi: "3.0.0",
  paths: {
    "/users": {
      get: { operationId: "listUsers", parameters: [{ name: "limit", in: "query" }] },
      post: { requestBody: { content: {} } },
    },
    "/users/{id}": {
      parameters: [{ name: "id", in: "path", required: true }],
      get: { operationId: "getUser" },
      delete: {},
    },
    "/health": { get: {} },
  },
};

test("parseOperations flattens every method", () => {
  const operations = parseOperations(OPENAPI);
  assert.equal(operations.length, 5);
  const getUser = operations.find((operation) => operation.method === "GET" && operation.path === "/users/{id}");
  assert.equal(getUser.operationId, "getUser");
  assert.equal(getUser.parameters.length, 1);
  assert.equal(operations.find((o) => o.method === "POST").hasBody, true);
  assert.equal(operations.some((o) => o.method === "PARAMETERS"), false);
});

test("parseOperations tolerates missing paths", () => {
  assert.deepEqual(parseOperations({}), []);
  assert.deepEqual(parseOperations(null), []);
});

async function makeApp() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-discover-"));
  await mkdir(path.join(dir, "frontend", "src", "screens"), { recursive: true });
  await mkdir(path.join(dir, "backend"), { recursive: true });
  await writeFile(
    path.join(dir, "frontend", "package.json"),
    JSON.stringify({ name: "demo-ui", dependencies: { react: "^18", vite: "^5" } }),
  );
  await writeFile(
    path.join(dir, "frontend", "src", "screens", "App.tsx"),
    `export function App() {
      return (
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/tickets" element={<Tickets />} />
          <Route path="/tickets/:ticketId" element={<Ticket />} />
        </Routes>
      );
    }`,
  );
  await writeFile(path.join(dir, "backend", "requirements.txt"), "fastapi\nuvicorn\n");
  await writeFile(path.join(dir, "openapi.json"), JSON.stringify(OPENAPI));
  return dir;
}

test("discoverApp finds surfaces, screens, and operations", async () => {
  const dir = await makeApp();
  try {
    const config = structuredClone(DEFAULT_CONFIG);
    config.web.baseURL = "http://127.0.0.1:5173";
    config.api.baseURL = "http://127.0.0.1:8000";
    const manifest = await discoverApp(dir, config);

    assert.deepEqual(manifest.surfaces, ["rest_api", "web_ui"]);
    assert.equal(manifest.web.frontendDir, "frontend");
    assert.equal(manifest.api.operations.length, 5);
    assert.deepEqual(
      manifest.web.screens.map((screen) => screen.path),
      ["/", "/tickets", "/tickets/:ticketId"],
    );
    assert.equal(manifest.web.screens.find((screen) => screen.dynamic).resolvedPath, "/tickets/1");
    assert.deepEqual(
      manifest.warnings,
      ["1 dynamic screen(s) use sample value \"1\""],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("discoverApp honours configured screens and declared factory surfaces", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-configured-"));
  try {
    await mkdir(path.join(dir, ".factory"), { recursive: true });
    await writeFile(
      path.join(dir, ".factory", "config.json"),
      JSON.stringify({ factory: { qa: { surfaces: ["cli", "worker"] } } }),
    );
    const config = structuredClone(DEFAULT_CONFIG);
    config.web.screens = ["/a", "/b"];
    const manifest = await discoverApp(dir, config);
    assert.ok(manifest.surfaces.includes("cli"));
    assert.ok(manifest.surfaces.includes("worker"));
    assert.deepEqual(
      manifest.web.screens.map((screen) => screen.path),
      ["/a", "/b"],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
