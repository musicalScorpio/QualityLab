const SECRET_PATTERNS = [
  /(authorization\s*[:=]\s*bearer\s+)[^\s"']+/gi,
  /((?:password|passwd|passcode|secret|api[_-]?key|access[_ -]?token|token)\s*[:=]\s*)[^\s,;]+/gi,
  /(cookie\s*[:=]\s*)[^\r\n]+/gi,
  /([\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\t)[^\t\r\n]+/g,
];

const CREDENTIAL_PATTERNS = [
  /authorization\s*[:=]\s*bearer\s+[^\s"']+/i,
  /(?:password|passwd|passcode|secret|api[_-]?key|access[_ -]?token|token)\s*[:=]\s*[^\s,;]+/i,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\t[^\t\r\n]+/,
];

export function containsCredentialMaterial(value) {
  const text = String(value ?? "");
  return CREDENTIAL_PATTERNS.some((pattern) => pattern.test(text));
}

export function assertSafeInterviewAnswer(value) {
  if (containsCredentialMaterial(value)) {
    throw new Error("Potential credential detected. Store credentials in approved environment variables and enter only the variable names.");
  }
  return value;
}

export function assertEnvironmentVariableName(value) {
  const name = String(value ?? "").trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error("Enter only an environment-variable name such as QUALITYLAB_TEST_USER_EMAIL, never the credential value.");
  }
  return name;
}

export function redact(value) {
  let text = String(value ?? "");
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, "$1[REDACTED]");
  return text;
}

export function sanitizeObject(value, key = "") {
  if (/env$/i.test(key) && typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) return value;
  if (/password|passwd|passcode|secret|token|api[_-]?key|authorization|cookie/i.test(key)) {
    if (value && typeof value === "object" && !Array.isArray(value) && typeof value.env === "string") return { env: value.env };
    return "[REDACTED]";
  }
  if (Array.isArray(value)) return value.map((item) => sanitizeObject(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, sanitizeObject(item, name)]));
  }
  return typeof value === "string" ? redact(value) : value;
}
