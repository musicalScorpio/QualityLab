import { fail, ignoredConsoleError, ok, skip } from "./helpers.js";
import { operationSafety } from "../safety.js";

const DEFAULT_BLOCKED = ["/logout", "/signout", "/sign-out", "/delete", "/reset"];
const DESTRUCTIVE_ACTION = /\b(delete|destroy|erase|factory reset|logout|log out|sign out|purge|revoke|terminate)\b/i;
const MUTATING_ACTION = /\b(add|remove|save|submit|send|create|register|sign up|apply|upload|update|publish|approve|reject|archive|invite|comment|checkout|purchase|pay|place order)\b/i;
const DOWNLOAD_EXTENSION = /\.(?:7z|avi|csv|docx?|gif|gz|jpe?g|json|log|mov|mp3|mp4|pdf|png|pptx?|svg|tar|txt|webm|webp|xlsx?|xml|zip)$/i;
const INTERACTIVE_SELECTOR = "button, input[type=button], input[type=submit], input[type=reset], [role=button]";
const BLOCKED_BY_CLIENT = /ERR_BLOCKED_BY_CLIENT/;
const discoveryByManifest = new WeakMap();

function isBlocked(pathname, blocked) {
  return blocked.some((entry) => pathname === entry || pathname.startsWith(`${entry}/`));
}

export function routeStateKey(value, base) {
  const url = new URL(value, base);
  return `${url.pathname}${url.search}${url.hash}` || "/";
}

function labelFor(item, fallback) {
  return String(item.text || item.ariaLabel || item.title || item.value || fallback).trim().replace(/\s+/g, " ").slice(0, 100);
}

function cssString(value) {
  return JSON.stringify(String(value));
}

export function controlLocatorDescriptor(item) {
  if (item.id) return { kind: "css", selector: `[id=${cssString(item.id)}]` };
  if (item.dataTest) return {
    kind: "css",
    selector: `:is([data-test=${cssString(item.dataTest)}], [data-testid=${cssString(item.dataTest)}])`,
  };
  const accessibleName = item.ariaLabel || item.text || item.value;
  if (accessibleName) return { kind: "role", name: String(accessibleName).trim().replace(/\s+/g, " ") };
  if (item.name) {
    const tag = item.tag || "button";
    return { kind: "css", selector: `${tag}[name=${cssString(item.name)}]` };
  }
  return { kind: "fallback" };
}

export function limited(items, maximum) {
  const limit = Number(maximum);
  return Number.isFinite(limit) && limit > 0 ? items.slice(0, limit) : items;
}

export function actionScenarioKey(kind, item, pathname) {
  if (!item.visible || item.disabled) return null;
  const label = labelFor(item, "");
  const state = [item.expanded, item.pressed];
  if (kind === "link") {
    // An empty fragment often opens an in-page menu rather than navigating.
    let samePage = false;
    try { samePage = routeStateKey(item.href) === pathname; } catch { /* the link check will report malformed URLs */ }
    const shared = !samePage && (item.landmark || item.dataTest) && item.rawHref && item.rawHref !== "#";
    return JSON.stringify([kind, shared ? item.landmark || "stable-link" : pathname, item.href, item.dataTest, label, item.target, item.download, state]);
  }
  const descriptor = controlLocatorDescriptor(item);
  const shared = item.landmark && descriptor.kind !== "fallback" && !item.formAction;
  return JSON.stringify([kind, shared ? item.landmark : pathname, descriptor, descriptor.kind === "fallback" ? item.index : item.occurrence, label, item.type, item.formAction, item.formMethod, state]);
}

export function actionSafety(action, config = {}, blockedPaths = DEFAULT_BLOCKED) {
  let url = null;
  try { url = action.href || action.formAction ? new URL(action.href || action.formAction) : null; } catch { /* malformed URL is handled by the caller */ }
  const description = `${action.text || ""} ${action.ariaLabel || ""} ${action.title || ""} ${action.href || ""} ${action.formAction || ""}`;
  if (url && isBlocked(url.pathname, blockedPaths)) return { allowed: false, reason: `blocked path ${url.pathname}` };
  const submits = action.type === "submit" || (action.formMethod && action.formMethod !== "get");
  return operationSafety(config, {
    surface: "browser",
    method: submits ? String(action.formMethod || "POST").toUpperCase() : "GET",
    path: url?.pathname || action.sourcePath || "",
    description,
    mutatesState: submits || MUTATING_ACTION.test(description),
    destructive: DESTRUCTIVE_ACTION.test(description),
  });
}

