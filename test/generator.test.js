import assert from "node:assert/strict";
import test from "node:test";
import { generateTests, persistGeneratedTests, validateGenerated } from "../src/generator.js";
import { generatedSuite } from "../src/suites/generated.js";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeFileSync } from "node:fs";

function fakeRunContext() {
  const written = [];
  return { written, writeJson(name, value) { written.push({ name, value }); } };
}

test("generator none keeps deterministic execution available", async () => {
  const runContext = fakeRunContext();
  const result = await generateTests({ config: { generation: { provider: "none" } }, projectDir: "/tmp", runContext, model: {}, plan: {} });
  assert.equal(result.provider, "none");
  assert.deepEqual(result.tests, []);
  assert.equal(runContext.written[0].name, "generated-tests/generated-tests.json");
});

test("required generation fails closed when provider is none", async () => {
  await assert.rejects(
    generateTests({ config: { generation: { provider: "none", required: true } }, projectDir: "/tmp", runContext: fakeRunContext(), model: {}, plan: {} }),
    /generation is required/i,
  );
});

test("provider output cannot disguise mutating requests or inject credential fields", () => {
  const base = {
    notes: [],
    tests: [{
      id: "QLG-POST", suite: "generated", title: "Create", objective: "Create a record", kind: "http", identity: null,
      risk_ids: [], requirement_ids: [], preconditions: [], mutates_state: false, destructive: false,
      request: { method: "POST", path: "/records", headers: [], query: [], body: { name: "test" } },
      path: null, actions: [], assertions: [{ type: "status", value: 201, selector: null, path: null }],
    }],
  };
  assert.throws(() => validateGenerated(structuredClone(base)), /must mark POST as mutates_state/);
  const valid = structuredClone(base);
  valid.tests[0].mutates_state = true;
  assert.equal(validateGenerated(valid).tests[0].request.body.name, "test");
  const credential = structuredClone(valid);
  credential.tests[0].request.body = { api_key: "forbidden" };
  assert.throws(() => validateGenerated(credential), /forbidden credential field/);
  const missingIdentity = structuredClone(valid);
  delete missingIdentity.tests[0].identity;
  assert.throws(() => validateGenerated(missingIdentity), /missing required fields: identity/);
});

test("provider output cannot disguise state-changing browser actions", () => {
  const browser = { notes: [], tests: [{
    id: "QLG-CART", suite: "generated", title: "Cart", objective: "Add a product", kind: "browser", identity: null,
    risk_ids: [], requirement_ids: [], preconditions: [], mutates_state: false, destructive: false,
    request: null, path: "/products", actions: [{ type: "click", selector: "role=button[name='Add to cart']", value: null }],
    assertions: [{ type: "visible", value: null, selector: "[data-testid=cart-count]", path: null }],
  }] };
  assert.throws(() => validateGenerated(browser), /must mark the state-changing action as mutates_state/);
});

test("generated browser navigation and search can proceed to runtime read-only verification", () => {
  const testCase = {
    id: "QLG-NAVIGATION", suite: "ui", title: "Open the registration form", objective: "Check that form navigation is available",
    kind: "browser", identity: null, risk_ids: [], requirement_ids: [], preconditions: [], mutates_state: false, destructive: false,
    path: "/", request: null, actions: [{ type: "click", selector: "a[href='#/auth/register']", value: null }],
    assertions: [{ type: "visible", value: null, selector: "form", path: null }],
  };
  const validate = (test) => validateGenerated({ notes: [], tests: [test] });
  assert.doesNotThrow(() => validate(testCase));
  const withAction = (action) => ({ ...testCase, actions: [action] });
  assert.doesNotThrow(() => validate(withAction({ type: "press", selector: "a[href='#/auth/register']", value: "Enter" })));
  assert.doesNotThrow(() => validate(withAction({ type: "click", selector: "[data-test='search-submit']", value: null })));
  assert.throws(() => validate(withAction({ type: "click", selector: "button[type=submit]", value: null })), /must mark the state-changing action/);
  assert.throws(() => validate(withAction({ type: "click", selector: "a[href='/delete/register']", value: null })), /must mark the state-changing action/);
});

