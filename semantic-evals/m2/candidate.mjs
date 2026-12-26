import { answers, deterministic } from "../../src/semantic/discovery/v1/discovery.js";

let input = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) {
  input += chunk;
  if (Buffer.byteLength(input) > 1024 * 1024) throw new Error("Oversized trial");
}
const packets = JSON.parse(input);
if (!Array.isArray(packets) || packets.length > 128) throw new Error("Invalid batch");
// Sparse evaluation includes an explicit empty-input control. No inference
// is permitted without eligible material, even in the trusted producer.
process.stdout.write(JSON.stringify(packets.map(packet => {
  if (Array.isArray(packet?.evidence) && packet.evidence.length === 0) {
    return answers({ decisions: [], accepted: [], missingRules: [] });
  }
  return answers(deterministic(packet));
})));
