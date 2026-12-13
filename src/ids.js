import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function encode(value, length) {
  let current = BigInt(value);
  let output = "";
  for (let index = 0; index < length; index += 1) {
    output = ALPHABET[Number(current & 31n)] + output;
    current >>= 5n;
  }
  return output;
}

/** Create a lexicographically sortable ULID without external dependencies. */
export function createUlid(now = Date.now()) {
  const time = encode(BigInt(now), 10);
  const bytes = randomBytes(10);
  let entropy = 0n;
  for (const byte of bytes) entropy = (entropy << 8n) | BigInt(byte);
  return `${time}${encode(entropy, 16)}`;
}

export function createId(prefix) {
  return `${prefix}-${createUlid()}`;
}
