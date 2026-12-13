import assert from "node:assert/strict";
import test from "node:test";
import { authenticateBrowserForm, browserLoginCandidateUrls } from "../src/browser.js";
import { authEnvironmentNames, authenticationProfiles, browserIdentityNames, resolveEnvironmentReferences } from "../src/auth.js";
import { resolveAuth } from "../src/http.js";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveCredentialReference, writeIdentityCredentials } from "../src/credentials.js";
import { createExecutionContext } from "../src/runner.js";

test("authentication profiles preserve separate role-specific flows", () => {
  const auth = {
    defaultIdentity: "customer",
    identities: [
      { name: "customer", roles: ["customer"], browserForm: { loginPath: "/login" } },
      { name: "admin", roles: ["admin"], browserForm: { loginPath: "/admin/login" }, login: { url: "/admin/token" } },
    ],
  };
  assert.deepEqual(authenticationProfiles(auth).map((profile) => profile.name), ["customer", "admin"]);
  assert.deepEqual(browserIdentityNames(auth), ["customer", "admin"]);
});

test("direct test credentials stay in the local ignored credential store", async () => {
  const projectDir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-credential-store-"));
  try {
    const file = await writeIdentityCredentials(projectDir, "admin", { username: "admin@example.test", password: "local-test-password" });
    const stored = JSON.parse(await readFile(file, "utf8"));
    assert.equal(stored.identities.admin.username, "admin@example.test");
    assert.equal(await resolveCredentialReference({ secret: "identities.admin.password" }, { projectDir }), "local-test-password");
    assert.match(await readFile(path.join(projectDir, ".gitignore"), "utf8"), /\.qualitylab\/intake-credentials\.json/);
  } finally { await rm(projectDir, { recursive: true, force: true }); }
});

test("execution context isolates API authentication for customer, admin, and anonymous calls", async () => {
  process.env.QL_CUSTOMER_TOKEN = "customer-token";
  process.env.QL_ADMIN_TOKEN = "admin-token";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => new Response(JSON.stringify({ authorization: init.headers.Authorization || null }), { status: 200, headers: { "content-type": "application/json" } });
  let ctx;
  try {
    ctx = await createExecutionContext({
      config: { api: { baseURL: "https://api.example.test" }, web: {}, auth: { defaultIdentity: "customer", identities: [{ name: "customer", tokenEnv: "QL_CUSTOMER_TOKEN" }, { name: "admin", tokenEnv: "QL_ADMIN_TOKEN" }] } },
      manifest: { root: "/tmp", web: {}, surfaces: ["rest_api"] },
    });
    const customer = await (await ctx.httpForIdentity("customer")).request("GET", "/me");
    const admin = await (await ctx.httpForIdentity("admin")).request("GET", "/me");
    const anonymous = await (await ctx.anonymousHttp()).request("GET", "/me");
    assert.equal(customer.json.authorization, "Bearer customer-token");
    assert.equal(admin.json.authorization, "Bearer admin-token");
    assert.equal(anonymous.json.authorization, null);
  } finally {
    await ctx?.close();
    globalThis.fetch = originalFetch;
    delete process.env.QL_CUSTOMER_TOKEN;
    delete process.env.QL_ADMIN_TOKEN;
  }
});

test("authentication environment references resolve only at execution time", () => {
  process.env.QL_AUTH_EMAIL = "person@example.test";
  try {
    const config = { auth: { browserForm: { fields: [{ selector: "#email", env: "QL_AUTH_EMAIL" }] } } };
    assert.deepEqual(authEnvironmentNames(config.auth), ["QL_AUTH_EMAIL"]);
    assert.equal(resolveEnvironmentReferences({ email: { env: "QL_AUTH_EMAIL" } }).email, "person@example.test");
    assert.doesNotMatch(JSON.stringify(config), /person@example\.test/);
  } finally { delete process.env.QL_AUTH_EMAIL; }
});

test("API login builds its body from environment-backed credentials", async () => {
  process.env.QL_AUTH_EMAIL = "person@example.test";
  process.env.QL_AUTH_PASSWORD = "secret-value";
  const originalFetch = globalThis.fetch;
  let body;
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body);
    return new Response(JSON.stringify({ access: "issued-token" }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const auth = await resolveAuth({ api: { baseURL: "https://api.example.test" }, auth: { login: { url: "/login", body: { email: { env: "QL_AUTH_EMAIL" }, password: { env: "QL_AUTH_PASSWORD" } }, tokenPath: "access" } } });
    assert.deepEqual(body, { email: "person@example.test", password: "secret-value" });
    assert.equal(auth.token, "issued-token");
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.QL_AUTH_EMAIL;
    delete process.env.QL_AUTH_PASSWORD;
  }
});

