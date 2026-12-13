export function hasAnswer(value) {
  if (typeof value === "boolean" || typeof value === "number") return true;
  if (Array.isArray(value)) return value.length > 0;
  if (value && typeof value === "object") return Object.keys(value).length > 0;
  return typeof value === "string" ? value.trim().length > 0 : false;
}

export function suppliedAnswers(answers = {}) {
  return Object.fromEntries(Object.entries(answers).filter(([, value]) => hasAnswer(value)));
}