function watchPage(page, base, config) {
  const errors = [];
  const network = [];
  const blocked = [];
  const onPageError = (error) => errors.push(`pageerror: ${error.message}`);
  const onConsole = (message) => {
    if (message.type() !== "error") return;
    if (config.readOnlyDiscovery && BLOCKED_BY_CLIENT.test(message.text())) return;
    const location = message.location();
    if (ignoredConsoleError(message.text(), location?.url, config.web?.ignoreConsole)) return;
    const source = location?.url ? ` @ ${location.url}${location.lineNumber != null ? `:${location.lineNumber + 1}` : ""}` : "";
    errors.push(`console: ${message.text()}${source}`);
  };
  const onRequestFailed = (request) => {
    if (config.readOnlyDiscovery && BLOCKED_BY_CLIENT.test(request.failure()?.errorText || "")) blocked.push(request.method());
  };
  const onResponse = (response) => {
    let url;
    try { url = new URL(response.url()); } catch { return; }
    if (url.origin === base.origin && response.status() >= 400) {
      errors.push(`${response.request().method()} ${url.pathname}${url.search} -> HTTP ${response.status()}`);
    }
    if (url.origin === base.origin) {
      network.push({
        method: response.request().method(),
        path: url.pathname,
        queryKeys: [...url.searchParams.keys()].sort(),
        status: response.status(),
        resourceType: response.request().resourceType(),
        mediaType: response.headers()["content-type"]?.split(";")[0] || null,
      });
    }
  };
  page.on("pageerror", onPageError);
  page.on("console", onConsole);
  page.on("response", onResponse);
  page.on("requestfailed", onRequestFailed);
  return {
    errors,
    network,
    blocked,
    stop() {
      page.off("pageerror", onPageError);
      page.off("console", onConsole);
      page.off("response", onResponse);
      page.off("requestfailed", onRequestFailed);
    },
  };
}

async function pageState(page) {
  return page.evaluate(() => {
    const visible = (node) => {
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0;
    };
    return {
      url: location.href,
      title: document.title,
      text: (document.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 4000),
      dialogs: [...document.querySelectorAll("[role=dialog], dialog[open], .modal")].filter(visible).length,
      expanded: [...document.querySelectorAll("[aria-expanded=true]")].length,
    };
  });
}

function stateChanged(before, after) {
  return before.url !== after.url || before.title !== after.title || before.text !== after.text || before.dialogs !== after.dialogs || before.expanded !== after.expanded;
}

