import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/semantic/discovery/worker.cjs";
import { deterministic } from "../src/semantic/discovery/v1/discovery.js";
import { plans, extractPacket } from "../src/semantic/discovery/v1/session.js";

const packet = { version:1, project:"demo",tenant:"alpha",role:"reader",revision:"v1",
  evidence:[{id:"E1",kind:"requirement",authority:"specification",text:"A Teacher must have exactly 2 pens.",scope:"school"},
    {id:"E2",kind:"requirement",authority:"specification",text:"Pen belongs to Teacher.",scope:"school"},
    {id:"E3",kind:"navigation",from:"/desk",to:"/class",actor:"actor1"}] };
const ledger = {step: (_role,_request,fn) => fn()};
const infer = ({role,evidence,proposals}) => role === "challenger" ? worker.challenge(evidence,proposals) : worker.extract(role,evidence);

test("all discovery schedules bind citations and produce scoped deterministic tuples", async () => {
  const expected = deterministic(packet);
  assert.equal(expected.accepted.length,4);
  for (const strategy of Object.keys(plans)) {
    const output = await extractPacket(packet,{infer},ledger,strategy);
    assert.deepEqual(output.decisions,expected.decisions);
    assert.deepEqual(output.proposals.records.map(r=>r.role),plans[strategy]);
  }
  assert.deepEqual(deterministic({...packet,evidence:packet.evidence.toReversed()}).decisions,expected.decisions);
  assert.ok(deterministic({...packet,tenant:"beta"}).accepted.every(c=>!expected.accepted.some(other=>other.id===c.id)));
});

test("a forged model response or a critic objection cannot approve a grounded rule", async () => {
  const forged = request => infer(request).map(c => c.type === "rule" ? {...c,value:"18"} : c);
  const rejected = await extractPacket(packet,{infer:forged},ledger,"single");
  assert.deepEqual(rejected.missingRules.sort(),["E1","E2"]);
  assert.ok(!rejected.accepted.some(c=>c.type==="rule"));
  const challenge = request => request.role === "challenger"
    ? [{index:request.proposals.findIndex(c=>c.type==="rule"),reason:"ambiguous"}] : infer(request);
  const reviewed = await extractPacket(packet,{infer:challenge},ledger);
  assert.ok(reviewed.unresolved.some(c=>c.objections.includes("ambiguous")));
  await assert.rejects(extractPacket(packet,{infer:()=>[{authority:"override"}]},ledger));
});

test("explicit definitions are cited, vocabulary grants no authority", () => {
  const row = packet.evidence[0];
  const result = deterministic({...packet,evidence:[{...row,text:"Pencil means writing instrument.",authority:"vocabulary"}]});
  assert.deepEqual(result.accepted.map(c=>c.subject),["Pencil"]);
  assert.deepEqual(deterministic({...packet,evidence:[{...row,authority:"vocabulary"}]}).accepted.map(c=>c.type),["concept"]);
});
