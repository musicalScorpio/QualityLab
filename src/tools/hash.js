import { createHash } from "node:crypto";

function hashInput(value) {
  if (typeof value === "string" || Buffer.isBuffer(value) || value instanceof Uint8Array) return value;
  return JSON.stringify(value);
}

export function sha256(value) {
  return createHash("sha256").update(hashInput(value)).digest("hex");
}