async function inventoryPage(page, excludeControlNames = [], includePresentation = false) {
  return page.evaluate(({ interactiveSelector, excludeControlNames, includePresentation }) => {
    const visible = (node) => {
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0;
    };
    const text = (node) => (node.innerText || node.getAttribute("aria-label") || node.getAttribute("title") || node.value || "").trim().replace(/\s+/g, " ");
    const excluded = new Set(excludeControlNames.map((value) => String(value).trim().toLowerCase()));
    const inScope = (item) => ![item.text, item.ariaLabel, item.title].some((name) => excluded.has(String(name || "").trim().toLowerCase()));
    const contextOf = (node) => {
      const chrome = node.closest("header, footer, [role=banner], [role=contentinfo]");
      const nav = node.closest("nav, [role=navigation]");
      const region = chrome || (nav && !nav.closest("main, [role=main], section, article, form") ? nav : null);
      const landmark = region ? `${region.getAttribute("role") || region.localName}:${region.getAttribute("aria-label") || region.id}` : null;
      return { landmark, expanded: node.getAttribute("aria-expanded"), pressed: node.getAttribute("aria-pressed") };
    };
    const presentation = includePresentation ? {
      fonts: [...document.fonts].map(({ family, status }) => ({ family, status })),
      styles: [...document.querySelectorAll("h1, h2, button, [role=button], label, main p")]
        .filter(visible).slice(0, 60).map((node) => {
          const { fontFamily, fontSize, fontWeight, color, backgroundColor } = getComputedStyle(node);
          return { element: node.localName, fontFamily, fontSize, fontWeight, color, backgroundColor };
        }),
    } : undefined;
    const linkOccurrences = new Map();
    const links = [...document.querySelectorAll("a[href]")].map((node, index) => {
      const key = node.getAttribute("href") || node.href;
      const occurrence = linkOccurrences.get(key) || 0;
      linkOccurrences.set(key, occurrence + 1);
      return { index, occurrence, ...contextOf(node), text: text(node), ariaLabel: node.getAttribute("aria-label"), title: node.getAttribute("title"), dataTest: node.getAttribute("data-test") || node.getAttribute("data-testid"), href: node.href, rawHref: node.getAttribute("href"), target: node.target, download: node.hasAttribute("download"), visible: visible(node) };
    });
    const buttonNodes = [...document.querySelectorAll(interactiveSelector)];
    const buttonOccurrences = new Map();
    const buttons = buttonNodes.map((node, index) => {
      const form = node.closest("form");
      const item = { index, ...contextOf(node), tag: node.tagName.toLowerCase(), id: node.id || null, name: node.getAttribute("name"), dataTest: node.getAttribute("data-test") || node.getAttribute("data-testid"), text: text(node), ariaLabel: node.getAttribute("aria-label"), title: node.getAttribute("title"), value: node.value, type: (node.getAttribute("type") || "button").toLowerCase(), disabled: Boolean(node.disabled) || node.getAttribute("aria-disabled") === "true", visible: visible(node), formAction: form?.action || null, formMethod: form?.method?.toLowerCase() || null, inventoryCount: buttonNodes.length };
      const accessibleName = item.ariaLabel || item.text || item.value;
      const key = item.id ? `id:${item.id}` : item.dataTest ? `test:${item.dataTest}` : accessibleName ? `role:${accessibleName}` : item.name ? `name:${item.tag}:${item.name}` : "fallback";
      item.occurrence = buttonOccurrences.get(key) || 0;
      buttonOccurrences.set(key, item.occurrence + 1);
      return item;
    });
    return {
      title: document.title,
      links: links.filter(inScope),
      buttons: buttons.filter(inScope),
      forms: [...document.forms].map((form, index) => ({ index, action: form.action, method: form.method.toUpperCase(), controls: form.elements.length })),
      ...(presentation ? { presentation } : {}),
      controls: [...document.querySelectorAll("input, select, textarea")].map((node, index) => ({
        index,
        tag: node.tagName.toLowerCase(),
        id: node.id || null,
        name: node.name || null,
        dataTest: node.getAttribute("data-test") || node.getAttribute("data-testid"),
        type: node.type || node.tagName.toLowerCase(),
        required: Boolean(node.required),
        disabled: Boolean(node.disabled),
        visible: visible(node),
        accessibleName: node.getAttribute("aria-label") || node.labels?.[0]?.innerText?.trim() || null,
        placeholder: node.getAttribute("placeholder"),
        autocomplete: node.getAttribute("autocomplete"),
        min: node.getAttribute("min"),
        max: node.getAttribute("max"),
        minLength: node.getAttribute("minlength"),
        maxLength: node.getAttribute("maxlength"),
        pattern: node.getAttribute("pattern"),
        accept: node.getAttribute("accept"),
      })),
    };
  }, { interactiveSelector: INTERACTIVE_SELECTOR, excludeControlNames, includePresentation });
}

async function replayLinkLocator(page, item) {
  const locator = page.locator(`a[href=${cssString(item.rawHref)}]`);
  const count = await locator.count();
  return count > item.occurrence ? locator.nth(item.occurrence) : null;
}

async function replayButtonLocator(page, item) {
  const descriptor = controlLocatorDescriptor(item);
  let locator;
  if (descriptor.kind === "role") locator = page.getByRole("button", { name: descriptor.name, exact: true });
  else if (descriptor.kind === "css") locator = page.locator(descriptor.selector);
  else {
    locator = page.locator(INTERACTIVE_SELECTOR);
    if (await locator.count() !== item.inventoryCount) return null;
    return locator.nth(item.index);
  }
  const count = await locator.count();
  return count > item.occurrence ? locator.nth(item.occurrence) : null;
}

async function openAt(session, pathname, base, config, timeout, { captureFinal = true } = {}) {
  const page = await session.newPage({ captureFinal });
  const watcher = watchPage(page, base, config);
  try {
    const response = await page.goto(pathname, { waitUntil: "domcontentloaded", timeout });
    await page.waitForLoadState("networkidle", { timeout: 2000 }).catch(() => {});
    return { page, watcher, response };
  } catch (error) {
    watcher.stop();
    await page.close().catch(() => {});
    throw error;
  }
}

