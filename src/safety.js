const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function matches(value, pattern) {
  if (!pattern) return true;
  try { return new RegExp(pattern, "i").test(String(value || "")); }
  catch { return false; }
}

function matchingRule(config, operation) {
  const rules = Array.isArray(config.safety?.mutationRules) ? config.safety.mutationRules : [];
  return rules.find((rule) => {
    if (rule.enabled === false) return false;
    if (rule.surface && rule.surface !== operation.surface) return false;
    if (Array.isArray(rule.methods) && rule.methods.length && !rule.methods.map((item) => String(item).toUpperCase()).includes(operation.method)) return false;
    return matches(operation.path, rule.pathPattern) && matches(operation.description, rule.actionPattern);
  }) || null;
}

export function operationSafety(config, candidate = {}) {
  const operation = {
    surface: candidate.surface || "unknown",
    method: String(candidate.method || "GET").toUpperCase(),
    path: candidate.path || "",
    description: candidate.description || "",
  };
  const destructive = candidate.destructive === true || operation.method === "DELETE";
  const mutating = candidate.mutatesState === true || destructive || MUTATING_METHODS.has(operation.method);
  if (!mutating) return { allowed: true, classification: "read-only", rule: null, reason: null };
  const rule = matchingRule(config, operation);
  if (rule?.effect === "deny") return { allowed: false, classification: destructive ? "destructive" : "mutation", rule: rule.id || null, reason: `blocked by safety rule ${rule.id || "unnamed"}` };
  const globalAllowed = destructive
    ? config.safety?.allowDestructive === true && config.safety?.allowDataMutation === true
    : config.safety?.allowDataMutation === true;
  const scopedAllowed = rule?.effect === "allow" && (!destructive || rule.classification === "destructive");
  if (!globalAllowed && !scopedAllowed) {
    return {
      allowed: false,
      classification: destructive ? "destructive" : "mutation",
      rule: rule?.id || null,
      reason: destructive
        ? "destructive execution is disabled (safety.allowDestructive=false and no matching allow rule)"
        : "data mutation is disabled (safety.allowDataMutation=false and no matching allow rule)",
    };
  }
  if (scopedAllowed && !destructive && rule.requireCleanup !== false && !rule.cleanup && !config.testData?.cleanup) {
    return { allowed: false, classification: "mutation", rule: rule.id || null, reason: `safety rule ${rule.id || "unnamed"} requires an explicit cleanup strategy` };
  }
  return { allowed: true, classification: destructive ? "destructive" : "reversible-mutation", rule: rule?.id || null, reason: null };
}

export function isLocalTarget(value) {
  if (!value) return false;
  try { return LOCAL_HOSTS.has(new URL(value).hostname); } catch { return false; }
}

export function assertTargetSafety(config, suites) {
  if (suites.includes("adversarial") && (config.adversarial?.mode ?? "safe") !== "safe") {
    throw new Error('Non-safe adversarial mode is blocked. Set adversarial.mode="safe" for functional misuse checks.');
  }
  const mutationRules = (config.safety?.mutationRules || []).filter((rule) => rule.effect === "allow" && rule.enabled !== false);
  const mutationEnabled = config.safety?.allowDataMutation === true || mutationRules.length > 0;
  const destructiveEnabled = config.safety?.allowDestructive === true || mutationRules.some((rule) => rule.classification === "destructive");
  if (!mutationEnabled && !destructiveEnabled) return;
  const targets = [config.web?.baseURL, config.api?.baseURL].filter(Boolean);
  const remote = targets.filter((target) => !isLocalTarget(target));
  if (!remote.length) return;
  const allowed = new Set(config.safety?.allowedHosts || []);
  const unauthorized = remote.filter((target) => {
    try { return !allowed.has(new URL(target).hostname); } catch { return true; }
  });
  if (unauthorized.length) {
    throw new Error(`State-changing or destructive execution is blocked for remote targets that are not explicitly allowlisted: ${unauthorized.join(", ")}. Add only hostnames you own to safety.allowedHosts.`);
  }
}
