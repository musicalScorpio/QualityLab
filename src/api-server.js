import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { applyWebTarget, loadConfig } from "./config.js";
import { executeQualityRun } from "./orchestrator.js";
import { QualityStore, defaultDatabasePath } from "./store.js";
import { SUITES } from "./suites/index.js";

const OPENAPI = {
  openapi: "3.1.0",
  info: { title: "QualityLab API", version: "1.0.0" },
  paths: {
    "/health": { get: { summary: "Liveness", responses: { 200: { description: "Alive" } } } },
    "/ready": { get: { summary: "Readiness", responses: { 200: { description: "Ready" } } } },
    "/api/v1/runs": {
      get: { summary: "List runs", responses: { 200: { description: "Run page" } } },
      post: { summary: "Start a run", responses: { 202: { description: "Run accepted" } } },
    },
    "/api/v1/runs/{runId}": { get: { summary: "Get a run", responses: { 200: { description: "Run" }, 404: { description: "Not found" } } } },
    "/api/v1/runs/{runId}/events": { get: { summary: "List run events", responses: { 200: { description: "Event page" } } } },
    "/api/v1/runs/{runId}/events/stream": { get: { summary: "Stream run events with SSE", responses: { 200: { description: "Event stream" } } } },
  },
  components: { securitySchemes: { bearerAuth: { type: "http", scheme: "bearer" } } },
};

for (const [resource, summary] of [
  ["summary", "Get run summary"], ["phases", "List run phases"], ["logs", "Read sanitized run log"],
  ["intake", "Get intake interview and preliminary test recommendation"], ["application-model", "Get application intelligence model"], ["reasoning", "Get the agentic test-selection decision record"], ["test-plan", "Get generated test plan"],
  ["tests", "List executed tests"], ["coverage", "Get coverage accounting"], ["findings", "List run findings"],
  ["mutations", "List mutation results"], ["evals", "List application eval results"], ["evaluations", "Get post-run holdout evaluation results"], ["artifacts", "List run artifacts"],
]) {
  OPENAPI.paths[`/api/v1/runs/{runId}/${resource}`] = { get: { summary, security: [{ bearerAuth: [] }], responses: { 200: { description: "Successful response" }, 404: { description: "Run not found" } } } };
}
OPENAPI.paths["/api/v1/findings"] = { get: { summary: "List findings across runs", security: [{ bearerAuth: [] }], responses: { 200: { description: "Finding page" } } } };
OPENAPI.paths["/api/v1/findings/{findingId}"] = { get: { summary: "Get a finding", security: [{ bearerAuth: [] }], responses: { 200: { description: "Finding" }, 404: { description: "Not found" } } } };
OPENAPI.paths["/api/v1/artifacts/{artifactId}"] = { get: { summary: "Download an artifact", security: [{ bearerAuth: [] }], responses: { 200: { description: "Artifact bytes" }, 404: { description: "Not found" } } } };

function send(res, status, body, headers = {}) {
  const data = body == null ? "" : JSON.stringify(body, null, 2);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(data), "x-content-type-options": "nosniff", ...headers });
  res.end(data);
}

function sendText(res, status, body, contentType = "text/plain; charset=utf-8") {
  const data = String(body ?? "");
  res.writeHead(status, { "content-type": contentType, "content-length": Buffer.byteLength(data), "x-content-type-options": "nosniff" });
  res.end(data);
}

function problem(res, status, title, detail, requestId) {
  send(res, status, { type: "about:blank", title, status, detail, request_id: requestId }, { "content-type": "application/problem+json; charset=utf-8" });
}

async function readJson(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("Request body exceeds limit"), { status: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("Request body must be valid JSON"), { status: 400 }); }
}

function authorized(req, token) {
  if (!token) return true;
  return req.headers.authorization === `Bearer ${token}`;
}

function safeArtifact(projectDir, relativePath) {
  const root = path.resolve(projectDir, ".qualitylab", "runs");
  const file = path.resolve(projectDir, relativePath);
  if (!file.startsWith(`${root}${path.sep}`)) return null;
  return file;
}