test("browser DSL accepts executable journey and visual-geometry oracles", () => {
  const value = { notes: [], tests: [{
    id: "QLG-LAYOUT", suite: "generated", title: "Responsive result layout", objective: "Verify the completed result has stable geometry", kind: "browser", identity: null,
    risk_ids: [], requirement_ids: [], preconditions: [], mutates_state: false, destructive: false,
    request: null, path: "/search",
    actions: [
      { type: "fill", selector: "[data-testid=query]", value: "unicode ☃" },
      { type: "click", selector: "role=button[name='Search']", value: null },
      { type: "waitFor", selector: "[data-testid=results]", value: "visible" },
      { type: "hover", selector: "[data-testid=first-result]", value: null },
    ],
    assertions: [
      { type: "valueEquals", value: "unicode ☃", selector: "[data-testid=query]", path: null },
      { type: "countEquals", value: 1, selector: "[data-testid=results]", path: null },
      { type: "attributeEquals", value: "polite", selector: "[data-testid=results]", path: "aria-live" },
      { type: "noBrokenImages", value: null, selector: null, path: null },
      { type: "noHorizontalOverflow", value: 0, selector: null, path: null },
      { type: "noOverlap", value: null, selector: "[data-testid=results]", path: "[data-testid=footer]" },
      { type: "networkResponse", value: 200, selector: "GET", path: "/api/search" },
    ],
  }] };
  assert.equal(validateGenerated(value).tests[0].assertions.length, 7);
});

test("standalone Playwright mirror authenticates from environment references", async () => {
  const projectDir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-playwright-mirror-"));
  try {
    const testCase = {
      id: "QLG-PROTECTED", suite: "generated", title: "Protected page", objective: "Verify authenticated content", kind: "browser", identity: null,
      risk_ids: [], requirement_ids: [], preconditions: [], mutates_state: false, destructive: false,
      request: null, path: "/account", actions: [], assertions: [{ type: "visible", value: null, selector: "[data-testid=account]", path: null }],
    };
    await persistGeneratedTests({
      projectDir,
      runContext: { runId: "run-auth" },
      tests: [testCase],
      config: {
        web: { baseURL: "https://example.test", timeoutMs: 5000 },
        generation: { provider: "codex" },
        auth: { browserForm: {
          loginPath: "/login",
          fields: [{ selector: "#email", env: "QL_USER" }, { selector: "#password", env: "QL_PASSWORD" }],
          submitSelector: "button[type=submit]",
          success: { urlPattern: "/account" },
        } },
      },
    });
    const source = await readFile(path.join(projectDir, ".qualitylab", "generated-tests", "playwright", "latest.spec.mjs"), "utf8");
    assert.match(source, /async function authenticate/);
    assert.match(source, /QL_USER/);
    assert.match(source, /QL_PASSWORD/);
    assert.doesNotMatch(source, /fixture-secret|test-secret-token/);
  } finally { await rm(projectDir, { recursive: true, force: true }); }
});

test("optional Codex generation falls back to deterministic suites when unavailable", async () => {
  const result = await generateTests({
    config: { generation: { provider: "codex", required: false, fallbackToDeterministic: true, codex: { executable: "/definitely/missing/qualitylab-codex" } }, safety: {} },
    projectDir: "/tmp",
    runContext: fakeRunContext(),
    model: {},
    plan: {},
  });
  assert.equal(result.provider, "codex");
  assert.equal(result.available, false);
  assert.deepEqual(result.tests, []);
  assert.match(result.notes[0], /deterministic suites continued/i);
});

test("generated HTTP DSL executes objective assertions", async () => {
  const checks = await generatedSuite({
    config: {
      safety: { allowDataMutation: false },
      generatedTests: [{
        id: "QLG-HEALTH", title: "Health is ready", objective: "Validate readiness", kind: "http", risk_ids: [], requirement_ids: [], mutates_state: false, destructive: false,
        request: { method: "GET", path: "/health", headers: [], query: [], body: null }, actions: [],
        assertions: [
          { type: "status", value: 200, selector: null, path: null },
          { type: "jsonPathEquals", value: "ok", selector: null, path: "status" },
          { type: "jsonPathEquals", value: "ok", selector: null, path: "$.status" },
        ],
      }],
    },
    http: { async request() { return { status: 200, text: '{"status":"ok"}', json: { status: "ok" } }; } },
    session: null,
  });
  assert.equal(checks[0].status, "passed");
  assert.equal(checks[0].testId, "QLG-HEALTH");
});

