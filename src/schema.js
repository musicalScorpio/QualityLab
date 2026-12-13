function pointer(document, ref) {
  if (!ref?.startsWith("#/")) return null;
  return ref.slice(2).split("/").reduce((value, key) => value?.[key.replaceAll("~1", "/").replaceAll("~0", "~")], document);
}

export function resolveSchema(document, schema, seen = new Set()) {
  if (!schema || typeof schema !== "object") return null;
  if (schema.$ref) {
    if (seen.has(schema.$ref)) return null;
    seen.add(schema.$ref);
    return resolveSchema(document, pointer(document, schema.$ref), seen);
  }
  return schema;
}

export function sampleFromSchema(schema) {
  if (!schema || typeof schema !== "object") return "qualitylab";
  if (schema.example !== undefined) return structuredClone(schema.example);
  if (schema.default !== undefined) return structuredClone(schema.default);
  if (Array.isArray(schema.enum) && schema.enum.length) return structuredClone(schema.enum[0]);
  const type = schema.type || (schema.properties ? "object" : null);
  if (type === "object") {
    const result = {};
    const required = new Set(schema.required || Object.keys(schema.properties || {}));
    for (const [name, property] of Object.entries(schema.properties || {})) {
      if (required.has(name)) result[name] = sampleFromSchema(property);
    }
    return result;
  }
  if (type === "array") return [sampleFromSchema(schema.items)];
  if (type === "integer" || type === "number") return schema.minimum ?? 1;
  if (type === "boolean") return true;
  if (schema.format === "email") return "qualitylab@example.test";
  if (schema.format === "uuid") return "00000000-0000-4000-8000-000000000001";
  if (schema.format === "date") return "2026-01-01";
  if (schema.format === "date-time") return "2026-01-01T00:00:00Z";
  return "qualitylab";
}

export function statusMatches(status, declared = []) {
  if (!declared.length) return status >= 200 && status < 400;
  const exact = String(status);
  const range = `${Math.floor(status / 100)}XX`;
  return declared.some((item) => {
    const normalized = String(item).toUpperCase();
    return normalized === exact || normalized === range || normalized === "DEFAULT";
  });
}

import { parseYaml } from "@redocly/openapi-core";

export function parseOpenApi(value) {
  try {
    const document = typeof value === "string" ? parseYaml(value) : value;
    return document && typeof document === "object" && (document.openapi || document.swagger) ? document : null;
  } catch {
    return null;
  }
}
