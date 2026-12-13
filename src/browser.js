import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { authenticationProfile, browserFormConfiguration, environmentValue } from "./auth.js";
import { resolveCredentialReference } from "./credentials.js";
import { sha256 } from "./tools/hash.js";
import { requestPolicy } from "./tools/request-pacing.js";

const screenshotsByRun = new WeakMap();

function slug(value) {
  return String(value || "page").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "page";
}

function locatorFor(page, selector) {
  const role = String(selector || "").match(/^role=([a-zA-Z0-9_-]+)\[name=(?:"([^"]*)"|'([^']*)')\](?:\[exact=(true|false)\])?$/);
  if (role) return page.getByRole(role[1], { name: role[2] ?? role[3] ?? "", exact: role[4] === "true" });
  return page.locator(selector);
}

async function locatorCount(locator) {
  if (typeof locator?.count !== "function") return 1;
  return locator.count().catch(() => 0);
}

const USERNAME_FIELD_SELECTOR = [
  "input[type=email]",
  "input[id=email i]",
  "input[name=email i]",
  "input[id=username i]",
  "input[name=username i]",
  "input[autocomplete=username]",
  "input[placeholder*='mail' i]",
  "input[placeholder*='user' i]",
].join(", ");

async function firstVisibleLocator(page, selector, timeout) {
  const locator = locatorFor(page, selector);
  const first = typeof locator.first === "function" ? locator.first() : locator;
  if (typeof first.waitFor === "function") {
    await first.waitFor({ state: "visible", timeout: Math.min(timeout, 4000) }).catch(() => {});
  }
  const visible = typeof first.isVisible === "function"
    ? await first.isVisible().catch(() => false)
    : Boolean(await locatorCount(first));
  return visible ? first : null;
}

export function browserLoginCandidateUrls(baseURL, paths = []) {
  const urls = [];
  const base = new URL(baseURL);
  const add = (value) => {
    const normalized = new URL(value, base).toString();
    if (!urls.includes(normalized)) urls.push(normalized);
  };
  for (const value of paths.filter(Boolean)) {
    add(value);
    const parsed = new URL(value, base);
    if (!parsed.hash && parsed.origin === base.origin) {
      const hashURL = new URL(base);
      hashURL.hash = `${parsed.pathname}${parsed.search}`;
      add(hashURL.toString());
    }
  }
  return urls;
}

async function visiblePasswordForm(page, timeout) {
  return Boolean(await firstVisibleLocator(page, "input[type=password]", timeout));
}

async function browserLoginField(page, field, index, total, timeout) {
  const configured = await firstVisibleLocator(page, field.selector, timeout);
  if (configured) return configured;
  const passwordField = /password/i.test(field.selector) || (total > 1 && index === total - 1);
  const fallbackSelector = passwordField ? "input[type=password]" : USERNAME_FIELD_SELECTOR;
  const discovered = await firstVisibleLocator(page, fallbackSelector, timeout);
  if (!discovered) throw new Error(`Could not discover visible browser login field ${index + 1}`);
  return discovered;
}

async function waitForAuthenticationOutcome(page, loginURL, timeout) {
  if (typeof page.waitForFunction !== "function") return;
  await page.waitForFunction((expectedLoginURL) => {
    const password = document.querySelector("input[type=password]");
    const visible = password && Boolean(password.offsetWidth || password.offsetHeight || password.getClientRects().length);
    return window.location.href !== expectedLoginURL || !visible;
  }, loginURL, { timeout }).catch(() => {});
}

function signInControls(page, selector) {
  if (selector) return { entry: locatorFor(page, selector).filter({ visible: true }).first() };
  const navigation = page.locator("header, nav, [role=banner], [role=navigation]");
  const name = /^(?:sign[\s-]*in|log[\s-]*in)$/i;
  return {
    entry: navigation.getByRole("link", { name }).or(navigation.getByRole("button", { name })).filter({ visible: true }).first(),
    ready: navigation.getByRole("link").or(navigation.getByRole("button")).filter({ visible: true }).first(),
  };
}

async function captureSignInBaseline({ page, baseURL, selector, identity, capture, timeout }) {
  const response = await page.goto(baseURL, { waitUntil: "domcontentloaded", timeout }).catch(() => null);
  if (!response?.ok() || new URL(page.url()).origin !== new URL(baseURL).origin) return null;
  const controls = signInControls(page, selector);
  const visible = await controls.entry.waitFor({ state: "visible", timeout: Math.min(4000, timeout) })
    .then(() => true, () => false);
  if (!visible) return null;
  const evidence = await capture(page, `${identity}-before-sign-in`);
  return { url: page.url(), controls, before: evidence?.artifactId || null };
}

async function compareSignInControl({ page, baseline, identity, capture, timeout }) {
  let response;
  try {
    response = await page.goto(baseline.url, { waitUntil: "domcontentloaded", timeout });
    if ((response && !response.ok()) || page.url() !== baseline.url) throw new Error("Different comparison page");
    await baseline.controls.ready?.waitFor({ state: "visible", timeout });
  } catch {
    return { status: "skipped", detail: "The original page could not be verified after sign-in.", before: baseline.before };
  }

  const hidden = await baseline.controls.entry.waitFor({ state: "hidden", timeout })
    .then(() => true, () => false);
  const evidence = await capture(page, `${identity}-after-sign-in-${hidden ? "control-hidden" : "control-still-visible"}`);
  return {
    status: hidden ? "passed" : "failed",
    detail: hidden ? "Sign in control disappeared on the same page." : "Sign in control remained visible after sign-in.",
    before: baseline.before,
    after: evidence?.artifactId || null,
  };
}

export async function authenticateBrowserForm({ context, config, manifest, identity = null, capture = async () => {} }) {
  const form = browserFormConfiguration(config.auth || {}, identity);
  if (!form) return { configured: false, authenticated: false, method: "none" };
  if (!form.loginPath) throw new Error("auth.browserForm.loginPath is required");
  if (!Array.isArray(form.fields) || !form.fields.length) throw new Error("auth.browserForm.fields must contain at least one selector/environment binding");
  if (!form.submitSelector) throw new Error("auth.browserForm.submitSelector is required");
  const page = await context.newPage();
  try {
    const timeout = form.timeoutMs || config.web?.timeoutMs || 15000;
    const name = identity || form.identity || config.auth?.defaultIdentity || "default";
    const baseline = await captureSignInBaseline({
      page, baseURL: manifest.web?.baseURL, selector: form.success?.signInSelector, identity: name, capture, timeout,
    });
    const candidatePaths = [...new Set([form.loginPath, ...(form.loginPaths || []), "/auth/login", "/login", "/signin", "/sign-in"].filter(Boolean))];
    const candidates = browserLoginCandidateUrls(manifest.web?.baseURL, candidatePaths);
    let target = null;
    for (const url of candidates) {
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout }).catch(() => null);
      if (response && response.status() >= 400) continue;
      if (await visiblePasswordForm(page, timeout)) {
        target = page.url();
        break;
      }
    }
    if (!target) {
      await page.goto(new URL("/", manifest.web?.baseURL).toString(), { waitUntil: "domcontentloaded", timeout });
      const loginLink = page.locator("a[href*='login' i], a[href*='signin' i], a[href*='sign-in' i]").first();
      if (await locatorCount(loginLink)) {
        await loginLink.click({ timeout });
        if (await visiblePasswordForm(page, timeout)) target = page.url();
      }
    }
    if (!target) throw new Error(`Could not discover a browser login form from ${candidatePaths.join(", ")}`);
    for (const [index, field] of form.fields.entries()) {
      if (!field?.selector || !(field?.credential || field?.env)) throw new Error(`auth.browserForm.fields[${index}] requires selector and a credential reference`);
      const credential = field.credential
        ? await resolveCredentialReference(field.credential, { projectDir: config.__projectDir || manifest.root, label: `browser login field ${index + 1}` })
        : environmentValue(field.env, `browser login field ${index + 1}`);
      const input = await browserLoginField(page, field, index, form.fields.length, timeout);
      await input.fill(credential, { timeout });
    }
    await Promise.all([
      page.waitForLoadState("domcontentloaded", { timeout }).catch(() => {}),
      locatorFor(page, form.submitSelector).click({ timeout }),
    ]);
    await waitForAuthenticationOutcome(page, target, timeout);
    if (form.success?.selector) await locatorFor(page, form.success.selector).waitFor({ state: "visible", timeout });
    if (form.success?.urlPattern && !(new RegExp(form.success.urlPattern).test(page.url()))) {
      throw new Error(`Browser login did not reach the configured success URL pattern ${form.success.urlPattern}`);
    }
    if (!form.success?.selector && !form.success?.urlPattern) {
      const loginUrl = new URL(target);
      const current = new URL(page.url());
      const password = page.locator("input[type=password]");
      const passwordStillVisible = await locatorCount(password) && (typeof password.isVisible !== "function" || await password.isVisible().catch(() => true));
      if (current.pathname === loginUrl.pathname && current.search === loginUrl.search && current.hash === loginUrl.hash && passwordStillVisible) {
        throw new Error("Browser login remained on the login page; configure auth.browserForm.success for an objective authentication oracle");
      }
    }
    await capture(page, "authenticated");
    const signInControl = baseline
      ? await compareSignInControl({ page, baseline, identity: name, capture, timeout })
      : { status: "skipped", detail: "No visible sign-in control was observed on the signed-out entry page." };
    return { configured: true, authenticated: true, method: "browser-form", identity: name, signInControl };
  } finally {
    await page.close().catch(() => {});
  }
}