function validHttpUrl(value, field) {
  if (value == null) return null;
  let parsed;
  try { parsed = new URL(String(value)); } catch { throw Object.assign(new Error(`${field} must be an absolute URL`), { status: 400 }); }
  if (!["http:", "https:"].includes(parsed.protocol)) throw Object.assign(new Error(`${field} must use http or https`), { status: 400 });
  return parsed.toString();
}

function validateRunRequest(body) {
  const profiles = new Set(["smoke", "standard", "deep", "attack", "release"]);
  if (body.profile && !profiles.has(body.profile)) throw Object.assign(new Error(`Unknown profile ${body.profile}`), { status: 400 });
  if (body.generation_provider && !["none", "codex", "opencode", "claude", "pi", "command"].includes(body.generation_provider)) throw Object.assign(new Error("generation_provider must be codex, opencode, claude, pi, command, or none"), { status: 400 });
  if (body.suites != null && !Array.isArray(body.suites)) throw Object.assign(new Error("suites must be an array"), { status: 400 });
  const known = new Set(SUITES.map((suite) => suite.name));
  const unknown = (body.suites || []).filter((suite) => typeof suite !== "string" || !known.has(suite));
  if (unknown.length) throw Object.assign(new Error(`Unknown suites: ${unknown.join(", ")}`), { status: 400 });
  if (body.minimum_generated_tests != null && (!Number.isInteger(body.minimum_generated_tests) || body.minimum_generated_tests < 1 || body.minimum_generated_tests > 100)) {
    throw Object.assign(new Error("minimum_generated_tests must be an integer from 1 to 100"), { status: 400 });
  }
  if (body.minimum_browser_tests != null && (!Number.isInteger(body.minimum_browser_tests) || body.minimum_browser_tests < 0 || body.minimum_browser_tests > 100)) {
    throw Object.assign(new Error("minimum_browser_tests must be an integer from 0 to 100"), { status: 400 });
  }
  if (body.clarification_answers != null && (typeof body.clarification_answers !== "object" || Array.isArray(body.clarification_answers))) {
    throw Object.assign(new Error("clarification_answers must be an object"), { status: 400 });
  }
  if (body.intake_answers != null && (typeof body.intake_answers !== "object" || Array.isArray(body.intake_answers))) {
    throw Object.assign(new Error("intake_answers must be an object"), { status: 400 });
  }
  return { ...body, web_url: validHttpUrl(body.web_url, "web_url"), api_url: validHttpUrl(body.api_url, "api_url") };
}