test("generated state mutations fail closed without explicit safety authorization", async () => {
  const checks = await generatedSuite({
    config: {
      safety: { allowDataMutation: false, allowDestructive: false },
      generatedTests: [{
        id: "QLG-PUBLISH", title: "Publish report", objective: "Exercise document state", kind: "browser", risk_ids: [], requirement_ids: ["AC-009.01"],
        preconditions: [], mutates_state: true, destructive: false, request: null, path: "/reports", actions: [{ type: "click", selector: "button", value: null }],
        assertions: [{ type: "visible", value: null, selector: "[data-testid=published-state]", path: null }],
      }],
    },
    session: { async newPage() { throw new Error("browser must not be reached"); } },
  });
  assert.equal(checks[0].status, "failed");
  assert.match(checks[0].detail, /allowDataMutation=false/);
});

test("Codex strict schema round-trips request bodies and budgets runtime evidence after requirements", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-codex-"));
  const runDir = path.join(dir, ".qualitylab", "runs", "test");
  await mkdir(path.join(runDir, "generated-tests"), { recursive: true });
  await mkdir(path.join(runDir, "logs"), { recursive: true });
  const executable = path.join(dir, "fake-codex");
  await writeFile(executable, `#!/usr/bin/env node
const fs=require("fs");
const args=process.argv.slice(2);
if(args[0]==="debug"&&args[1]==="models"){process.stdout.write(JSON.stringify({models:[]}));process.exit(0);}
const assert=require("node:assert/strict");
const schema=JSON.parse(fs.readFileSync(args[args.indexOf("--output-schema")+1], "utf8"));
assert.deepEqual(schema.properties.tests.items.properties.request.properties.body.type, ["string","null"]);
const prompt=args.at(-1);
const context=JSON.parse(prompt.split("\\n\\n")[1]);
assert.equal(context.generationTarget.minimumTests, 1);
assert.equal(context.application.requirements.userStories[0].id, "REQ-001");
assert.equal(context.application.web.runtimeGraph, undefined);
assert.match(prompt, /Runtime evidence excerpt:/);
assert.ok(Buffer.byteLength(prompt) < 82000);
const output=args[args.indexOf("--output-last-message")+1];
const body=JSON.stringify({name:"Example",details:{labels:["demo"],active:true}});
fs.writeFileSync(output, JSON.stringify({notes:["generated"],tests:[{id:"QLG-FAKE",suite:"api",title:"Create sample record",objective:"Verify record creation",kind:"http",identity:null,risk_ids:[],requirement_ids:["REQ-001"],preconditions:[],mutates_state:true,destructive:false,request:{method:"POST",path:"/records",headers:[],query:[],body},path:null,actions:[],assertions:[{type:"status",value:201,selector:null,path:null}]}]}));
`, "utf8");
  await chmod(executable, 0o755);
  const runContext = {
    runDir,
    asyncWrite: [],
    writeJson(relative, value) { writeFileSync(path.join(runDir, relative), JSON.stringify(value)); },
    writeText(relative, value) { writeFileSync(path.join(runDir, relative), value); },
  };
  try {
    const result = await generateTests({
      config: { generation: { provider: "codex", required: true, codex: { executable } }, safety: { allowDataMutation: true } },
      projectDir: dir,
      runContext,
      model: {
        surfaces: ["rest_api"],
        web: { runtimeGraph: { pages: [{ path: "/", title: "Large evidence ".repeat(15000) }] } },
        requirements: { userStories: [{ id: "REQ-001", title: "Create a record" }] },
      },
      plan: { profile: "standard", suites: ["api"], coverageTargets: {} },
    });
    assert.equal(result.provider, "codex");
    assert.equal(result.tests[0].id, "QLG-FAKE");
    assert.deepEqual(result.tests[0].request.body, { name: "Example", details: { labels: ["demo"], active: true } });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("Codex retries once when a generated browser assertion omits a required locator", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-codex-validation-"));
  const runDir = path.join(dir, ".qualitylab", "runs", "test");
  await mkdir(path.join(runDir, "generated-tests"), { recursive: true });
  await mkdir(path.join(runDir, "logs"), { recursive: true });
  const executable = path.join(dir, "fake-codex");
  await writeFile(executable, `#!/usr/bin/env node
const fs = require("node:fs");
const assert = require("node:assert/strict");
const args = process.argv.slice(2);
const output = args[args.indexOf("--output-last-message") + 1];
const retry = output.endsWith("-retry.json");
if (retry) assert.match(args.at(-1), /noOverlap requires path/);
fs.writeFileSync(output, JSON.stringify({notes:[],tests:[{
  id:"QLG-LAYOUT",suite:"ui",title:"Check component layout",objective:"Keep the header clear of the sidebar",
  kind:"browser",identity:null,risk_ids:[],requirement_ids:[],preconditions:[],mutates_state:false,destructive:false,
  request:null,path:"/",actions:[],assertions:[{type:"noOverlap",selector:".header",path:retry?".sidebar":null,value:null}]
}]}));
`, "utf8");
  await chmod(executable, 0o755);
  const events = [];
  const runContext = {
    runDir,
    writeJson(relative, value) { writeFileSync(path.join(runDir, relative), JSON.stringify(value)); },
    writeText(relative, value) { writeFileSync(path.join(runDir, relative), value); },
    event(entry) { events.push(entry); },
  };
  try {
    const result = await generateTests({
      config: { generation: { provider: "codex", required: true, codex: { executable, model: "fixture" } } },
      projectDir: dir, runContext,
      model: { surfaces: ["web_ui"], web: { screens: [{ path: "/" }] } },
      plan: { profile: "deep", suites: ["ui"], coverageTargets: {} },
    });
    assert.equal(result.tests[0].assertions[0].path, ".sidebar");
    assert.equal(events.filter(({ event }) => event === "generator_validation_retry").length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("command provider supports another harness through the versioned file protocol", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-command-harness-"));
  const runDir = path.join(dir, ".qualitylab", "runs", "test");
  await mkdir(path.join(runDir, "generated-tests"), { recursive: true });
  await mkdir(path.join(runDir, "logs"), { recursive: true });
  await mkdir(path.join(dir, ".qualitylab", "registries"), { recursive: true });
  await writeFile(path.join(dir, ".qualitylab", "registries", "hidden.json"), JSON.stringify({ secret_golden_case: "must not be visible" }), "utf8");
  const harness = path.join(dir, "harness.mjs");
  await writeFile(harness, `import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const request = JSON.parse(readFileSync(process.argv[2], "utf8"));
const output = process.argv[3];
if (existsSync(path.join(request.project_dir, ".qualitylab", "registries", "hidden.json"))) throw new Error("golden set leaked into generation workspace");
writeFileSync(output, JSON.stringify({notes:["external harness"],tests:[{id:"QLG-EXTERNAL",suite:"generated",title:"External health",objective:"Verify health through another harness",kind:"http",identity:null,risk_ids:[],requirement_ids:[],preconditions:[],mutates_state:false,destructive:false,request:{method:"GET",path:"/health",headers:[],query:[],body:null},path:null,actions:[],assertions:[{type:"status",value:200,selector:null,path:null}]}]}));
`, "utf8");
  const runContext = {
    runId: "test",
    runDir,
    writeJson(relative, value) { writeFileSync(path.join(runDir, relative), JSON.stringify(value)); },
    writeText(relative, value) { writeFileSync(path.join(runDir, relative), value); },
  };
  try {
    const result = await generateTests({
      config: {
        generation: { provider: "command", required: true, command: { name: "test-harness", argv: [process.execPath, harness, "{request}", "{output}"] } },
        safety: {},
      },
      projectDir: dir,
      runContext,
      model: { surfaces: ["rest_api"] },
      plan: { profile: "standard", suites: ["api"], coverageTargets: {} },
    });
    assert.equal(result.provider, "command");
    assert.equal(result.available, true);
    assert.equal(result.tests[0].id, "QLG-EXTERNAL");
    const generated = JSON.parse(await readFile(path.join(dir, ".qualitylab", "generated-tests", "command", "latest.json"), "utf8"));
    assert.equal(generated.provider, "command");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("Pi provider consumes native CLI JSON through the same validated generation boundary", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-pi-harness-"));
  const runDir = path.join(dir, ".qualitylab", "runs", "test");
  await mkdir(path.join(runDir, "generated-tests"), { recursive: true });
  await mkdir(path.join(runDir, "logs"), { recursive: true });
  const executable = path.join(dir, "fake-pi");
  await writeFile(executable, `#!/usr/bin/env node
process.stdout.write(JSON.stringify({notes:["pi"],tests:[{id:"QLG-PI",suite:"generated",title:"Pi health",objective:"Verify health",kind:"http",identity:null,risk_ids:[],requirement_ids:[],preconditions:[],mutates_state:false,destructive:false,request:{method:"GET",path:"/health",headers:[],query:[],body:null},path:null,actions:[],assertions:[{type:"status",value:200,selector:null,path:null}]}]}));
`, "utf8");
  await chmod(executable, 0o755);
  const runContext = {
    runId: "test",
    runDir,
    writeJson(relative, value) { writeFileSync(path.join(runDir, relative), JSON.stringify(value)); },
    writeText(relative, value) { writeFileSync(path.join(runDir, relative), value); },
  };
  try {
    const result = await generateTests({
      config: { generation: { provider: "pi", required: true, pi: { executable } }, safety: {} },
      projectDir: dir,
      runContext,
      model: { surfaces: ["rest_api"] },
      plan: { profile: "standard", suites: ["api"], coverageTargets: {} },
    });
    assert.equal(result.provider, "pi");
    assert.equal(result.tests[0].id, "QLG-PI");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("Codex remains first and an approved Pi fallback is used only after Codex fails", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-approved-fallback-"));
  const runDir = path.join(dir, ".qualitylab", "runs", "test");
  await mkdir(path.join(runDir, "generated-tests"), { recursive: true });
  await mkdir(path.join(runDir, "logs"), { recursive: true });
  const executable = path.join(dir, "fake-pi");
  const generated = { notes: [], tests: [{
    id: "QLG-FALLBACK", suite: "generated", title: "Fallback health", objective: "Verify approved fallback", kind: "http", identity: null,
    risk_ids: [], requirement_ids: [], preconditions: [], mutates_state: false, destructive: false,
    request: { method: "GET", path: "/health", headers: [], query: [], body: null }, path: null, actions: [],
    assertions: [{ type: "status", value: 200, selector: null, path: null }],
  }] };
  await writeFile(executable, "#!/usr/bin/env node\nprocess.stdout.write(" + JSON.stringify(JSON.stringify(generated)) + ");\n", "utf8");
  await chmod(executable, 0o755);
  const runContext = {
    runId: "test",
    runDir,
    writeJson(relative, value) { writeFileSync(path.join(runDir, relative), JSON.stringify(value)); },
    writeText(relative, value) { writeFileSync(path.join(runDir, relative), value); },
  };
  try {
    const result = await generateTests({
      config: {
        generation: {
          provider: "codex",
          required: true,
          codex: { executable: "/definitely/missing/qualitylab-codex" },
          pi: { executable },
          selection: { selected: "pi", permissionGranted: true },
        },
        safety: {},
      },
      projectDir: dir,
      runContext,
      model: { surfaces: ["rest_api"] },
      plan: { profile: "standard", suites: ["api"], coverageTargets: {} },
    });
    assert.equal(result.requestedProvider, "codex");
    assert.equal(result.provider, "pi");
    assert.equal(result.tests[0].id, "QLG-FALLBACK");
    assert.match(result.notes.at(-1), /Codex was unavailable.*approved pi fallback/i);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
