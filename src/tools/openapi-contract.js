import { BaseResolver, ResolveError, createConfig, lintFromString } from "@redocly/openapi-core";
import Ajv from "ajv";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

class InDocumentResolver extends BaseResolver {
  async loadExternalRef() {
    throw new ResolveError(new Error("Use a bundled OpenAPI document to resolve external references."));
  }
}

export async function lintOpenApi(document) {
  const config = await createConfig({ extends: ["recommended"] });
  const problems = await lintFromString({
    source: JSON.stringify(document),
    config,
    externalRefResolver: new InDocumentResolver(),
  });
  return problems.map(({ ruleId, severity, message, location }) => ({
    rule: ruleId,
    severity,
    message,
    pointer: location?.[0]?.pointer || null,
  }));
}

function referenceTarget(document, value) {
  const seen = new Set();
  while (typeof value?.$ref === "string") {
    const ref = value.$ref;
    if (!ref.startsWith("#/") || seen.has(ref)) throw new Error("Response reference could not be resolved from the document");
    seen.add(ref);
    value = decodeURIComponent(ref.slice(2)).split("/").reduce((node, key) => {
      const property = key.replaceAll("~1", "/").replaceAll("~0", "~");
      return node && Object.hasOwn(node, property) ? node[property] : undefined;
    }, document);
    if (!value) throw new Error("Response reference could not be resolved from the document");
  }
  return value;
}

// OpenAPI 3.0 and Swagger use boolean exclusive bounds. Ajv uses numeric bounds.
function convertLegacyBounds(value) {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(convertLegacyBounds);
  const mapped = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, convertLegacyBounds(item)]));
  for (const [exclusive, inclusive] of [["exclusiveMinimum", "minimum"], ["exclusiveMaximum", "maximum"]]) {
    if (typeof mapped[exclusive] !== "boolean") continue;
    if (mapped[exclusive] && typeof mapped[inclusive] === "number") {
      mapped[exclusive] = mapped[inclusive];
      delete mapped[inclusive];
    } else delete mapped[exclusive];
  }
  return mapped;
}

export function createApiResponseValidator(document) {
  const legacy = document.swagger || /^3\.0\./.test(document.openapi);
  const ajv = addFormats(new (legacy ? Ajv : Ajv2020)({ strict: false, ownProperties: true }));
  const validators = new Map();

  return (operation, response) => {
    const published = document.paths?.[operation.path]?.[operation.method.toLowerCase()];
    if (!published?.responses) return { skipped: "No published response definition for this operation" };
    if (operation.method === "HEAD" || [204, 304].includes(response.status)) return {};
    const range = `${Math.trunc(response.status / 100)}XX`;
    const declared = referenceTarget(document, published.responses[response.status] ?? published.responses[range] ?? published.responses[range.toLowerCase()] ?? published.responses.default);
    if (!declared) return { skipped: "No published definition for the observed status" };
    const content = document.swagger
      ? Object.fromEntries((published.produces || document.produces || []).map((type) => [type, { schema: declared.schema }]))
      : declared.content || {};
    const contentTypes = Object.keys(content);
    if (!contentTypes.length) return { skipped: "The response has no documented media type or body schema" };
    const actual = (response.headers?.["content-type"] || "").split(";")[0].trim().toLowerCase();
    const matched = actual && [actual, `${actual.split("/")[0]}/*`, "*/*"]
      .map((type) => contentTypes.find((entry) => entry.toLowerCase() === type)).find(Boolean);
    if (!matched) return { mismatch: `Content-Type ${actual || "(missing)"} is outside the documented types (${contentTypes.join(", ")})` };
    const schema = content[matched]?.schema;
    if (schema === undefined || !/(?:\/json|\+json)$/.test(actual)) return {};
    let value;
    try { value = JSON.parse(response.text); } catch { return { mismatch: "Response body is not valid JSON" }; }
    let validate = validators.get(schema);
    if (!validate) {
      const definition = { ...("components" in document ? { components: document.components } : {}),
        ...("definitions" in document ? { definitions: document.definitions } : {}), allOf: [schema] };
      validate = ajv.compile(legacy ? convertLegacyBounds(definition) : definition);
      validators.set(schema, validate);
    }
    if (validate(value)) return {};
    const issues = validate.errors.slice(0, 5).map((issue) => `${issue.instancePath || "/"} ${issue.message}`);
    return { mismatch: issues.join(", ") };
  };
}