test("API login resolves role credentials from the local intake store", async () => {
  const projectDir = await mkdtemp(path.join(os.tmpdir(), "qualitylab-local-api-auth-"));
  const originalFetch = globalThis.fetch;
  let body;
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body);
    return new Response(JSON.stringify({ access_token: "issued-customer-token" }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    await writeIdentityCredentials(projectDir, "customer", { username: "customer@example.test", password: "customer-password" });
    const config = {
      __projectDir: projectDir,
      api: { baseURL: "https://api.example.test" },
      auth: { defaultIdentity: "customer", identities: [{
        name: "customer",
        login: { url: "/auth/login", body: { email: { secret: "identities.customer.username" }, password: { secret: "identities.customer.password" } }, tokenPath: "access_token" },
      }] },
    };
    const auth = await resolveAuth(config, { identity: "customer" });
    assert.deepEqual(body, { email: "customer@example.test", password: "customer-password" });
    assert.equal(auth.token, "issued-customer-token");
  } finally {
    globalThis.fetch = originalFetch;
    await rm(projectDir, { recursive: true, force: true });
  }
});

async function verifySignInControl(shouldHide) {
  process.env.QL_BROWSER_USER = "person@example.test";
  process.env.QL_BROWSER_PASSWORD = "secret-value";
  const filled = [];
  const screenshots = [];
  let currentUrl = "about:blank";
  let signedIn = false;
  const page = {
    async goto(url) { currentUrl = url; return { ok: () => true, status: () => 200 }; },
    locator(selector) {
      return {
        filter() { return this; },
        first() { return this; },
        fill: async (value) => filled.push({ selector, value }),
        click: async () => { signedIn = true; currentUrl = "https://app.example.test/account"; },
        waitFor: async ({ state }) => {
          if (selector === "#header-sign-in" && state === "hidden" && !(signedIn && shouldHide)) throw new Error("still visible");
        },
      };
    },
    async waitForLoadState() {},
    url: () => currentUrl,
    async close() {},
  };
  try {
    const result = await authenticateBrowserForm({
      context: { newPage: async () => page },
      manifest: { web: { baseURL: "https://app.example.test" } },
      config: { web: {}, auth: { browserForm: { loginPath: "/login", fields: [{ selector: "#email", env: "QL_BROWSER_USER" }, { selector: "#password", env: "QL_BROWSER_PASSWORD" }], submitSelector: "#submit", success: { urlPattern: "/account", signInSelector: "#header-sign-in" } } } },
      capture: async (currentPage, moment) => {
        screenshots.push({ url: currentPage.url(), moment, signedIn, fieldsFilled: filled.length });
        return { artifactId: moment };
      },
    });
    assert.equal(result.authenticated, true);
    assert.deepEqual(filled.map((item) => item.selector), ["#email", "#password"]);
    assert.equal(result.signInControl.status, shouldHide ? "passed" : "failed");
    assert.deepEqual(screenshots.map(({ url }) => url), [
      "https://app.example.test", "https://app.example.test/account", "https://app.example.test",
    ]);
    assert.equal(screenshots[0].fieldsFilled, 0);
    assert.equal(screenshots[0].signedIn, false);
    assert.equal(screenshots[2].signedIn, true);
    assert.equal(result.signInControl.before, screenshots[0].moment);
    assert.equal(result.signInControl.after, screenshots[2].moment);
  } finally {
    delete process.env.QL_BROWSER_USER;
    delete process.env.QL_BROWSER_PASSWORD;
  }
}

test("browser authentication records when the sign-in control disappears", () => verifySignInControl(true));
test("browser authentication records when the sign-in control remains visible", () => verifySignInControl(false));

test("browser login discovery expands conventional paths for hash-routed SPAs", () => {
  assert.deepEqual(
    browserLoginCandidateUrls("https://app.example.test", ["/auth/login", "#/sign-in"]),
    [
      "https://app.example.test/auth/login",
      "https://app.example.test/#/auth/login",
      "https://app.example.test/#/sign-in",
    ],
  );
});