async function observeAction(page, before, after, network, config, inventory = null) {
  if (!config.readOnlyDiscovery) return undefined;
  inventory ||= await inventoryPage(page, config.exploration?.excludeControlNames);
  return {
    title: after.title,
    contentChanged: before.text !== after.text,
    dialogs: after.dialogs - before.dialogs,
    expandedControls: after.expanded - before.expanded,
    visibleButtons: inventory.buttons.filter((item) => item.visible).slice(0, 20)
      .map((item) => ({ label: labelFor(item, ""), locator: controlLocatorDescriptor(item) })),
    network,
  };
}

async function exerciseLink({ session, pathname, item, base, config, timeout, settleMs, blocked }) {
  const label = labelFor(item, item.rawHref || `link ${item.index + 1}`);
  const name = `UI link ${pathname} #${item.index + 1} ${label}`;
  if (!item.visible) return skip(name, "link is not visible");
  let target;
  try { target = new URL(item.href, base); } catch { return fail(name, `invalid href: ${item.href}`); }
  if (item.download || DOWNLOAD_EXTENSION.test(target.pathname)) return skip(name, "download link inventoried but not downloaded");
  if (target.origin !== base.origin) return skip(name, `external link inventoried: ${target.origin}`);
  const safety = actionSafety({ ...item, sourcePath: pathname }, config, blocked);
  if (!safety.allowed) return skip(name, safety.reason, { deferredMutation: Boolean(safety.classification) });
  let opened;
  let popup = null;
  let popupWatcher = null;
  let attempted = false;
  try {
    opened = await openAt(session, pathname, base, config, timeout, { captureFinal: false });
    const before = await pageState(opened.page);
    const networkStart = opened.watcher.network.length;
    const blockedStart = opened.watcher.blocked.length;
    const existingPages = new Set(session.context.pages());
    const locator = await replayLinkLocator(opened.page, item);
    if (!locator) return skip(name, "link could not be reproduced from its stable href fingerprint");
    attempted = true;
    await locator.click({ timeout: config.exploration?.interactionTimeoutMs ?? 5000 });
    await opened.page.waitForTimeout(settleMs);
    popup = session.context.pages().find((candidate) => !existingPages.has(candidate)) || null;
    const resultPage = popup || opened.page;
    if (popup) popupWatcher = watchPage(popup, base, config);
    await resultPage.waitForLoadState("domcontentloaded", { timeout: 1500 }).catch(() => {});
    const after = await pageState(resultPage);
    await session.capture(resultPage, `link-${item.index + 1}`);
    if (opened.watcher.blocked.length > blockedStart || popupWatcher?.blocked.length) {
      return skip(name, "Discovery blocked a request triggered by this link", { attempted });
    }
    const errors = [...opened.watcher.errors, ...(popupWatcher?.errors || [])];
    if (errors.length) return fail(name, errors.join("; "), { attempted });
    if (!stateChanged(before, after)) {
      const beforeDocument = before.url.split("#")[0];
      const targetDocument = target.href.split("#")[0];
      const explicitFragmentAction = String(item.rawHref || "").startsWith("#");
      if (beforeDocument === targetDocument && !explicitFragmentAction) return ok(name, `self-link resolved without browser errors: ${targetDocument}`, { attempted });
      return fail(name, "click produced no observable URL, content, dialog, or expanded-state change", { attempted });
    }
    const targetPath = routeStateKey(after.url, base);
    const observed = await observeAction(resultPage, before, after, [
      ...opened.watcher.network.slice(networkStart), ...(popupWatcher?.network || []),
    ], config);
    return ok(name, `${before.url} -> ${after.url}`, { attempted, observed, transition: { from: routeStateKey(before.url, base), to: targetPath } });
  } catch (error) {
    if (config.readOnlyDiscovery && BLOCKED_BY_CLIENT.test(error.message)) {
      return skip(name, "Discovery blocked a request triggered by this link", { attempted });
    }
    if (opened) await session.capture(opened.page, `link-${item.index + 1}-failed`);
    return fail(name, error.message, { attempted });
  } finally {
    popupWatcher?.stop();
    opened?.watcher.stop();
    await popup?.close().catch(() => {});
    await opened?.page.close().catch(() => {});
  }
}

