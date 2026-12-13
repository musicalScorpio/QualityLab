import { SaxesParser } from "saxes";

const MAX_BYTES = 512 * 1024;
const MAX_SITEMAPS = 8;
const MAX_ROUTES = 100;

function sameOriginUrl(value, base) {
  try {
    const url = new URL(value, base);
    return url.origin === base.origin && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

async function readMetadata(base, route, timeoutMs, network) {
  try {
    const url = new URL(route, base);
    const options = { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) };
    const response = network ? await network.fetch(url, options) : await fetch(url, options);
    const result = { path: route, status: response.status, mediaType: response.headers.get("content-type")?.split(";")[0] || null };
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return result;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let body = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return { ...result, body: body + decoder.decode() };
        bytes += value.byteLength;
        if (bytes > MAX_BYTES) return { ...result, note: "Size limit exceeded" };
        body += decoder.decode(value, { stream: true });
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  } catch (error) {
    return { path: route, status: null, note: error.name === "TimeoutError" ? "Request timed out" : "Request failed" };
  }
}

function sitemapLocations(xml) {
  const parser = new SaxesParser({ xmlns: true });
  const stack = [];
  const locations = [];
  let root = null;
  let text = "";
  const capture = () => stack.length === 3 && stack[2] === "loc" && (
    (root === "urlset" && stack[1] === "url") || (root === "sitemapindex" && stack[1] === "sitemap")
  );
  parser.on("doctype", () => { throw new Error("DOCTYPE is not supported"); });
  parser.on("opentag", ({ local }) => {
    stack.push(local);
    root ||= local;
    if (capture()) text = "";
  });
  for (const event of ["text", "cdata"]) {
    parser.on(event, (part) => { if (capture()) text += part; });
  }
  parser.on("closetag", () => {
    if (capture() && text.trim() && locations.length < MAX_ROUTES) locations.push(text.trim());
    stack.pop();
  });
  parser.write(xml).close();
  if (root !== "urlset" && root !== "sitemapindex") throw new Error("Unexpected sitemap root");
  return { index: root === "sitemapindex", locations };
}

export async function discoverSiteMetadata(baseURL, { timeoutMs = 5000, network = null } = {}) {
  const base = new URL(baseURL);
  const metadata = await Promise.all(["/robots.txt", "/.well-known/security.txt", "/manifest.webmanifest"]
    .map((route) => readMetadata(base, route, timeoutMs, network)));
  const [robots] = metadata;
  const queue = ["/sitemap.xml"];
  const visited = new Set();
  const candidatePaths = new Set();
  const documents = metadata.map(({ body, ...record }) => ({
    ...record,
    ...(body?.trimStart().startsWith("<") ? { note: "Returned HTML or markup instead of the requested metadata" } : {}),
  }));

  function enqueue(value) {
    const url = sameOriginUrl(value, base);
    if (url && queue.length < MAX_SITEMAPS) queue.push(url.pathname + url.search);
  }
  for (const match of (robots.body || "").matchAll(/^\s*Sitemap:\s*(\S+)\s*$/gim)) enqueue(match[1]);
  while (queue.length && visited.size < MAX_SITEMAPS) {
    const route = queue.shift();
    if (visited.has(route)) continue;
    visited.add(route);
    const { body, ...record } = await readMetadata(base, route, timeoutMs, network);
    documents.push(record);
    if (!body) continue;
    try {
      const sitemap = sitemapLocations(body);
      record.kind = sitemap.index ? "sitemap-index" : "sitemap";
      record.locations = sitemap.locations.length;
      for (const location of sitemap.locations) {
        if (sitemap.index) enqueue(location);
        else {
          const url = sameOriginUrl(location, base);
          if (url && candidatePaths.size < MAX_ROUTES) candidatePaths.add(url.pathname + url.search);
        }
      }
    } catch {
      record.note = "Response is not a supported sitemap XML document";
    }
  }
  return { documents, candidatePaths: [...candidatePaths] };
}
