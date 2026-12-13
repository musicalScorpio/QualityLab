const ACTIVATION_TYPES = new Set(["click", "press", "check", "select"]);
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const MUTATION = /\b(add|remove|save|submit|send|create|register|sign.?up|apply|upload|update|publish|approve|reject|archive|invite|comment|checkout|purchase|pay|place.?order)\b|type\s*=\s*["']?submit/i;
const DESTRUCTION = /\b(delete|destroy|erase|factory.?reset|purge|revoke|terminate)\b/i;
const EXACT_ANCHOR = /^a\[href\s*=\s*(?:"([^"]+)"|'([^']+)')\]$/i;
const FORM_ENTRY = /^(?:#)?\/(?:[\w-]+\/)*(?:register|sign-?up)\/?$/i;
const SEARCH_SUBMIT = /^(?:button|input)?\[(?:id|name|data-test|data-testid|data-qa|data-cy)\s*=\s*["'](?:search[-_]submit|submit[-_]search)["']\]$/i;

function readOnlyCandidate(action) {
  if (action.type !== "click" && !(action.type === "press" && action.value === "Enter")) return null;
  const match = action.selector.match(EXACT_ANCHOR);
  const href = match?.[1] ?? match?.[2];
  if (href && FORM_ENTRY.test(href) && !MUTATION.test(href.replace(/[^/]+\/?$/, ""))) {
    return { kind: "navigation", href };
  }
  if (SEARCH_SUBMIT.test(action.selector)) return { kind: "search" };
  return null;
}

export function browserActionSafety(action) {
  if (!ACTIVATION_TYPES.has(action.type)) return { mutatesState: false, destructive: false, readOnlyCheck: null };
  const description = `${action.selector} ${action.value || ""}`;
  const destructive = DESTRUCTION.test(description);
  const readOnlyCheck = destructive ? null : readOnlyCandidate(action);
  return {
    mutatesState: destructive || (!readOnlyCheck && MUTATION.test(description)),
    destructive,
    readOnlyCheck,
  };
}

function blockedAction(message) {
  const error = new Error(message);
  error.classification = "test-design-or-setup";
  return error;
}

export async function verifyReadOnlyBrowserAction(locator, action, timeout) {
  const check = browserActionSafety(action).readOnlyCheck;
  if (!check) return;
  const verified = await locator.evaluate((element, candidate) => {
    if (navigator.serviceWorker?.controller) return false;
    const sameOrigin = (value) => new URL(value, location.href).origin === location.origin;
    const staysInTab = (target) => !target || target.toLowerCase() === "_self";
    if (candidate.kind === "navigation") {
      return element.tagName === "A" && element.getAttribute("href") === candidate.href
        && !element.hasAttribute("download") && !element.hasAttribute("onclick")
        && staysInTab(element.target) && sameOrigin(element.href);
    }
    const form = element.form;
    const method = element.getAttribute("formmethod") || form?.method;
    return element.type === "submit" && form && method?.toLowerCase() === "get"
      && staysInTab(element.getAttribute("formtarget") || form.target)
      && sameOrigin(element.getAttribute("formaction") || form.action)
      && Boolean(form.querySelector("input[type=search], input[role=searchbox], input[name=q], input[name*=search i], input[data-test*=search i], input[data-testid*=search i]"));
  }, check, { timeout });
  if (!verified) throw blockedAction(`Read-only ${check.kind} could not be verified for selector ${action.selector}`);
}

export async function guardReadOnlyBrowserRequests(page, actions, { always = false, origin = null, onBlocked = () => {} } = {}) {
  if (!always && !actions.some((action) => browserActionSafety(action).readOnlyCheck)) return () => {};
  let blockedMethod = null;
  let blockedNavigation = false;
  await page.route("**/*", async (route) => {
    const request = route.request();
    const method = request.method();
    if (origin && request.isNavigationRequest() && new URL(request.url()).origin !== origin) {
      blockedNavigation = true;
      onBlocked(method, "outside web origin");
      return route.abort("blockedbyclient");
    }
    if (READ_METHODS.has(method)) return route.fallback();
    blockedMethod ||= method;
    onBlocked(method, "request changes state");
    await route.abort("blockedbyclient");
  });
  return () => {
    if (blockedNavigation) throw blockedAction("Read-only replay attempted navigation outside the saved web origin; it was blocked");
    if (blockedMethod) throw blockedAction(`Read-only browser case attempted a ${blockedMethod} request; it was blocked`);
  };
}
