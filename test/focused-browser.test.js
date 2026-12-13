import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openBrowser } from "../src/browser.js";
import { main } from "../src/cli.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { generatedScenarioKey } from "../src/generator.js";
import { executeQualityRun } from "../src/orchestrator.js";
import { classifyFailure } from "../src/report.js";
import { generatedSuite } from "../src/suites/generated.js";

async function withFixture(handler, inspect) {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-focused-"));
  const server = createServer(handler);
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    await inspect(root, `http://127.0.0.1:${server.address().port}`);
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
}

test("discovery and E2E exercise shared controls once and retain distinct page-local actions", async () => {
  const clicks = [];
  await withFixture((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/event") {
      clicks.push(url.searchParams.get("control"));
      res.end("ok");
      return;
    }
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><title>Fixture</title>
      <header><nav><a href="/">Home</a> <a href="/next">Next</a>
        <button data-testid="menu" aria-expanded="false">Menu</button></nav></header>
      <main><h1>Fixture</h1><button data-testid="details" aria-expanded="false">Details</button></main>
      <script>
        for (const button of document.querySelectorAll("button")) {
          button.onclick = () => {
            button.setAttribute("aria-expanded", "true");
            fetch("/event?control=" + (button.closest("header") ? "shared" : location.pathname));
          };
        }
      </script>`);
  }, async (root, baseURL) => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.web.baseURL = baseURL;
    config.web.maxPages = 2;
    config.auth = null;
    config.generation.provider = "none";
    config.evidence.screenshots = "none";
    config.evidence.traces = false;
    const result = await executeQualityRun({ projectDir: root, config, suiteNames: ["e2e"] });
    assert.deepEqual(clicks.toSorted(), ["/", "/next", "shared"]);
    const graph = JSON.parse(await readFile(path.join(result.runDir, "runtime-discovery.json"), "utf8"));
    assert.equal(graph.actions.filter((item) => item.label === "Menu" && item.attempted).length, 1);
    assert.ok(graph.actions.some((item) => item.label === "Menu" && item.status === "reused"));
    assert.match(await readFile(path.join(result.runDir, "events.jsonl"), "utf8"), /browser_exploration_reused/);
  });
});

test("focused screenshots are shared by content and browser checks wait for asynchronous results", async () => {
  await withFixture((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><title>Fixture</title><button id="details">Details</button><main></main>
      <script>document.querySelector("button").onclick = () => setTimeout(() => {
        document.querySelector("main").textContent = "Ready";
      }, 180);</script>`);
  }, async (root, baseURL) => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.web.baseURL = baseURL;
    config.auth = null;
    config.evidence.traces = false;
    const events = [];
    const registered = [];
    const run = {
      runDir: root,
      nextSequence: () => registered.length + 1,
      registerArtifact(file) { registered.push(file); return path.basename(file); },
      event(entry) { events.push(entry); },
    };
    const manifest = { root, web: { baseURL }, surfaces: ["web_ui"] };
    const session = await openBrowser(config, {}, manifest, run);
    try {
      const page = await session.newPage();
      await page.goto("/");
      const first = await session.capture(page, "first");
      const repeat = await session.capture(page, "same-image");
      assert.equal(first.artifactId, repeat.artifactId);
      await page.close();
      assert.equal(registered.length, 1);
      assert.equal(events.filter((entry) => entry.event === "screenshot_reused").length, 1);
      config.generatedTests = [{
        id: "QLG-READY", title: "Show details", objective: "Wait for the rendered result", kind: "browser",
        path: "/", mutates_state: false, destructive: false,
        actions: [{ type: "click", selector: "#details", value: null }],
        assertions: [{ type: "textContains", selector: "main", value: "Ready", path: null }],
      }];
      const checks = await generatedSuite({ config, ensureBrowser: async () => session });
      assert.equal(checks[0].status, "passed", checks[0].detail);
      assert.match(path.basename(registered.at(-1)), /QLG-READY-passed\.png$/);
      assert.equal(registered.length, 2);
      assert.ok(!events.some(({ data }) => data?.moment === "navigation" || data?.moment === "final"));
      config.generation.browserActionTimeoutMs = 500;
      config.generatedTests[0] = {
        ...config.generatedTests[0], id: "QLG-MISSING-OUTCOME",
        assertions: [{ type: "textContains", selector: "main", value: "Unexpected result", path: null }],
      };
      const [failure] = await generatedSuite({ config, ensureBrowser: async () => session });
      assert.equal(failure.status, "failed");
      assert.equal(classifyFailure("generated", failure), "generated-candidate");
    } finally { await session.close(); }
  });
});

test("scenario identity ignores wording and assertion order but preserves role and action values", () => {
  const definition = {
    id: "first", kind: "browser", identity: null, path: "/", request: null,
    actions: [{ type: "fill", selector: "#search", value: "one" }],
    assertions: [{ type: "status", value: 200 }, { type: "visible", selector: "main" }],
  };
  const alias = { ...definition, id: "second", title: "Different wording", identity: "user", assertions: definition.assertions.toReversed() };
  assert.equal(generatedScenarioKey(definition, "user"), generatedScenarioKey(alias, "user"));
  assert.notEqual(generatedScenarioKey(definition, "user"), generatedScenarioKey({ ...alias, identity: "admin" }, "user"));
  assert.notEqual(generatedScenarioKey(definition, "user"), generatedScenarioKey({ ...alias, actions: [{ ...definition.actions[0], value: "two" }] }, "user"));
});

test("agentic has no automatic test quota and honors an explicit floor", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-no-quota-"));
  const base = ["init", "--project", root, "--agentic"];
  try {
    assert.equal(await main(base), 0);
    const settings = async () => JSON.parse(await readFile(path.join(root, ".qualitylab.json"), "utf8")).generation;
    assert.equal((await settings()).minimumTests, 0);
    assert.equal((await settings()).required, true);
    assert.equal(await main([...base, "--force", "--test-count", "8"]), 0);
    assert.equal((await settings()).minimumTests, 8);
    assert.equal((await settings()).minimumBrowserTests, 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});
