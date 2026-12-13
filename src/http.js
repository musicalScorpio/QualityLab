import { isHttpUrl, valueAtPath } from "./util.js";
import { authenticationProfile, environmentValue } from "./auth.js";
import { resolveCredentialReference, resolveCredentialReferences } from "./credentials.js";

function resolveUrl(baseURL, pathOrUrl) {
  if (isHttpUrl(pathOrUrl)) return pathOrUrl;
  if (!baseURL) return null;
  try {
    return new URL(pathOrUrl, baseURL.endsWith("/") ? baseURL : `${baseURL}/`).toString();
  } catch {
    return null;
  }
}

export function createHttpClient({ baseURL, token, timeoutMs = 15000, headers = {}, network = null }) {
  const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};

  async function request(method, pathOrUrl, options = {}) {
    const resolved = resolveUrl(baseURL, pathOrUrl);
    if (!resolved) {
      throw new Error(`Cannot resolve "${pathOrUrl}"; set web.baseURL or api.baseURL`);
    }
    const url = new URL(resolved);
    for (const [key, value] of Object.entries(options.query || {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }

    const requestHeaders = { ...authHeaders, ...headers, ...(options.headers || {}) };
    const init = {
      method: String(method).toUpperCase(),
      headers: requestHeaders,
      signal: AbortSignal.timeout(options.timeoutMs ?? timeoutMs),
    };
    if (options.redirect) init.redirect = options.redirect;
    if (options.body !== undefined) {
      init.body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
      requestHeaders["content-type"] = requestHeaders["content-type"] || "application/json";
    }

    const response = network ? await network.fetch(url, init) : await fetch(url, init);
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return {
      ok: response.ok,
      status: response.status,
      headers: Object.fromEntries(response.headers.entries()),
      text,
      json,
      url: url.toString(),
      method: init.method,
    };
  }

  return { request, baseURL, headers: authHeaders };
}

export async function resolveAuth(config, { identity = null, network = null } = {}) {
  const rootAuth = config.auth || {};
  const profile = authenticationProfile(rootAuth, identity);
  const auth = profile || rootAuth;
  const envToken = identity ? null : process.env.QUALITYLAB_AUTH_TOKEN;
  const referencedToken = auth.tokenCredential
    ? await resolveCredentialReference(auth.tokenCredential, { projectDir: config.__projectDir, label: "authentication token" })
    : auth.tokenEnv ? environmentValue(auth.tokenEnv, "authentication token") : null;
  const configuredToken = envToken || referencedToken || auth.token;
  if (configuredToken) {
    return {
      token: configuredToken,
      headers: { Authorization: `Bearer ${configuredToken}` },
      source: envToken ? "environment" : auth.tokenCredential ? `identity:${profile?.name || identity || "default"}` : referencedToken ? `environment:${auth.tokenEnv}` : profile ? `identity:${profile.name}` : "config",
      identity: profile?.name || identity || null,
    };
  }
  if (!auth.login) {
    return { token: null, headers: {}, source: "none", identity: profile?.name || identity || null };
  }

  const baseURL = auth.login.baseURL || config.api?.baseURL || config.web?.baseURL;
  if (!baseURL) {
    throw new Error("auth.login requires api.baseURL or web.baseURL");
  }
  const client = createHttpClient({
    baseURL,
    timeoutMs: config.api?.timeoutMs ?? 15000,
    network,
  });
  const response = await client.request(auth.login.method || "POST", auth.login.url, {
    body: await resolveCredentialReferences(auth.login.body || {}, { projectDir: config.__projectDir, label: "auth.login.body" }),
  });
  if (response.status >= 400) {
    throw new Error(`Login failed: HTTP ${response.status}`);
  }
  const tokenPath = auth.login.tokenPath || "token";
  const token = valueAtPath(response.json, tokenPath);
  if (!token || typeof token !== "string") {
    throw new Error(`Login succeeded but tokenPath "${tokenPath}" was not found`);
  }
  return {
    token,
    headers: { Authorization: `Bearer ${token}` },
    source: "login",
    identity: profile?.name || identity || null,
  };
}
