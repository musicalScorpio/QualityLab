import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fail, ok } from "./helpers.js";
import { hasConfiguredAdapter, runConfiguredAdapter } from "./adapter.js";

const IGNORED = new Set([".git", ".qualitylab", ".venv", "node_modules", "dist", "build"]);
const RULES = [
  { id: "private-key", severity: "critical", pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { id: "aws-access-key", severity: "critical", pattern: /AKIA[0-9A-Z]{16}/ },
  { id: "generic-secret", severity: "high", pattern: /(?:api[_-]?key|secret|password)\s*[:=]\s*["'][^"']{12,}["']/i },
  { id: "shell-execution", severity: "high", pattern: /(?:shell\s*:\s*true|shell=True|os\.system\(|child_process\.exec\()/ },
  { id: "unsafe-eval", severity: "high", pattern: /\beval\s*\(/ },
];
const THIS_FILE = path.resolve(fileURLToPath(import.meta.url));

function securityFail(name, detail, severity = "medium") {
  return { name, status: "failed", detail, severity };
}

async function blackBoxChecks(ctx) {
  const baseURL = ctx.manifest.web?.baseURL || ctx.manifest.api?.baseURL;
  if (!baseURL) return [];
  const checks = [];
  const target = new URL(baseURL);
  if (target.protocol !== "https:") checks.push(securityFail("security transport HTTPS", `${target.origin} is not HTTPS`, "high"));
  else checks.push(ok("security transport HTTPS", `${target.origin} uses HTTPS`));

  let response;
  try {
    response = await ctx.http.request("GET", target.pathname || "/", {
      headers: { Origin: "https://qualitylab.invalid" },
      timeoutMs: ctx.config.api?.timeoutMs,
    });
  } catch (error) {
    return [...checks, securityFail("security response inspection", error.message, "high")];
  }

  const headers = response.headers || {};
  const policies = [
    ["strict-transport-security", "security header HSTS", "high", "Missing Strict-Transport-Security; browsers are not instructed to enforce HTTPS"],
    ["content-security-policy", "security header CSP", "high", "Missing Content-Security-Policy; injected content has fewer browser-enforced restrictions"],
    ["x-content-type-options", "security header nosniff", "medium", "Missing X-Content-Type-Options: nosniff"],
    ["referrer-policy", "security header referrer policy", "low", "Missing Referrer-Policy"],
    ["permissions-policy", "security header permissions policy", "low", "Missing Permissions-Policy"],
  ];
  for (const [header, name, severity, missing] of policies) {
    if (!headers[header]) checks.push(securityFail(name, missing, severity));
    else checks.push(ok(name, `${header}: ${headers[header]}`));
  }
  if (!headers["x-frame-options"] && !/frame-ancestors/i.test(headers["content-security-policy"] || "")) {
    checks.push(securityFail("security clickjacking protection", "Neither X-Frame-Options nor CSP frame-ancestors is present", "medium"));
  } else checks.push(ok("security clickjacking protection", "Frame embedding is restricted"));

  const allowOrigin = headers["access-control-allow-origin"];
  const allowCredentials = headers["access-control-allow-credentials"];
  if (allowOrigin === "*" && String(allowCredentials).toLowerCase() === "true") {
    checks.push(securityFail("security CORS credentials", "Wildcard origin is combined with credentialed CORS", "high"));
  } else checks.push(ok("security CORS policy", allowOrigin ? `allow-origin=${allowOrigin}` : "No permissive CORS response to an untrusted origin"));

  const cookies = headers["set-cookie"] || "";
  if (cookies) {
    if (!/\bSecure\b/i.test(cookies)) checks.push(securityFail("security cookie Secure flag", "At least one response cookie lacks the Secure attribute", "high"));
    else checks.push(ok("security cookie Secure flag", "Response cookies include Secure"));
    if (!/\bHttpOnly\b/i.test(cookies)) checks.push(securityFail("security cookie HttpOnly flag", "At least one response cookie lacks the HttpOnly attribute", "medium"));
    else checks.push(ok("security cookie HttpOnly flag", "Response cookies include HttpOnly"));
    if (!/\bSameSite=/i.test(cookies)) checks.push(securityFail("security cookie SameSite flag", "At least one response cookie lacks an explicit SameSite policy", "medium"));
    else checks.push(ok("security cookie SameSite flag", "Response cookies include SameSite"));
  } else checks.push(ok("security cookies", "No cookies were set by the inspected anonymous response"));

  const exposedServer = headers.server || headers["x-powered-by"];
  if (exposedServer && /\d+\.\d+/.test(exposedServer)) checks.push(securityFail("security server version disclosure", `Response exposes ${exposedServer}`, "low"));
  const body = String(response.text || "").toLowerCase();
  const leak = ["traceback (most recent call last)", "fatal error:", "stack trace:", "sql syntax"].find((marker) => body.includes(marker));
  if (leak) checks.push(securityFail("security error disclosure", `Response contains internal error marker: ${leak}`, "high"));
  else checks.push(ok("security error disclosure", "No common stack trace or database error markers in the response"));
  return checks;
}

async function walk(directory, output = [], depth = 0) {
  if (depth > 8 || output.length > 5000) return output;
  let entries = [];
  try { entries = await readdir(directory, { withFileTypes: true }); } catch { return output; }
  for (const entry of entries) {
    if (IGNORED.has(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(full, output, depth + 1);
    else if (entry.isFile()) output.push(full);
  }
  return output;
}

export function shouldScanSourceFile(file, root, config = {}) {
  const absolute = path.resolve(file);
  if (absolute === THIS_FILE) return false;
  const relative = path.relative(root, absolute).split(path.sep).join("/");
  if (config.security?.scanTests !== true && /(^|\/)(?:test|tests|spec|specs|fixtures)(\/|$)/i.test(relative)) return false;
  return !(config.security?.excludePaths || []).some((entry) => relative === entry || relative.startsWith(`${String(entry).replace(/\/$/, "")}/`));
}

export async function securitySuite(ctx) {
  const findings = [];
  for (const file of await walk(ctx.manifest.root)) {
    try {
      if (!shouldScanSourceFile(file, ctx.manifest.root, ctx.config)) continue;
      if ((await stat(file)).size > 1_000_000) continue;
      const text = await readFile(file, "utf8");
      for (const rule of RULES) if (rule.pattern.test(text)) findings.push({ rule: rule.id, severity: rule.severity, file: path.relative(ctx.manifest.root, file) });
    } catch { /* binary or unreadable */ }
  }
  const checks = findings.length
    ? findings.map((item) => securityFail(`security ${item.rule}`, `${item.severity}: ${item.file}`, item.severity))
    : [];
  checks.push(...await blackBoxChecks(ctx));
  if (!checks.length) checks.push(ok("security baseline", "No high-confidence built-in findings"));
  if (hasConfiguredAdapter(ctx.config, "security")) checks.push(...await runConfiguredAdapter(ctx, "security", "configured SAST/SCA/secrets/DAST checks passed"));
  return checks;
}
