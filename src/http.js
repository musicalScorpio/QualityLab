import { isHttpUrl, truncate, valueAtPath } from "./util.js";

function resolveUrl(baseURL, pathOrUrl) {
  if (isHttpUrl(pathOrUrl)) return pathOrUrl;
  if (!baseURL) return null;
  try {
    return new URL(pathOrUrl, baseURL.endsWith("/") ? baseURL : `${baseURL}/`).toString();
  } catch {
    return null;
  }
}

export function createHttpClient({ baseURL, token, timeoutMs = 15000, headers = {} }) {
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
    if (options.body !== undefined) {
      init.body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
      requestHeaders["content-type"] = requestHeaders["content-type"] || "application/json";
    }

    const response = await fetch(url, init);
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

export async function resolveAuth(config) {
  const envToken = process.env.QUALITYLAB_AUTH_TOKEN;
  const auth = config.auth || {};
  const configuredToken = envToken || auth.token;
  if (configuredToken) {
    return {
      token: configuredToken,
      headers: { Authorization: `Bearer ${configuredToken}` },
      source: envToken ? "environment" : "config",
    };
  }
  if (!auth.login) {
    return { token: null, headers: {}, source: "none" };
  }

  const baseURL = auth.login.baseURL || config.api?.baseURL || config.web?.baseURL;
  if (!baseURL) {
    throw new Error("auth.login requires api.baseURL or web.baseURL");
  }
  const client = createHttpClient({
    baseURL,
    timeoutMs: config.api?.timeoutMs ?? 15000,
  });
  const response = await client.request(auth.login.method || "POST", auth.login.url, {
    body: auth.login.body || {},
  });
  if (response.status >= 400) {
    throw new Error(`Login failed: HTTP ${response.status} ${truncate(response.text)}`);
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
  };
}
