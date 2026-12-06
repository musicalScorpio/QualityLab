export function truncate(value, max = 500) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text === undefined) return "";
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

export function valueAtPath(object, dotted) {
  if (!dotted) return object;
  return dotted
    .split(".")
    .reduce((value, key) => (value == null ? undefined : value[key]), object);
}

export function fillPath(template, value = "1") {
  return template
    .replace(/\{([^}]+)\}/g, encodeURIComponent(value))
    .replace(/:[A-Za-z0-9_]+/g, encodeURIComponent(value));
}

export function joinUrl(base, pathValue) {
  if (!base) return null;
  try {
    return new URL(pathValue, base.endsWith("/") ? base : `${base}/`).toString();
  } catch {
    return null;
  }
}

export function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || ""));
}