export async function openBrowser(config, auth, manifest, runContext = null, options = {}) {
  const playwright = await import("playwright");
  const browserName = options.browserName || config.web?.browser || "chromium";
  const identity = options.identity || config.auth?.defaultIdentity || null;
  const profile = authenticationProfile(config.auth || {}, identity);
  const network = requestPolicy(config, manifest);
  const browserType = playwright[browserName];
  if (!browserType) throw new Error(`Unsupported Playwright browser: ${browserName}`);
  const browser = await browserType.launch({
    headless: config.web?.headless !== false,
  });
  const context = await browser.newContext({
    baseURL: manifest.web?.baseURL || undefined,
    ignoreHTTPSErrors: true,
    ...(config.readOnlyGeneratedReplay || config.readOnlyDiscovery || network ? { serviceWorkers: "block" } : {}),
    // API bearer tokens must not be sprayed across browser and third-party requests.
    extraHTTPHeaders: profile?.browserForm ? {} : auth?.headers || {},
  });
  if (network) {
    await context.route("**/*", async (route) => {
      let response;
      try {
        const url = route.request().url();
        if (!network.permits(url)) return await route.abort("blockedbyclient");
        await network.wait(url, AbortSignal.timeout(config.web?.timeoutMs ?? 15000));
        response = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout: config.web?.timeoutMs ?? 15000 });
        // Browser redirects can bypass route handlers, so a paced run stops at the redirect.
        if (response.status() >= 300 && response.status() < 400 && response.headers().location) {
          return await route.abort("blockedbyclient");
        }
        await route.fulfill({ response });
      } catch {
        await route.abort().catch(() => {});
      } finally {
        await response?.dispose();
      }
    });
    await context.routeWebSocket("**/*", (socket) => socket.close());
  }
  const traceEnabled = config.evidence?.traces === true && runContext;
  const diagnosticScreenshots = config.evidence?.screenshots === "diagnostic";
  if (traceEnabled) await context.tracing.start({ screenshots: diagnosticScreenshots, snapshots: true, sources: false });

  const storage = profile?.ui?.storage || config.auth?.ui?.storage;
  if (auth?.token && storage && typeof storage === "object") {
    const entries = Object.entries(storage).map(([key, value]) => [
      key,
      String(value).split("$token").join(auth.token),
    ]);
    await context.addInitScript((pairs) => {
      for (const [key, value] of pairs) {
        try {
          window.localStorage.setItem(key, value);
        } catch {
          // storage may be unavailable for this page
        }
      }
    }, entries);
  }

  const cookies = profile?.ui?.cookies || config.auth?.ui?.cookies;
  if (Array.isArray(cookies) && cookies.length) {
    await context.addCookies(
      cookies.map((cookie) => ({
        ...cookie,
        value: String(cookie.value).split("$token").join(auth?.token || ""),
      })),
    );
  }

  let activeSuite = profile?.browserForm ? "browser-authentication" : "browser";
  const captured = new WeakSet();
  const screenshotArtifacts = runContext ? (screenshotsByRun.get(runContext) || new Map()) : null;
  if (runContext) screenshotsByRun.set(runContext, screenshotArtifacts);

  async function capture(page, moment) {
    if (!runContext || page.isClosed() || config.evidence?.screenshots === "none") return null;
    const suite = activeSuite;
    const url = page.url();
    try {
      const bytes = await page.screenshot({ type: "png", fullPage: config.evidence?.fullPageScreenshots !== false, animations: "disabled", caret: "hide", timeout: 15000 });
      const digest = sha256(bytes);
      let pending = screenshotArtifacts.get(digest);
      const reused = Boolean(pending);
      if (!pending) {
        pending = (async () => {
          const sequence = runContext.nextSequence("screenshot");
          const suiteDirectory = path.join(runContext.runDir, "screenshots", "by-suite", slug(suite));
          const file = path.join(suiteDirectory, `${String(sequence).padStart(4, "0")}-${slug(suite)}-${slug(moment)}.png`);
          await mkdir(suiteDirectory, { recursive: true });
          await writeFile(file, bytes);
          const artifactId = runContext.registerArtifact(file, "playwright-screenshot", "image/png", "unreviewed");
          return { artifactId, file };
        })().catch((error) => {
          screenshotArtifacts.delete(digest);
          throw error;
        });
        screenshotArtifacts.set(digest, pending);
      }
      const artifact = await pending;
      captured.add(page);
      runContext.event({
        phase: "EXECUTING", suite, level: reused ? "debug" : "info",
        event: reused ? "screenshot_reused" : "screenshot_captured", message: path.basename(artifact.file),
        data: { artifactId: artifact.artifactId, path: path.relative(runContext.runDir, artifact.file), moment, url },
      });
      return artifact;
    } catch (error) {
      runContext.event({ phase: "EXECUTING", suite, level: "warn", event: "screenshot_failed", message: error.message, data: { moment, url } });
      return null;
    }
  }

  const authentication = await authenticateBrowserForm({ context, config, manifest, identity: profile?.name || identity, capture }).catch(async (error) => {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    throw new Error(`Browser authentication failed: ${error.message}`);
  });
  if (authentication.signInControl) {
    runContext?.event({
      phase: config.readOnlyDiscovery ? "DISCOVERING_RUNTIME" : "EXECUTING",
      suite: "browser-authentication",
      event: "sign_in_control_checked",
      level: authentication.signInControl.status === "failed" ? "warn" : "info",
      message: `${authentication.identity}: ${authentication.signInControl.detail}`,
      data: { identity: authentication.identity, ...authentication.signInControl },
    });
  }
  activeSuite = "browser";

  return {
    browser,
    browserName,
    identity: profile?.name || identity || "anonymous",
    context,
    authentication,
    setActiveSuite(name) {
      activeSuite = name || "browser";
    },
    capture,
    async newPage({ captureFinal = true } = {}) {
      const page = await context.newPage();
      const originalGoto = page.goto.bind(page);
      const originalClose = page.close.bind(page);
      if (diagnosticScreenshots) {
        page.goto = async (...args) => {
          try {
            return await originalGoto(...args);
          } finally {
            await capture(page, "navigation");
          }
        };
      }
      page.close = async (...args) => {
        if (captureFinal && (diagnosticScreenshots || !captured.has(page))) await capture(page, "final");
        return originalClose(...args);
      };
      return page;
    },
    async close() {
      if (traceEnabled) {
        const sequence = runContext.nextSequence("trace");
        const traceFile = path.join(runContext.runDir, "traces", `${String(sequence).padStart(4, "0")}-${slug(activeSuite)}-${slug(browserName)}.zip`);
        try {
          await context.tracing.stop({ path: traceFile });
          runContext.registerArtifact(traceFile, "playwright-trace", "application/zip", "unreviewed");
        } catch (error) {
          runContext.event({ phase: "EXECUTING", suite: activeSuite, level: "warn", event: "trace_failed", message: error.message });
        }
      }
      await context.close().catch(() => {});
      await browser.close().catch(() => {});
    },
  };
}