export async function startApiServer({ projectDir, host = "127.0.0.1", port = 8787, token = process.env.QUALITYLAB_API_TOKEN, log = () => {} }) {
  const root = path.resolve(projectDir);
  if (!["127.0.0.1", "::1", "localhost"].includes(host) && !token) {
    throw new Error("Remote API binding requires QUALITYLAB_API_TOKEN or --token");
  }
  const store = new QualityStore(defaultDatabasePath(root));
  const server = createServer(async (req, res) => {
    const requestId = randomUUID();
    res.setHeader("x-request-id", requestId);
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const parts = url.pathname.split("/").filter(Boolean);
    try {
      if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { status: "ok" });
      if (req.method === "GET" && url.pathname === "/ready") return send(res, 200, { status: "ready", database: store.file });
      if (req.method === "GET" && url.pathname === "/openapi.json") return send(res, 200, OPENAPI);
      if (!url.pathname.startsWith("/api/v1/")) return problem(res, 404, "Not Found", "Unknown endpoint", requestId);
      if (!authorized(req, token)) return problem(res, 401, "Unauthorized", "A valid bearer token is required", requestId);

      if (req.method === "GET" && url.pathname === "/api/v1/runs") {
        const runs = store.listRuns({ status: url.searchParams.get("status"), limit: url.searchParams.get("limit"), before: url.searchParams.get("before") });
        return send(res, 200, { items: runs, next_cursor: runs.length ? runs.at(-1).run_id : null });
      }
      if (req.method === "POST" && url.pathname === "/api/v1/runs") {
        const body = validateRunRequest(await readJson(req));
        const config = await loadConfig(root);
        if (["opencode", "claude", "pi"].includes(body.generation_provider)
          && (config.generation?.selection?.permissionGranted !== true || config.generation.selection.selected !== body.generation_provider)) {
          throw Object.assign(new Error(`generation_provider ${body.generation_provider} has not been approved; run qualitylab doctor interactively and select it first`), { status: 409 });
        }
        if (body.web_url) applyWebTarget(config, body.web_url);
        if (body.api_url) config.api.baseURL = String(body.api_url);
        if (body.generation_provider) config.generation.provider = String(body.generation_provider);
        if (body.require_generation === true) config.generation.required = true;
        if (body.minimum_generated_tests != null) config.generation.minimumTests = body.minimum_generated_tests;
        if (body.minimum_browser_tests != null) config.generation.minimumBrowserTests = body.minimum_browser_tests;
        if (body.intake_answers) config.intake.answers = { ...(config.intake?.answers || {}), ...body.intake_answers };
        if (body.clarification_answers) config.clarifications.answers = { ...(config.clarifications?.answers || {}), ...body.clarification_answers };
        const created = await new Promise((resolve, reject) => {
          const execution = executeQualityRun({
            projectDir: root,
            config,
            profile: body.profile || "standard",
            suiteNames: Array.isArray(body.suites) ? body.suites : null,
            log,
            onCreated: resolve,
          });
          execution.catch((error) => {
            log(`run ${error.runId || "unknown"} failed: ${error.message}`);
            reject(error);
          });
        });
        return send(res, 202, { run_id: created.runId, status: "created", links: { self: `/api/v1/runs/${created.runId}`, events: `/api/v1/runs/${created.runId}/events` } }, { location: `/api/v1/runs/${created.runId}` });
      }

      if (parts[2] === "runs" && parts[3]) {
        const runId = parts[3];
        const run = store.getRun(runId);
        if (!run) return problem(res, 404, "Run Not Found", `Unknown run ${runId}`, requestId);
        if (req.method === "GET" && parts.length === 4) return send(res, 200, run);
        if (req.method === "GET" && parts[4] === "summary") return send(res, 200, run.summary || { status: run.status });
        if (req.method === "GET" && parts[4] === "phases") return send(res, 200, { items: store.getPhases(runId) });
        if (req.method === "GET" && parts[4] === "application-model") return send(res, 200, store.getApplicationModel(runId) || {});
        if (req.method === "GET" && parts[4] === "reasoning") return send(res, 200, store.getTestPlan(runId)?.reasoning || {});
        if (req.method === "GET" && parts[4] === "test-plan") return send(res, 200, store.getTestPlan(runId) || {});
        if (req.method === "GET" && parts[4] === "intake") {
          const intakeFile = path.join(root, ".qualitylab", "runs", runId, "intake", "intake-record.json");
          const recommendationFile = path.join(root, ".qualitylab", "runs", runId, "intake", "preliminary-test-recommendation.json");
          if (!existsSync(intakeFile) || !existsSync(recommendationFile)) return problem(res, 404, "Intake Not Found", "The run intake is unavailable", requestId);
          return send(res, 200, { intake: JSON.parse(readFileSync(intakeFile, "utf8")), preliminary_recommendation: JSON.parse(readFileSync(recommendationFile, "utf8")) });
        }
        if (req.method === "GET" && parts[4] === "tests") return send(res, 200, { items: store.getTests(runId, { suite: url.searchParams.get("suite"), status: url.searchParams.get("status") }) });
        if (req.method === "GET" && parts[4] === "findings") return send(res, 200, { items: store.getFindings(runId, { severity: url.searchParams.get("severity"), status: url.searchParams.get("status") }) });
        if (req.method === "GET" && parts[4] === "artifacts") return send(res, 200, { items: store.getArtifacts(runId) });
        if (req.method === "GET" && parts[4] === "mutations") return send(res, 200, { items: store.getTests(runId, { suite: "mutation", status: url.searchParams.get("status") }) });
        if (req.method === "GET" && parts[4] === "evals") return send(res, 200, { items: store.getTests(runId, { suite: "evals", status: url.searchParams.get("status") }) });
        if (req.method === "GET" && parts[4] === "evaluations") {
          const file = path.join(root, ".qualitylab", "runs", runId, "evaluations", "evaluation-summary.json");
          return existsSync(file) ? send(res, 200, JSON.parse(readFileSync(file, "utf8"))) : send(res, 200, { enabled: false, status: "not-configured", datasets: [] });
        }
        if (req.method === "GET" && parts[4] === "coverage") {
          const plan = store.getTestPlan(runId) || {};
          const tests = store.getTests(runId);
          const bySuite = {};
          for (const test of tests) {
            bySuite[test.suite] ||= { total: 0, passed: 0, failed: 0, skipped: 0 };
            bySuite[test.suite].total += 1;
            bySuite[test.suite][test.status] = (bySuite[test.suite][test.status] || 0) + 1;
          }
          return send(res, 200, { targets: plan.coverageTargets || {}, planned_cases: plan.cases?.length || 0, executed_tests: tests.length, suites: bySuite, not_applicable_suites: plan.notApplicableSuites || [] });
        }
        if (req.method === "GET" && parts[4] === "logs") {
          const file = path.join(root, ".qualitylab", "runs", runId, "qualitylab.log");
          if (!existsSync(file)) return problem(res, 404, "Log Not Found", "The run log is unavailable", requestId);
          const lines = readFileSync(file, "utf8").split("\n");
          const tail = Math.max(1, Math.min(Number(url.searchParams.get("tail")) || 500, 10000));
          return sendText(res, 200, lines.slice(-tail).join("\n"));
        }
        if (req.method === "GET" && parts[4] === "events" && parts[5] === "stream") {
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
          let after = Number(req.headers["last-event-id"] || url.searchParams.get("after") || 0);
          const emit = () => {
            for (const event of store.getEvents(runId, { after, limit: 500 })) {
              after = event.sequence;
              res.write(`id: ${event.sequence}\nevent: ${event.event}\ndata: ${JSON.stringify(event)}\n\n`);
            }
          };
          emit();
          const timer = setInterval(emit, 500);
          req.on("close", () => clearInterval(timer));
          return;
        }
        if (req.method === "GET" && parts[4] === "events") {
          const items = store.getEvents(runId, { after: url.searchParams.get("after"), limit: url.searchParams.get("limit") });
          return send(res, 200, { items, next_cursor: items.length ? items.at(-1).sequence : null });
        }
      }

      if (req.method === "GET" && url.pathname === "/api/v1/findings") {
        return send(res, 200, { items: store.getFindings(null, { severity: url.searchParams.get("severity"), status: url.searchParams.get("status") }) });
      }
      if (req.method === "GET" && parts[2] === "findings" && parts[3]) {
        const finding = store.getFinding(parts[3]);
        return finding ? send(res, 200, finding) : problem(res, 404, "Finding Not Found", `Unknown finding ${parts[3]}`, requestId);
      }
      if (req.method === "GET" && parts[2] === "artifacts" && parts[3]) {
        const artifact = store.getArtifact(parts[3]);
        if (!artifact) return problem(res, 404, "Artifact Not Found", `Unknown artifact ${parts[3]}`, requestId);
        const file = safeArtifact(root, artifact.relative_path);
        if (!file || !existsSync(file)) return problem(res, 404, "Artifact File Missing", "The artifact metadata exists but its file is unavailable", requestId);
        const info = statSync(file);
        res.writeHead(200, { "content-type": artifact.content_type || "application/octet-stream", "content-length": info.size, "content-disposition": `attachment; filename="${path.basename(file).replaceAll('"', '')}"`, "x-content-type-options": "nosniff" });
        return createReadStream(file).pipe(res);
      }
      return problem(res, 404, "Not Found", "Unknown endpoint", requestId);
    } catch (error) {
      log(`API ${requestId}: ${error.stack || error.message}`);
      return problem(res, error.status || 500, error.status ? "Bad Request" : "Internal Server Error", error.message, requestId);
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  const bound = server.address();
  const actualPort = typeof bound === "object" && bound ? bound.port : port;
  log(`QualityLab API listening on http://${host}:${actualPort}`);
  return {
    server,
    address: `http://${host}:${actualPort}`,
    async close() {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      store.close();
    },
  };
}
