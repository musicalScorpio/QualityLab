import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { valueAtPath } from "../util.js";
import { fail, ok } from "./helpers.js";

export async function evalsSuite(ctx) {
  const directory = path.resolve(ctx.manifest.root, ctx.config.evals?.directory || "tests/agent_evals");
  let files = [];
  try { files = (await readdir(directory)).filter((name) => name.endsWith(".json")); } catch { return [fail("eval inventory", `No eval cases found at ${path.relative(ctx.manifest.root, directory)}`)]; }
  if (!files.length) return [fail("eval inventory", "No eval JSON cases were found")];
  const checks = [];
  for (const name of files) {
    try {
      const testCase = JSON.parse(await readFile(path.join(directory, name), "utf8"));
      if (!testCase.request || !testCase.expected) throw new Error("case must contain request and expected");
      const response = await ctx.http.request(testCase.request.method || "POST", testCase.request.path, { body: testCase.request.body, headers: testCase.request.headers });
      const expected = testCase.expected;
      if (expected.status != null && response.status !== expected.status) throw new Error(`HTTP ${response.status}, expected ${expected.status}`);
      if (expected.bodyContains && !response.text.includes(expected.bodyContains)) throw new Error(`response does not contain ${JSON.stringify(expected.bodyContains)}`);
      for (const [jsonPath, wanted] of Object.entries(expected.jsonPathEquals || {})) {
        const actual = valueAtPath(response.json, jsonPath);
        if (JSON.stringify(actual) !== JSON.stringify(wanted)) throw new Error(`${jsonPath}=${JSON.stringify(actual)}, expected ${JSON.stringify(wanted)}`);
      }
      checks.push(ok(`eval ${testCase.id || name}`, `HTTP ${response.status}`));
    } catch (error) { checks.push(fail(`eval ${name}`, error.message)); }
  }
  return checks;
}