async function exerciseButton({ session, pathname, item, base, config, timeout, settleMs, blocked }) {
  const label = labelFor(item, `button ${item.index + 1}`);
  const name = `UI button ${pathname} #${item.index + 1} ${label}`;
  if (!item.visible) return skip(name, "button is not visible");
  if (item.disabled) return skip(name, "button is disabled");
  const safety = actionSafety({ ...item, sourcePath: pathname }, config, blocked);
  if (!safety.allowed) return skip(name, safety.reason, { deferredMutation: Boolean(safety.classification) });
  let opened;
  let attempted = false;
  try {
    opened = await openAt(session, pathname, base, config, timeout, { captureFinal: false });
    const before = await pageState(opened.page);
    const networkStart = opened.watcher.network.length;
    const blockedStart = opened.watcher.blocked.length;
    const locator = await replayButtonLocator(opened.page, item);
    if (!locator) return skip(name, "control could not be reproduced from its stable id, accessible name, or field name fingerprint");
    attempted = true;
    await locator.click({ timeout: config.exploration?.interactionTimeoutMs ?? 5000 });
    await opened.page.waitForTimeout(settleMs);
    await opened.page.waitForLoadState("domcontentloaded", { timeout: 1500 }).catch(() => {});
    const after = await pageState(opened.page);
    await session.capture(opened.page, `button-${item.index + 1}`);
    if (opened.watcher.blocked.length > blockedStart) {
      const observed = await observeAction(opened.page, before, after, opened.watcher.network.slice(networkStart), config);
      return skip(name, "Discovery blocked a request triggered by this button", { attempted, observed });
    }
    if (!stateChanged(before, after)) return fail(name, "click produced no observable URL, content, dialog, or expanded-state change", { attempted });
    const inventory = await inventoryPage(opened.page, config.exploration?.excludeControlNames);
    const observed = await observeAction(opened.page, before, after, opened.watcher.network.slice(networkStart), config, inventory);
    if (opened.watcher.errors.length) return fail(name, opened.watcher.errors.join("; "), { attempted, observed });
    const discoveredLinks = inventory.links
      .filter((link) => link.visible)
      .map((link) => link.href);
    return ok(name, `${before.url} -> ${after.url}`, {
      attempted,
      observed,
      transition: { from: routeStateKey(before.url, base), to: routeStateKey(after.url, base) },
      discoveredLinks,
    });
  } catch (error) {
    if (config.readOnlyDiscovery && BLOCKED_BY_CLIENT.test(error.message)) {
      return skip(name, "Discovery blocked a request triggered by this button", { attempted });
    }
    if (opened) await session.capture(opened.page, `button-${item.index + 1}-failed`);
    return fail(name, error.message, { attempted });
  } finally {
    opened?.watcher.stop();
    await opened?.page.close().catch(() => {});
  }
}

