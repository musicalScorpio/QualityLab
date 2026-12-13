import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { isHttpUrl, joinUrl } from "./util.js";
import { parseOpenApi, resolveSchema } from "./schema.js";

const IGNORED_DIRS = new Set([
  ".git",
  ".idea",
  ".next",
  ".qualitylab",
  ".venv",
  "__pycache__",
  "build",
  "coverage",
  "dist",
  "node_modules",
  "venv",
]);

const KNOWN_SURFACES = new Set(["rest_api", "web_ui", "cli", "library", "worker", "service"]);
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const WEB_DEPENDENCIES = [
  "@sveltejs/kit",
  "astro",
  "next",
  "nuxt",
  "react",
  "react-dom",
  "svelte",
  "vite",
  "vue",
];
const API_DEPENDENCIES = ["@nestjs/core", "express", "fastify", "koa"];

async function fileExists(file) {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

async function dirExists(directory) {
  try {
    return (await stat(directory)).isDirectory();
  } catch {
    return false;
  }
}

async function readTextIfExists(file) {
  try {
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}

async function readJsonIfExists(file) {
  const text = await readTextIfExists(file);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function walk(directory, depth = 0) {
  if (depth > 7) return [];
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(full, depth + 1)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

async function detectPython(root) {
  const candidates = [
    "pyproject.toml",
    "requirements.txt",
    "requirements-dev.txt",
    "setup.py",
    "backend/requirements.txt",
    "backend/pyproject.toml",
    "server/requirements.txt",
    "app/requirements.txt",
  ];
  const parts = [];
  for (const name of candidates) {
    const text = await readTextIfExists(path.join(root, name));
    if (text) parts.push(text);
  }
  const text = parts.join("\n").toLowerCase();
  const framework = ["fastapi", "flask", "django", "starlette"].find((name) => text.includes(name)) || null;
  return {
    present: parts.length > 0,
    framework,
    scripts: text.includes("[project.scripts]"),
  };
}

function packageDependencies(...packages) {
  const result = {};
  for (const pkg of packages) {
    if (!pkg) continue;
    Object.assign(result, pkg.dependencies || {}, pkg.devDependencies || {});
  }
  return result;
}

async function detectFrontendDir(root, config, rootPackage, frontendPackage) {
  if (config.discovery?.frontendDir) return config.discovery.frontendDir;
  if (frontendPackage) return "frontend";
  if (await fileExists(path.join(root, "frontend", "index.html"))) return "frontend";
  const dependencies = packageDependencies(rootPackage);
  if (WEB_DEPENDENCIES.some((name) => dependencies[name])) return ".";
  for (const name of ["src/App.tsx", "src/App.jsx", "src/main.tsx", "src/main.jsx", "index.html"]) {
    if (await fileExists(path.join(root, name))) return ".";
  }
  return null;
}

async function detectBackendDir(root, config, python) {
  if (config.discovery?.backendDir) return config.discovery.backendDir;
  for (const name of ["backend", "server", "api", "app"]) {
    for (const file of ["main.py", "app.py", "requirements.txt", "pyproject.toml"]) {
      if (await fileExists(path.join(root, name, file))) return name;
    }
  }
  if (python.present) return ".";
  return null;
}

async function findOpenapi(root, config, backendDir) {
  const configured = config.api?.openapi;
  if (configured) {
    if (isHttpUrl(configured)) return { url: configured };
    const candidate = path.resolve(root, configured);
    if (await fileExists(candidate)) return { file: candidate };
    if (configured.startsWith("/") && config.api?.baseURL) {
      return { url: joinUrl(config.api.baseURL, configured) };
    }
  }

  const candidates = [
    "openapi.json",
    "openapi.yaml",
    "openapi.yml",
    "api/openapi.json",
    "docs/openapi.json",
    "spec/openapi.json",
  ];
  if (backendDir && backendDir !== ".") {
    candidates.push(`${backendDir}/openapi.json`, `${backendDir}/docs/openapi.json`);
  }
  for (const name of candidates) {
    const candidate = path.join(root, name);
    if (await fileExists(candidate)) return { file: candidate };
  }
  if (config.api?.baseURL) return { url: joinUrl(config.api.baseURL, "/openapi.json") };
  return {};
}

export function parseOperations(document) {
  const paths = document?.paths;
  if (!paths || typeof paths !== "object") return [];
  const operations = [];
  for (const [route, item] of Object.entries(paths)) {
    if (!item || typeof item !== "object") continue;
    const pathParameters = Array.isArray(item.parameters) ? item.parameters : [];
    for (const [method, operation] of Object.entries(item)) {
      const verb = method.toUpperCase();
      if (!METHODS.has(verb)) continue;
      const parameters = [
        ...pathParameters,
        ...(Array.isArray(operation?.parameters) ? operation.parameters : []),
      ].map((parameter) => ({
        name: parameter?.name || null,
        in: parameter?.in || null,
        required: Boolean(parameter?.required),
        schema: resolveSchema(document, parameter?.schema),
      }));
      const bodyContent = operation?.requestBody?.content || {};
      const bodyMediaType = Object.keys(bodyContent).find((name) => name === "application/json") || Object.keys(bodyContent)[0] || null;
      const responseEntries = operation?.responses && typeof operation.responses === "object"
        ? Object.entries(operation.responses)
        : [];
      const responseEntry = responseEntries.find(([status]) => /^2\d\d$/.test(status))
        || responseEntries.find(([status]) => /^2xx$/i.test(status))
        || responseEntries.find(([status]) => status.toLowerCase() === "default")
        || responseEntries[0]
        || null;
      const responseContent = responseEntry?.[1]?.content || {};
      const responseMediaType = Object.keys(responseContent).find((name) => name === "application/json")
        || Object.keys(responseContent).find((name) => name.endsWith("+json"))
        || Object.keys(responseContent)[0]
        || null;
      operations.push({
        method: verb,
        path: route,
        operationId: operation?.operationId || null,
        summary: operation?.summary || null,
        tags: Array.isArray(operation?.tags) ? operation.tags : [],
        deprecated: Boolean(operation?.deprecated),
        hasBody: Boolean(operation?.requestBody),
        requestBodyRequired: Boolean(operation?.requestBody?.required),
        requestBodyMediaType: bodyMediaType,
        requestSchema: resolveSchema(document, bodyMediaType ? bodyContent[bodyMediaType]?.schema : null),
        responseStatuses: operation?.responses && typeof operation.responses === "object"
          ? Object.keys(operation.responses)
          : [],
        responseMediaType,
        responseSchema: resolveSchema(document, responseMediaType ? responseContent[responseMediaType]?.schema : null),
        parameters,
        security: Array.isArray(operation?.security) ? operation.security : Array.isArray(document?.security) ? document.security : [],
      });
    }
  }
  return operations.sort((a, b) => {
    if (a.path !== b.path) return a.path.localeCompare(b.path);
    return a.method.localeCompare(b.method);
  });
}

function wordpressSchema(argument = {}) {
  const type = Array.isArray(argument.type) ? argument.type.find((item) => item !== "null") : argument.type;
  const schema = { type: type || (argument.enum ? "string" : "string") };
  for (const key of ["default", "minimum", "maximum", "minLength", "maxLength", "format"]) {
    if (argument[key] !== undefined) schema[key] = argument[key];
  }
  if (Array.isArray(argument.enum)) schema.enum = argument.enum;
  if (argument.items) schema.items = wordpressSchema(argument.items);
  return schema;
}

function replaceWordPressNamedGroups(route) {
  const input = String(route);
  let output = "";
  for (let index = 0; index < input.length;) {
    if (!input.startsWith("(?P<", index)) {
      output += input[index];
      index += 1;
      continue;
    }
    const nameEnd = input.indexOf(">", index + 4);
    if (nameEnd < 0) { output += input[index]; index += 1; continue; }
    const name = input.slice(index + 4, nameEnd);
    let depth = 1;
    let cursor = nameEnd + 1;
    for (; cursor < input.length && depth > 0; cursor += 1) {
      if (input[cursor] === "\\") { cursor += 1; continue; }
      if (input[cursor] === "(") depth += 1;
      else if (input[cursor] === ")") depth -= 1;
    }
    if (depth !== 0) { output += input[index]; index += 1; continue; }
    output += `{${name}}`;
    index = cursor;
  }
  return output;
}

function wordpressPath(route) {
  return replaceWordPressNamedGroups(route)
    .replace(/\(\?:\/\{([A-Za-z0-9_]+)\}\)\?/g, "/{$1}")
    .replace(/\\\//g, "/");
}

export function parseWordPressOperations(document) {
  if (!document?.routes || typeof document.routes !== "object") return [];
  const operations = [];
  const seen = new Set();
  for (const [rawRoute, route] of Object.entries(document.routes)) {
    if (!route || typeof route !== "object") continue;
    const discoveredPath = wordpressPath(rawRoute);
    const convertedPath = discoveredPath === "/" ? "/wp-json/" : `/wp-json${discoveredPath}`;
    if (/[()\[\]|+*]/.test(convertedPath)) continue;
    const endpoints = Array.isArray(route.endpoints) ? route.endpoints : [];
    const routeMethods = Array.isArray(route.methods) ? route.methods : [];
    const methods = new Set(routeMethods.map((method) => String(method).toUpperCase()));
    for (const endpoint of endpoints) for (const method of endpoint.methods || []) methods.add(String(method).toUpperCase());
    for (const method of methods) {
      if (!METHODS.has(method)) continue;
      const endpoint = endpoints.find((item) => (item.methods || []).map((value) => String(value).toUpperCase()).includes(method)) || {};
      const args = endpoint.args && typeof endpoint.args === "object" ? endpoint.args : {};
      const parameters = Object.entries(args).map(([name, argument]) => ({
        name,
        in: convertedPath.includes(`{${name}}`) ? "path" : "query",
        required: Boolean(argument?.required),
        schema: wordpressSchema(argument),
      }));
      const key = `${method} ${convertedPath}`;
      if (seen.has(key)) continue;
      seen.add(key);
      operations.push({
        method,
        path: convertedPath,
        namespace: route.namespace || null,
        operationId: `wordpress_${method.toLowerCase()}_${convertedPath.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "")}`,
        summary: `${route.namespace || "wordpress"} ${method} ${convertedPath}`,
        hasBody: ["POST", "PUT", "PATCH"].includes(method),
        requestBodyRequired: false,
        requestBodyMediaType: "application/json",
        requestSchema: null,
        responseStatuses: [],
        parameters,
        source: "wordpress-rest-index",
      });
    }
  }
  return operations.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

export function parseApiDocument(document, discovery = "auto") {
  if (discovery === "wordpress" || (discovery === "auto" && document?.routes && !document?.paths)) {
    return parseWordPressOperations(document);
  }
  return parseOperations(document);
}

function makeScreen(route, extra = {}) {
  const raw = String(route);
  const normalized = raw.startsWith("/") ? raw : `/${raw}`;
  const dynamic = /[:{*]/.test(normalized);
  const resolvedPath = dynamic
    ? normalized.replace(/\{([^}]+)\}/g, "1").replace(/:[A-Za-z0-9_]+/g, "1")
    : normalized;
  return { path: normalized, resolvedPath, dynamic, ...extra };
}

function sortScreens(screens) {
  return screens.sort((a, b) => {
    if (a.path === "/") return -1;
    if (b.path === "/") return 1;
    if (a.dynamic !== b.dynamic) return a.dynamic ? 1 : -1;
    return a.path.localeCompare(b.path);
  });
}

async function discoverScreens(root, frontendDir, config) {
  const configured = config.web?.screens;
  if (Array.isArray(configured) && configured.length) {
    return sortScreens(
      configured
        .map((item) => (typeof item === "string" ? makeScreen(item) : item?.path ? makeScreen(item.path, item) : null))
        .filter(Boolean),
    );
  }
  // A black-box website has no local frontend tree, but it still has a root
  // screen that the runtime crawler can expand into the same-origin graph.
  if (!frontendDir) return config.web?.baseURL ? [makeScreen("/")] : [];

  const sourceRoot = (await dirExists(path.join(root, frontendDir, "src")))
    ? path.join(root, frontendDir, "src")
    : path.join(root, frontendDir);
  const files = (await walk(sourceRoot)).filter((file) => /\.(jsx?|tsx?)$/.test(file));
  const found = new Map();

  const add = (route) => {
    if (!route || route === "*" || route.startsWith("#") || isHttpUrl(route)) return;
    const screen = makeScreen(route);
    if (!found.has(screen.path)) found.set(screen.path, screen);
  };

  for (const file of files.slice(0, 500)) {
    const text = await readTextIfExists(file);
    if (!text) continue;
    for (const match of text.matchAll(/\bpath\s*=\s*["']([^"']+)["']/g)) add(match[1]);
    for (const match of text.matchAll(/\bnavigate\(\s*["']([^"']+)["']/g)) add(match[1]);
  }

  if (!found.size) return [makeScreen("/")];
  if (!found.has("/")) found.set("/", makeScreen("/"));
  return sortScreens([...found.values()]);
}

async function detectServers({ root, config, frontendDir, frontendPackage, rootPackage, backendDir, openapi, python }) {
  if (Array.isArray(config.servers) && config.servers.length) return [];
  const servers = [];

  if (frontendDir) {
    const packageData = frontendDir === "." ? rootPackage : frontendPackage;
    const script = packageData?.scripts?.dev;
    if (script) {
      const prefix = frontendDir === "." ? [] : ["--prefix", frontendDir];
      const env = {};
      const apiURL = config.api?.baseURL;
      if (apiURL) env.VITE_API_BASE_URL = apiURL;
      servers.push({
        name: "web",
        command: ["npm", ...prefix, "run", "dev", "--", "--host", "127.0.0.1", "--port", "5173", "--strictPort"],
        url: "http://127.0.0.1:5173",
        env,
        timeoutMs: 120000,
      });
    }
  }

  if (backendDir && (python.framework === "fastapi" || openapi.url)) {
    const modules = [
      "backend.main",
      "backend.app",
      "app.main",
      "app.app",
      "main",
      "app",
    ];
    let module = null;
    for (const candidate of modules) {
      const file = path.join(root, `${candidate.replaceAll(".", "/")}.py`);
      const text = await readTextIfExists(file);
      if (text && text.includes("FastAPI(")) {
        module = candidate;
        break;
      }
    }
    if (module) {
      let python = "python3";
      for (const candidate of [".venv/bin/python", "backend/.venv/bin/python", "venv/bin/python"]) {
        if (await fileExists(path.join(root, candidate))) {
          python = path.join(root, candidate);
          break;
        }
      }
      const url = openapi.url || "http://127.0.0.1:8000/openapi.json";
      const port = (() => {
        try {
          return new URL(url).port || "8000";
        } catch {
          return "8000";
        }
      })();
      servers.push({
        name: "api",
        command: [python, "-m", "uvicorn", `${module}:app`, "--host", "127.0.0.1", "--port", port],
        url,
        env: { PYTHONPATH: root },
        timeoutMs: 120000,
      });
    }
  }

  return servers;
}

function detectSurfaces({ frontendDir, openapi, python, rootPackage, config }) {
  const surfaces = new Set();
  const dependencies = packageDependencies(rootPackage);
  if (frontendDir || config.web?.baseURL) surfaces.add("web_ui");
  if (config.api?.baseURL || openapi.file || openapi.url || python.framework || API_DEPENDENCIES.some((name) => dependencies[name])) {
    surfaces.add("rest_api");
  }
  if (rootPackage?.bin || python.scripts) surfaces.add("cli");
  if (!surfaces.size && (rootPackage?.main || rootPackage?.exports || python.present)) {
    surfaces.add("library");
  }
  return surfaces;
}

export async function discoverApp(projectDir, config) {
  const root = path.resolve(projectDir);
  const warnings = [];
  const rootPackage = await readJsonIfExists(path.join(root, "package.json"));
  const frontendPackage = await readJsonIfExists(path.join(root, "frontend", "package.json"));
  const factoryConfig = await readJsonIfExists(path.join(root, ".factory", "config.json"));
  const python = await detectPython(root);

  const frontendDir = await detectFrontendDir(root, config, rootPackage, frontendPackage);
  const backendDir = await detectBackendDir(root, config, python);
  const openapi = await findOpenapi(root, config, backendDir);

  let operations = [];
  if (openapi.file) {
    const document = parseOpenApi(await readTextIfExists(openapi.file));
    if (document) {
      operations = parseOperations(document);
    } else {
      warnings.push(`Could not parse OpenAPI file: ${path.relative(root, openapi.file)}`);
    }
  } else if (openapi.url) {
    const discoveryLabel = config.api?.discovery === "wordpress" ? "WordPress REST" : "OpenAPI";
    warnings.push(`${discoveryLabel} operations will be fetched at run time from ${openapi.url}`);
  }

  const screens = await discoverScreens(root, frontendDir, config);
  if (frontendDir && !screens.length) {
    warnings.push("No UI routes discovered; defaulting to /");
  }

  const surfaces = detectSurfaces({ frontendDir, openapi, python, rootPackage, config });
  const declaredSurfaces = Array.isArray(factoryConfig?.factory?.qa?.surfaces)
    ? factoryConfig.factory.qa.surfaces.filter((surface) => KNOWN_SURFACES.has(surface))
    : [];
  for (const surface of declaredSurfaces) surfaces.add(surface);

  const servers = await detectServers({
    root,
    config,
    frontendDir,
    frontendPackage,
    rootPackage,
    backendDir,
    openapi,
    python,
  });
  const webServer = servers.find((server) => server.name === "web");
  const apiServer = servers.find((server) => server.name === "api");
  const webBaseURL = config.web?.baseURL || webServer?.url || null;
  const apiBaseURL =
    config.api?.baseURL ||
    (apiServer?.url ? apiServer.url.replace(/\/openapi\.json$/, "") : null);

  if (surfaces.has("web_ui") && !webBaseURL) {
    warnings.push("web.baseURL is not set; UI suites will fail until it is configured");
  }
  if (surfaces.has("rest_api") && !apiBaseURL && !openapi.file) {
    warnings.push("api.baseURL is not set; API suites will fail until it is configured");
  }
  if (servers.length) {
    warnings.push(`auto-start servers: ${servers.map((server) => server.name).join(", ")}`);
  }

  const dynamicScreens = screens.filter((screen) => screen.dynamic);
  if (dynamicScreens.length) {
    warnings.push(`${dynamicScreens.length} dynamic screen(s) use sample value "1"`);
  }

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    root,
    name: config.name || rootPackage?.name || frontendPackage?.name || path.basename(root),
    surfaces: [...surfaces].sort(),
    declaredSurfaces,
    language: {
      primary: python.present ? "python" : rootPackage ? "javascript" : "unknown",
      frontend: frontendDir ? "javascript" : null,
      backend: python.framework || null,
    },
    web: {
      baseURL: webBaseURL,
      frontendDir,
      screens,
      maxPages: config.web?.maxPages ?? 25,
    },
    api: {
      baseURL: apiBaseURL,
      openapiFile: openapi.file || null,
      openapiUrl: openapi.url || null,
      operations,
    },
    servers,
    warnings,
  };
}
