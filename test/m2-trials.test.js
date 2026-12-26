import test from "node:test";
import assert from "node:assert/strict";
import { rehearse, eligibility } from "../semantic-evals/m2/trials.mjs";

test("matched three-round trial rehearsal keeps source, scope and output frozen with zero billable calls", async () => {
  const clean = { version:1, project:"synthetic",tenant:"fixture",role:"visitor",revision:"r1",
    evidence:[{id:"E1",kind:"requirement",text:"A Visitor must register.",authority:"specification",scope:"event"}] };
  const run = await rehearse(clean);
  assert.equal(run.receipts.length,12);
  assert.equal(run.distinctOutputs,1);
  for (const repeat of [1,2,3]) {
    const rows = run.receipts.filter(row => row.repeat === repeat);
    assert.deepEqual(rows.map(r=>r.calls),[0,1,2,3]);
    assert.deepEqual(rows.map(r=>r.simulatedPasses),[3,1,2,3]);
    assert.ok(rows.every(r=>r.providerCalls===0 && r.tokens===0 && r.costMicros===0 && r.accepted===2));
  }
  assert.equal(new Set(run.receipts.map(r=>r.packet)).size,1);
  assert.equal(run.live.planned,18);
  assert.equal(eligibility().status,"blocked");
  await assert.rejects(rehearse({...clean,evidence:[]}));
});