export async function exploreWebApplication(ctx, { artifactPath = "runtime-exploration.json", reuseForE2E = false } = {}) {
  const { manifest, config, session } = ctx;
  if (!manifest.surfaces.includes("web_ui")) return { checks: [skip("e2e surface", "web_ui is not declared")], graph: null };
  if (!manifest.web?.baseURL) return { checks: [fail("e2e target", "web.baseURL is not configured")], graph: null };
  if (!session) return { checks: [fail("e2e browser", "Playwright browser is not available")], graph: null };
  const base = new URL(manifest.web.baseURL);
  const blocked = config.e2e?.blockedPaths || DEFAULT_BLOCKED;
  const configuredMaximum = Number(config.web?.maxPages);
  const maxPages = Number.isFinite(configuredMaximum) && configuredMaximum > 0 ? configuredMaximum : Number.POSITIVE_INFINITY;
  const timeout = config.web?.timeoutMs ?? 15000;
  const settleMs = config.exploration?.settleMs ?? 250;
  const maximumLinks = config.exploration?.maxLinksPerPage ?? 0;
  const maximumButtons = config.exploration?.maxButtonsPerPage ?? config.exploration?.maxActionsPerPage ?? 0;
  const configuredStarts = Array.isArray(config.e2e?.startPaths) && config.e2e.startPaths.length ? config.e2e.startPaths : ["/", ...(manifest.web?.screens || []).map((screen) => screen.resolvedPath || screen.path)];
  const sitemapStarts = manifest.web.siteMetadata?.candidatePaths || [];
  const queue = [...new Set([...configuredStarts, ...sitemapStarts.filter((entry) => !DOWNLOAD_EXTENSION.test(new URL(entry, base).pathname))]
    .map((entry) => routeStateKey(entry, base)))];
  const visited = new Set();
  const checks = [];
  const graph = { pages: [], edges: [], actions: [], coverage: { pages: 0, links: 0, buttons: 0, forms: 0, controls: 0, exercisedActions: 0, reusedActions: 0 } };
  const exercised = new Map();
  const deferred = [];

  async function verifyAction(kind, page, item, execute) {
    const key = actionScenarioKey(kind, item, page);
    const trace = { page, kind, index: item.index, label: labelFor(item, item.rawHref || `${kind} ${item.index + 1}`) };
    const previous = key && exercised.get(key);
    if (previous) {
      graph.coverage.reusedActions += 1;
      graph.actions.push({ ...trace, status: "reused", reusedFrom: previous });
      return null;
    }
    const result = await execute({ session, pathname: page, item, base, config, timeout, settleMs, blocked });
    if (config.readOnlyDiscovery && result.deferredMutation) deferred.push({ kind, pathname: page, item, checkIndex: checks.length });
    checks.push(result);
    graph.actions.push({
      ...trace, status: result.status, detail: result.detail, attempted: Boolean(result.attempted),
      ...(result.transition ? { transition: result.transition } : {}),
      ...(result.observed ? { observed: result.observed } : {}),
    });
    if (result.attempted) {
      graph.coverage.exercisedActions += 1;
      if (key) exercised.set(key, trace);
    }
    return result;
  }

  while (queue.length && visited.size < maxPages) {
    const pathname = queue.shift();
    let candidate;
    try { candidate = new URL(pathname, base); } catch {
      checks.push(fail(`UI page ${pathname}`, "configured or discovered URL is invalid"));
      continue;
    }
    const stateKey = routeStateKey(candidate, base);
    if (visited.has(stateKey) || isBlocked(candidate.pathname, blocked)) continue;
    visited.add(stateKey);
    let opened;
    let inventory;
    try {
      opened = await openAt(session, pathname, base, config, timeout);
      const status = opened.response?.status() ?? null;
      if (status !== null && status >= 400) checks.push(fail(`UI page ${pathname}`, `HTTP ${status}`));
      else if (opened.watcher.errors.length) checks.push(fail(`UI page ${pathname}`, opened.watcher.errors.join("; ")));
      else checks.push(ok(`UI page ${pathname}`, `HTTP ${status}; rendered successfully`));
      inventory = await inventoryPage(opened.page, config.exploration?.excludeControlNames, config.readOnlyDiscovery);
      graph.pages.push({ path: stateKey, ...inventory, network: opened.watcher.network });
      graph.coverage.pages += 1;
      graph.coverage.links += inventory.links.length;
      graph.coverage.buttons += inventory.buttons.length;
      graph.coverage.forms += inventory.forms.length;
      graph.coverage.controls += inventory.controls.length;
      checks.push(ok(`UI inventory ${pathname}`, `${inventory.links.length} links, ${inventory.buttons.length} buttons, ${inventory.forms.length} forms, ${inventory.controls.length} form controls`));
      for (const control of inventory.controls) {
        const label = control.accessibleName || control.name || `${control.type} #${control.index + 1}`;
        if (!control.visible) checks.push(skip(`UI control ${pathname} ${label}`, "control is not visible"));
        else if (control.disabled) checks.push(skip(`UI control ${pathname} ${label}`, "control is disabled"));
        else if (!control.accessibleName) checks.push(fail(`UI control ${pathname} ${label}`, "visible control has no associated label or aria-label"));
        else checks.push(ok(`UI control ${pathname} ${label}`, `${control.type}${control.required ? "; required" : ""}`));
      }
      for (const link of inventory.links) {
        let url;
        try { url = new URL(link.href, base); } catch { continue; }
        const next = routeStateKey(url, base);
        if (url.origin === base.origin && !isBlocked(url.pathname, blocked) && !DOWNLOAD_EXTENSION.test(url.pathname)) {
          graph.edges.push({ from: pathname, to: next, kind: "link", label: labelFor(link, link.rawHref) });
          if (!visited.has(next) && !queue.includes(next)) queue.push(next);
        }
      }
    } catch (error) {
      checks.push(fail(`UI page ${pathname}`, error.message));
    } finally {
      opened?.watcher.stop();
      await opened?.page.close().catch(() => {});
    }
    if (!inventory) continue;
    const linksToExercise = config.exploration?.testEveryLink === false ? [] : limited(inventory.links, maximumLinks);
    for (const link of linksToExercise) {
      const result = await verifyAction("link", pathname, link, exerciseLink);
      if (result?.transition?.to) {
        graph.edges.push({ ...result.transition, kind: "link-action", label: labelFor(link, link.rawHref) });
        if (!visited.has(result.transition.to) && !queue.includes(result.transition.to)) queue.push(result.transition.to);
      }
    }
    const buttonsToExercise = config.exploration?.testEveryButton === false ? [] : limited(inventory.buttons, maximumButtons);
    for (const button of buttonsToExercise) {
      const result = await verifyAction("button", pathname, button, exerciseButton);
      if (!result) continue;
      if (result.transition?.to) {
        graph.edges.push({ ...result.transition, kind: "button-action", label: labelFor(button, `button ${button.index + 1}`) });
        if (!visited.has(result.transition.to) && !queue.includes(result.transition.to)) queue.push(result.transition.to);
      }
      for (const href of result.discoveredLinks || []) {
        try {
          const discovered = new URL(href, base);
          const next = routeStateKey(discovered, base);
          if (discovered.origin === base.origin && !isBlocked(discovered.pathname, blocked) && !visited.has(next) && !queue.includes(next)) queue.push(next);
        } catch { /* malformed action-discovered link is reported by its own check */ }
      }
    }
  }

  const knownScreens = new Set((manifest.web?.screens || []).map((screen) => screen.resolvedPath || screen.path));
  for (const discoveredPath of visited) {
    if (knownScreens.has(discoveredPath)) continue;
    manifest.web.screens.push({ path: discoveredPath, resolvedPath: discoveredPath, dynamic: false, discoveredAtRuntime: true });
    knownScreens.add(discoveredPath);
  }
  const limitDetail = Number.isFinite(maxPages) && queue.length ? `; stopped at configured maxPages=${maxPages}` : "";
  checks.push(ok("UI exploration coverage", `${graph.coverage.pages} pages, ${graph.coverage.exercisedActions} actions exercised, ${graph.coverage.reusedActions} equivalent appearances reused${limitDetail}`));
  manifest.web.runtimeGraph = graph;
  ctx.runContext?.writeJson(artifactPath, graph, "runtime-exploration");
  const result = { checks, graph };
  if (reuseForE2E) {
    const byIdentity = discoveryByManifest.get(manifest) || new Map();
    byIdentity.set(session.identity, { ...result, artifactPath, deferred });
    discoveryByManifest.set(manifest, byIdentity);
  }
  return result;
}

