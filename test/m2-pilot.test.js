import test from "node:test";
import assert from "node:assert/strict";
import { assessPilot, prerequisites } from "../semantic-evals/m2/pilot.mjs";

test("pilot preflight requires independent quality gates, exact budgets and frozen scope before file access", async () => {
  const pass = {passed:true};
  const synthetic = { publicScore:pass, independent:pass, isolation:pass,
    trials:{ passed:true, provider:"codex", calls:18, retries:0, overageMicros:0 },
    scope:{root:"/fixture",runId:"fixture",policy:"/policy",tenant:"a",role:"b",revision:"v1",
      mode:"frozen-read-only",requests:0,resets:0} };
  assert.deepEqual(prerequisites(synthetic),[]);
  for (const key of Object.keys(synthetic)) {
    const blocked = await assessPilot({...synthetic,[key]:undefined});
    assert.equal(blocked.status,"blocked");
    assert.deepEqual([blocked.requests,blocked.resets,blocked.modelCalls],[0,0,0]);
    assert.equal(blocked.reasons.length,1);
  }
  for (const invalid of [{overageMicros:1},{retries:1},{calls:19},{calls:17},{provider:"other"}]) {
    assert.ok(prerequisites({...synthetic,trials:{...synthetic.trials,...invalid}}).length);
  }
  assert.ok(prerequisites({...synthetic,scope:{...synthetic.scope,requests:1}}).length);
});
