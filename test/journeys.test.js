import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DEFAULT_CONFIG } from "../src/config.js";
import { runQuality } from "../src/runner.js";

test("journeys verify cross-page amounts, allow reviewed reads, and prevent unapproved writes", { timeout: 30000 }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qualitylab-journeys-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const writes = [];
  let cart = false;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.method === "POST") writes.push([req.url, body]);
    if (req.method === "GET" || req.url === "/view") res.setHeader("content-type", "text/html; charset=utf-8");
    if (req.url === "/item") {
      res.end(`<span id="price">$2.50</span><button id="add">Add</button>
        <p id="items">0</p><script>add.onclick = async () => {
          const reply = await fetch('/cart', {method:'POST', body:new URLSearchParams({action:'add',quantity:'2'})});
          items.textContent = await reply.text();
        }</script>`);
    } else if (req.url === "/cart" && req.method === "POST") {
      cart = new URLSearchParams(body).get("action") === "add";
      res.end(cart ? "2" : "0");
    } else if (req.url === "/cart") {
      res.end(cart ? '<h1>Item in cart</h1><p id="fee">$1.25</p><p id="total">$6.11</p>' : '<h1>Empty cart</h1>');
    } else if (req.url === "/account") {
      res.end(`<h1>Account</h1><div id="account"></div><script>
        fetch('/view', {method:'POST',body:new URLSearchParams({action:'show-form'})})
        .then(r=>r.text()).then(text=>account.innerHTML=text);
        </script>`);
    } else if (req.url === "/view") {
      res.end('<input id="email" type="email"><input id="password" type="password">');
    } else {
      res.end(`<button id="confirm" onclick="fetch('/payment',{method:'POST'}).then(()=>document.body.dataset.paid='yes').catch(()=>{})">Confirm</button>`);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  const config = structuredClone(DEFAULT_CONFIG);
  config.evidence = { screenshots: "none", traces: false };
  config.safety.mutationRules = [{ id: "fixture-cart", effect: "allow", surface: "browser", methods: ["POST"],
    pathPattern: "^/cart$", actionPattern: "^Add two units$", cleanup: "Dispose of the anonymous fixture session." }];
  config.journeys = [
    { id: "basket", name: "Basket", sessionScoped: true, timeoutMs: 1000, steps: [
      { name: "Read displayed price", open: "/item", capture: [{ name: "price", selector: "#price", scale: 2 }] },
      { name: "Add two units", actions: [{ type: "click", selector: "#add" }], requireRequest: true,
        allowRequests: [{ method: "POST", path: "/cart", form: { action: "add", quantity: "2" } }],
        assert: [{ type: "textContains", selector: "#items", value: "2", expected: "Exactly two units were added." }] },
      { name: "Check total before payment", open: "/cart",
        assert: [{ type: "numberSum", actual: { selector: "#total", scale: 2 },
          terms: [{ ref: "price", factor: 2 }, { selector: "#fee", scale: 2 }], expected: "Total equals two units plus the fee." }] },
      { name: "Continue to review", assert: [{ type: "visible", selector: "h1", expected: "A review screen is displayed." }] },
    ] },
    { id: "account", name: "Account", timeoutMs: 1000, readRequests: [{ method: "POST", path: "/view", form: { action: "show-form" } }],
      steps: [{ name: "Read account form", open: "/account",
        assert: [{ type: "editable", selector: "#email", expected: "Email can be entered." },
          { type: "attributeEquals", selector: "#password", attribute: "type", value: "password", expected: "The password field masks input." }] }] },
    { id: "blocked", name: "Payment boundary", timeoutMs: 350, steps: [
      { name: "Block unapproved submission", open: "/preview", actions: [{ type: "click", selector: "#confirm" }],
        assert: [{ type: "visible", selector: "body[data-paid=yes]", expected: "A completion marker is displayed." }] },
    ] },
  ];
  const result = await runQuality({ projectDir: root, config,
    manifest: { root, name: "Journey fixture", web: { baseURL }, surfaces: ["web_ui"] },
    suiteNames: ["journeys"] });
  const checks = result.suites[0].checks;
  assert.deepEqual(checks.map(({ status }) => status), ["passed", "passed", "failed", "skipped", "passed", "skipped"]);
  assert.match(checks[2].detail, /Observed 6\.11.*expected: 6\.25/);
  assert.deepEqual(writes.map(([url]) => url), ["/cart", "/view"]);
  assert.match(checks.at(-1).detail, /Blocked request: POST \/payment/);
});
