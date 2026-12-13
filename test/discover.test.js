import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { discoverApp, parseOperations, parseWordPressOperations } from "../src/discover.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { filterOperations } from "../src/operations.js";

const OPENAPI = {
  openapi: "3.0.0",
  security: [{ bearerAuth: [] }],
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
  assert.deepEqual(getUser.security, [{ bearerAuth: [] }]);
  assert.equal(operations.find((o) => o.method === "POST").hasBody, true);
  assert.equal(operations.some((o) => o.method === "PARAMETERS"), false);
});

test("parseOperations tolerates missing paths", () => {
  assert.deepEqual(parseOperations({}), []);
  assert.deepEqual(parseOperations(null), []);
});

test("parseWordPressOperations inventories read and write methods with nested route regex", () => {
  const operations = parseWordPressOperations({ routes: {
    "/wp/v2/posts": { namespace: "wp/v2", methods: ["GET", "POST"], endpoints: [
      { methods: ["GET"], args: { page: { type: "integer", minimum: 1 } } },
      { methods: ["POST"], args: { title: { type: "string", required: true } } },
    ] },
    "/wp/v2/templates/(?P<id>([^/]+(?:/[^/]+)?)[/\\w%-]+)": { namespace: "wp/v2", methods: ["GET"], endpoints: [{ methods: ["GET"], args: {} }] },
  } });
  assert.equal(operations.length, 3);
  assert.ok(operations.some((operation) => operation.method === "POST" && operation.path === "/wp-json/wp/v2/posts"));
  assert.ok(operations.some((operation) => operation.path === "/wp-json/wp/v2/templates/{id}"));
  assert.ok(operations.every((operation) => operation.namespace === "wp/v2"));
  assert.equal(operations.find((operation) => operation.method === "GET" && operation.path === "/wp-json/wp/v2/posts").parameters[0].schema.minimum, 1);
});

test("WordPress operations can be restricted to relevant namespaces", () => {
  const operations = parseWordPressOperations({ routes: {
    "/workspace/v1/documents": { namespace: "workspace/v1", methods: ["GET"], endpoints: [{ methods: ["GET"], args: {} }] },
    "/akismet/v1/key": { namespace: "akismet/v1", methods: ["GET"], endpoints: [{ methods: ["GET"], args: {} }] },
  } });
  const selected = filterOperations(operations, { includeNamespaces: ["workspace/v1"] });
  assert.equal(selected.length, 1);
  assert.equal(selected[0].namespace, "workspace/v1");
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

test("discoverApp treats a URL-only target as a black-box web application", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-url-only-"));
  try {
    const config = structuredClone(DEFAULT_CONFIG);
    config.web.baseURL = "https://example.test";
    const manifest = await discoverApp(dir, config);
    assert.ok(manifest.surfaces.includes("web_ui"));
    assert.equal(manifest.web.baseURL, "https://example.test");
    assert.deepEqual(manifest.web.screens.map((screen) => screen.path), ["/"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
