// This adapter is deliberately an allowlist, not a generic JSON-to-RDF converter.
// It accepts only facts from the existing model/manifest that have explicit input
// provenance. It never reads a registry, evaluation, report, prior finding or prompt.
import { sha256 } from "../tools/hash.js";
import { containsCredentialMaterial } from "../tools/secrets.js";

const list = (value) => Array.isArray(value) ? value : [];
const identifier = (value) => typeof value === "string" && /^[A-Za-z0-9_.-]{1,160}$/.test(value) ? value : null;
const route = (value) => typeof value === "string" && value.length <= 500 && /^\/(?!\/)[A-Za-z0-9/_.~{}:-]*$/.test(value) && !value.split("/").some((p) => p === ".." || p === ".") ? value : null;
const method = (value) => typeof value === "string" && ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "TRACE"].includes(value.toUpperCase()) ? value.toUpperCase() : null;
const alias = (value) => value == null ? "anonymous" : identifier(value);
const approvedFile = (value) => typeof value === "string" && /^docs\/qualitylab-requirements\/[A-Za-z0-9_. -]+\.(md|txt|feature)$/i.test(value.replaceAll("\\", "/")) && value.length <= 300 && !value.includes("..");
const requirementText = (value) => typeof value === "string" && value.trim().length > 0 && value.length <= 8000 && !containsCredentialMaterial(value) ? value.trim() : null;
const escapePointer = (value) => String(value).replaceAll("~", "~0").replaceAll("/", "~1");

export function projectDiscovery({ run, model, manifest, modelHash, manifestHash }) {
  if (!model || typeof model !== "object" || !manifest || typeof manifest !== "object") throw new Error("Invalid discovery artifacts");
  const records = new Map();
  const links = new Map();
  const omissions = { unapprovedRequirement: 0, invalidRecord: 0, unresolvedNavigation: 0 };
  function add(kind, key, label, status, artifact, hash, pointer, attributes = {}) {
    const id = sha256([kind, ...key]);
    if (!records.has(id)) records.set(id, { id, kind, label, status, source: { artifact, sha256: hash, pointer }, attributes });
    return id;
  }
  function link(kind, from, to, pointer) {
    const id = sha256([kind, from, to]);
    if (!links.has(id)) links.set(id, { id, kind, from, to, source: { artifact: "application-manifest.json", sha256: manifestHash, pointer } });
  }
  for (const [field, kind, labelField] of [["userStories", "UserStory", "title"], ["acceptanceCriteria", "AcceptanceCriterion", "description"]]) {
    list(model.requirements?.[field]).forEach((item, i) => {
      if (!approvedFile(item?.file)) { omissions.unapprovedRequirement++; return; }
      const id = identifier(item?.id), label = requirementText(item?.[labelField]);
      if (!id || !label) { omissions.invalidRecord++; return; }
      add(kind, [item.file.replaceAll("\\", "/"), id], label, "specified", "application-model.json", modelHash,
        `/requirements/${field}/${i}`, { externalId: id, requirementFile: item.file.replaceAll("\\", "/") });
    });
  }
  // The pre-execution manifest supplies the API and runtime inventory. Do not use
  // the model's later web snapshot: it can include state observed during testing.
  list(manifest.api?.operations).forEach((op, i) => {
    const p = route(op?.path), m = method(op?.method);
    if (!p || !m) { omissions.invalidRecord++; return; }
    const base = `/api/operations/${i}`;
    const operation = add("ApiOperation", [m, p], `${m} ${p}`, "discovered", "application-manifest.json", manifestHash, base, { path: p, method: m });
    // Project only schema declarations, never examples, defaults, bodies or response
    // values. No guessed foreign keys or business constraints are added in M1.
    for (const [field, direction] of [["requestSchema", "request"], ["responseSchema", "response"]]) {
      const schema = op[field];
      const properties = schema?.properties;
      if (properties == null) continue;
      // JSON arrays and primitive values are not OpenAPI property maps.
      // Do not invent semantic property names from numeric array indices.
      if (typeof properties !== "object" || Array.isArray(properties)) { omissions.invalidRecord++; continue; }
      for (const [index, [name, prop]] of Object.entries(properties).entries()) {
        if (index >= 200) { omissions.invalidRecord++; break; }
        if (!identifier(name) || !["string", "integer", "number", "boolean", "object", "array", "null"].includes(prop?.type)) { omissions.invalidRecord++; continue; }
        const property = add("ApiProperty", [m, p, direction, name], name, "discovered", "application-manifest.json", manifestHash,
          `${base}/${field}/properties/${escapePointer(name)}`, { direction, dataType: prop.type });
        link("describesOperation", property, operation, `${base}/${field}/properties/${escapePointer(name)}`);
      }
    }
  });
  const screens = new Map();
  function screen(p, identity, status, pointer) {
    const key = JSON.stringify([p, identity]);
    if (screens.has(key)) return screens.get(key);
    const id = add("Screen", [p, identity], p, status, "application-manifest.json", manifestHash, pointer, { path: p, role: identity });
    screens.set(key, id);
    if (identity !== "anonymous") {
      const actor = add("IdentityAlias", [identity], identity, "observed", "application-manifest.json", manifestHash, pointer, {});
      link("observedFor", id, actor, pointer);
    }
    return id;
  }
  list(manifest.web?.runtimeGraph?.pages).forEach((page, i) => {
    const p = route(page?.path), identity = alias(page?.identity);
    if (!p || !identity) { omissions.invalidRecord++; return; }
    screen(p, identity, "observed", `/web/runtimeGraph/pages/${i}`);
  });
  list(manifest.web?.screens).forEach((page, i) => {
    const p = route(page?.resolvedPath || page?.path);
    if (!p) { omissions.invalidRecord++; return; }
    // Static route declarations are not evidence of an anonymous or authenticated visit.
    add("Screen", [p, "unspecified"], p, "discovered", "application-manifest.json", manifestHash, `/web/screens/${i}`, { path: p, role: "unspecified" });
  });
  list(manifest.web?.runtimeGraph?.edges).forEach((edge, i) => {
    const identity = alias(edge?.identity), from = route(edge?.from), to = route(edge?.to);
    const a = screens.get(JSON.stringify([from, identity])), b = screens.get(JSON.stringify([to, identity]));
    if (!identity || !a || !b) { omissions.unresolvedNavigation++; return; }
    link("navigatesTo", a, b, `/web/runtimeGraph/edges/${i}`);
  });
  return {
    version: 1,
    projectId: run.project_id,
    runId: run.run_id,
    records: [...records.values()].sort((a, b) => a.id.localeCompare(b.id)),
    links: [...links.values()].sort((a, b) => a.id.localeCompare(b.id)),
    omissions,
  };
}
