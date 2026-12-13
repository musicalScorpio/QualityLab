import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DEFAULT_CONFIG } from "../src/config.js";
import { executeQualityRun } from "../src/orchestrator.js";
import { runQuality } from "../src/runner.js";

function page(title, body) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title></head>
<body>
  <header><nav aria-label="Primary"><a href="/">Home</a><a href="/next">Next</a></nav></header>
  <main><h1>${title}</h1>${body}</main>
  <script>document.querySelector('#details')?.addEventListener('click', (event) => { const panel=document.querySelector('#panel'); panel.hidden=false; event.currentTarget.setAttribute('aria-expanded','true'); });</script>
</body></html>`;
}

test("independent UI and API suites overlap and leave performance measurements in the serial lane", { timeout: 20000 }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-parallel-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const firstRequests = new Map();
  let overlapped = false;
  let timer;
  let pageRequests = 0;
  const firstArrivals = [];
  const generatedRequests = new Map();
  let generatedOverlapped = false;
  let generatedTimer;
  let outsideScopeRequests = 0;
  const server = createServer((req, res) => {
    if (req.url === "/page") pageRequests += 1;
    if (req.url === "/outside-scope.js") outsideScopeRequests += 1;
    if (!["/page", "/health", "/generated-page", "/generated-health"].includes(req.url)) { res.writeHead(404); res.end(); return; }
    const respond = (status) => {
      if (res.writableEnded) return;
      const isPage = req.url.endsWith("page");
      res.writeHead(status, { "content-type": isPage ? "text/html" : "application/json" });
      res.end(isPage
        ? `<!doctype html><title>Fixture</title><script src="http://localhost:${server.address().port}/outside-scope.js"></script><h1>Fixture</h1>`
        : '{"status":"ok"}');
    };
    if (req.url.startsWith("/generated-")) {
      generatedRequests.set(req.url, respond);
      if (generatedRequests.size === 2) {
        generatedOverlapped = true;
        clearTimeout(generatedTimer);
        for (const release of generatedRequests.values()) release(200);
      } else {
        generatedTimer = setTimeout(() => respond(503), 2500);
      }
      return;
    }
    if (overlapped) { respond(200); return; }
    firstRequests.set(req.url, respond);
    firstArrivals.push(performance.now());
    if (firstRequests.size === 2) {
      overlapped = true;
      clearTimeout(timer);
      for (const release of firstRequests.values()) release(200);
    } else {
      timer = setTimeout(() => respond(503), 2500);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  const config = structuredClone(DEFAULT_CONFIG);
  config.evidence = { screenshots: "none", traces: false };
  config.execution.requestsPerSecondPerHost = 5;
  config.performance.maxNavigationMs = 5000;
  config.generatedTests = [
    { id: "QLG-API", title: "Read health", kind: "http", request: { method: "GET", path: "/generated-health" },
      assertions: [{ type: "status", value: 200 }] },
    { id: "QLG-UI", title: "Open a page", kind: "browser", path: "/generated-page", actions: [],
      assertions: [{ type: "titleContains", value: "Fixture" }] },
  ];
  const manifest = {
    root, name: "Parallel fixture", surfaces: ["web_ui", "rest_api"],
    web: { baseURL, screens: [{ path: "/page", resolvedPath: "/page" }] },
    api: { baseURL, operations: [{ method: "GET", path: "/health", responseStatuses: ["200"] }] },
  };
  const result = await runQuality({ projectDir: root, config, manifest, suiteNames: ["api", "ui", "performance", "generated"] });
  assert.equal(overlapped, true);
  assert.equal(generatedOverlapped, true);
  assert.ok(firstArrivals[1] - firstArrivals[0] >= 150, "UI and API share the same per-host request budget");
  assert.equal(result.status, "passed");
  assert.equal(pageRequests, 2);
  assert.equal(outsideScopeRequests, 0);
  assert.deepEqual(result.suites.map(({ name }) => name), ["api", "ui", "performance", "generated"]);
});

test("black-box browser platform executes its generic web engines end to end", { timeout: 120000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-browser-platform-"));
  const server = createServer((req, res) => {
    if (req.url === "/robots.txt") return res.end("User-agent: *");
    if (req.url === "/sitemap.xml") return res.end(`<urlset><url><loc>http://127.0.0.1:${server.address().port}/from-sitemap</loc></url></urlset>`);
    if (req.url === "/from-sitemap") return res.end(page("Sitemap", "<p>Found by automatic discovery.</p>"));
    const html = req.url?.startsWith("/next")
      ? page("Next", '<p>Second screen.</p><a href="/">Return home</a>')
      : page("Home", `
          <p>Generic fixture for QualityLab.</p>
          <button id="details" type="button" aria-expanded="false">Show details</button>
          <section id="panel" hidden><h2>Details</h2><p>Visible state changed.</p></section>
          <form><label for="name">Name</label><input id="name" name="name" required maxlength="20">
          <label for="quantity">Quantity</label><input id="quantity" name="quantity" type="number" min="1" max="5"></form>`);
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": "default-src 'self' 'unsafe-inline'",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "permissions-policy": "camera=(), microphone=()",
    });
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    const config = structuredClone(DEFAULT_CONFIG);
    config.name = "generic-black-box-fixture";
    config.web.baseURL = `http://127.0.0.1:${port}`;
    config.web.screens = ["/"];
    config.web.styleExpectations = [{ path: "/", selector: "h1", css: { "font-weight": "700" } }];
    config.web.timeoutMs = 5000;
    config.generation.provider = "none";
    config.execution.failOnSkipped = false;
    config.evidence.screenshots = "focused";
    config.a11y.tags = ["wcag2a", "wcag2aa"];
    config.performance.maxNavigationMs = 5000;
    // This fixture verifies the platform integration with the browser installed in CI;
    // dedicated compatibility tests and doctor cover the configured multi-browser matrix.
    config.compatibility.browsers = ["chromium"];
    const suites = ["ui", "e2e", "accessibility", "adversarial", "gherkin", "performance", "concurrency", "compatibility", "boundary"];
    const result = await executeQualityRun({ projectDir: root, config, profile: "standard", suiteNames: suites });
    assert.equal(result.status, "passed", result.suites.flatMap((suite) => suite.checks.filter((check) => check.status === "failed")).map((check) => `${check.name}: ${check.detail}`).join("\n"));
    assert.deepEqual(new Set(result.suites.map((suite) => suite.name)), new Set(suites));
    assert.ok(result.summary.passed >= 20);
    assert.ok(result.manifest.screens >= 2, "runtime exploration should add the linked screen");
    assert.ok(result.suites.find((suite) => suite.name === "ui").checks.some((check) =>
      check.name === "computed styles / h1" && check.status === "passed"));
    assert.match(await readFile(result.discoveryReport, "utf8"), /\/from-sitemap/);
    const events = (await readFile(path.join(result.runDir, "events.jsonl"), "utf8")).trim().split("\n").map(JSON.parse);
    assert.ok(events.some((event) => event.event === "browser_exploration_reused"));
    const screenshots = events.filter((event) => event.event === "screenshot_captured");
    assert.ok(screenshots.length > 0);
    assert.ok(screenshots.every((event) => !event.suite.startsWith("runtime-discovery")));
    assert.ok(result.findings.length === 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test("discovery-only mode stops before tests and full runs defer authorized writes to execution", { timeout: 75000 }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-discovery-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let origin;
  let writes = 0;
  const server = createServer((req, res) => {
    if (req.method === "POST") {
      writes++;
      res.writeHead(204);
      return res.end();
    }
    if (req.url === "/robots.txt") return res.end(`Disallow: /never-visit\nSitemap: ${origin}/catalog.xml\nSitemap: https://elsewhere.invalid/foreign.xml\n`);
    if (req.url === "/sitemap.xml") return res.end(`<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${origin}/catalog.xml</loc></sitemap></sitemapindex>`);
    if (req.url === "/catalog.xml") return res.end(`<urlset><url><loc>${origin}/from-sitemap</loc></url></urlset>`);
    if (req.url === "/from-sitemap") return res.end(page("Sitemap route", "<p>Found via the XML sitemap.</p>"));
    if (req.url !== "/") { res.writeHead(404); return res.end(); }
    res.end(page("Home", `
      <button id="details" type="button" aria-expanded="false">Show details</button>
      <button id="add" type="button" aria-pressed="false">Add sample record</button>
      <section id="panel" hidden><button type="button">Choose option</button></section>
      <script>
        document.querySelector('#details').addEventListener('click', () => fetch('/write', { method: 'POST' }).catch(() => {}));
        document.querySelector('#add').addEventListener('click', async (event) => {
          const button = event.currentTarget;
          await fetch('/write', { method: 'POST' });
          button.setAttribute('aria-pressed', 'true');
          button.textContent = 'Sample added';
        });
      </script>
    `));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  origin = `http://127.0.0.1:${server.address().port}`;
  const config = structuredClone(DEFAULT_CONFIG);
  config.web.baseURL = origin;
  config.generation.required = true;
  config.generation.codex = { executable: "unavailable-codex-fixture" };
  const result = await executeQualityRun({ projectDir: root, config, discoveryOnly: true });
  const graph = JSON.parse(await readFile(path.join(result.runDir, "runtime-discovery.json"), "utf8"));
  assert.equal(result.mode, "discovery");
  assert.ok(graph.pages.some((entry) => entry.path === "/from-sitemap"));
  assert.ok(graph.pages.some((entry) => entry.presentation.styles.some((item) => item.fontFamily && item.color)));
  assert.ok(graph.actions.some((action) => action.observed?.visibleButtons.some(({ label }) => label === "Choose option")));
  assert.ok(graph.actions.some((action) => action.label === "Show details" &&
    action.status === "skipped" && action.detail.includes("Discovery blocked")));
  const metadata = JSON.parse(await readFile(path.join(result.runDir, "runtime-discovery", "site-metadata.json"), "utf8"));
  assert.deepEqual(metadata.candidatePaths, ["/from-sitemap"]);
  assert.ok(metadata.documents.some((item) => item.path === "/catalog.xml" && item.kind === "sitemap"));
  assert.equal(writes, 0);
  assert.deepEqual(await readdir(path.join(result.runDir, "screenshots")), []);
  assert.deepEqual(await readdir(path.join(result.runDir, "traces")), []);
  assert.deepEqual(await readdir(path.join(result.runDir, "generated-tests")), []);
  assert.match(await readFile(result.reportFile, "utf8"), /\/from-sitemap/);
  config.generation.provider = "none";
  config.generation.required = false;
  config.safety.allowDataMutation = true;
  const full = await executeQualityRun({ projectDir: root, config, suiteNames: ["e2e"] });
  assert.equal(writes, 1);
  assert.ok(full.suites.find((suite) => suite.name === "e2e").checks.some((check) =>
    check.name.includes("Add sample record") && check.status === "passed"));
});
