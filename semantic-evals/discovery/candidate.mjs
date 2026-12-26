// stdin: synthetic specifications only. No filesystem permission for the oracle.
import { isolatedSession } from "../../src/semantic/discovery/isolate.js";
import { propose } from "../../src/semantic/discovery/index.js";

let raw = "";
for await (const chunk of process.stdin) raw += chunk;
const evidence = JSON.parse(raw).flatMap((texts, group) => texts.map((text, i) => ({
  id: "E" + (group * 10 + i + 1), kind: "requirement", text, authority: "specification", scope: "group" + group,
})));
const session = await isolatedSession(process.env.QL_TEST_ALIAS);
try {
  const { decisions } = await propose({ evidence }, session, "local");
  process.stdout.write(JSON.stringify(decisions));
} finally {
  await session.close();
}