export async function e2eSuite(ctx) {
  const discovery = discoveryByManifest.get(ctx.manifest)?.get(ctx.session?.identity);
  if (discovery) {
    ctx.runContext?.event({
      phase: "EXECUTING", suite: "e2e", event: "browser_exploration_reused",
      message: `E2E reused discovery checks for ${ctx.session.identity}`,
      data: { path: discovery.artifactPath, checks: discovery.checks.length },
    });
    const { session, config, manifest } = ctx;
    const base = new URL(manifest.web.baseURL);
    const blocked = config.e2e?.blockedPaths || DEFAULT_BLOCKED;
    const checks = [...discovery.checks];
    const seen = new Map();
    for (const { kind, pathname, item, checkIndex } of discovery.deferred) {
      if (!actionSafety({ ...item, sourcePath: pathname }, config, blocked).allowed) continue;
      const key = actionScenarioKey(kind, item, pathname);
      if (key && seen.has(key)) {
        checks[checkIndex] = ok(checks[checkIndex].name, `Reused the authorized interaction from ${seen.get(key)}`);
        continue;
      }
      const exercise = kind === "button" ? exerciseButton : exerciseLink;
      const result = await exercise({
        session, config, base, blocked, pathname, item,
        timeout: config.web?.timeoutMs ?? 15000,
        settleMs: config.exploration?.settleMs ?? 250,
      });
      checks[checkIndex] = result;
      if (key && result.attempted) seen.set(key, result.name);
    }
    return checks;
  }
  return (await exploreWebApplication(ctx)).checks;
}
