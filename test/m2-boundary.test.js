import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,realpath,readFile,writeFile,rm,readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { checkpoints, limits, boundedInference } from "../src/semantic/discovery/v1/ledger.js";
import { publicPacket } from "../src/semantic/discovery/v1/packet.js";

const env = { project:"x",tenant:"a",role:"reader",revision:"v1" };
const input = { ...env, evidence:[{ id:"E1",kind:"requirement",text:"A Card belongs to Library.",scope:"stock",authority:"specification" }] };
async function location(t) {
  const root=await realpath(await mkdtemp(path.join(os.tmpdir(),"ql-stage-")));
  t.after(() => rm(root,{recursive:true,force:true}));
  return root;
}
test("broker stages only facts, drops all history and private provenance", () => {
  const packet = publicPacket({...input,annotations:"PRIVATE_MARKER",path:"/Users/example",provenance:{E1:"private"}});
  assert.deepEqual(Object.keys(packet).sort(),["evidence","project","revision","role","tenant","version"]);
  assert.equal(JSON.stringify(packet).includes("private"),false);
  assert.throws(() => publicPacket({...input,evidence:[{...input.evidence[0],classification:"extra"}]}));
});

test("checkpoint receipts are bound to input, runtime and schema and cannot be reused across roles", async t => {
  const parent=await location(t);
  const session=await checkpoints(parent,env);
  let count=0;
  const infer=async () => ({number:++count});
  await session.step("concept",input,infer);
  const resumed=await checkpoints(parent,env,session.directory);
  assert.equal((await resumed.step("concept",input,infer)).number,1);
  assert.equal(count,1);
  await assert.rejects(checkpoints(parent,{...env,revision:"v2"},session.directory));
  const other=await checkpoints(parent,env,session.directory);
  await assert.rejects(other.step("rule",input,infer));
  await resumed.freeze();
  await assert.rejects(checkpoints(parent,env,session.directory));
  assert.equal(count,1);
});

test("inference interruption burns reservation and invalidates incomplete work", async t=>{
  const parent=await location(t);
  const session=await checkpoints(parent,env);
  await assert.rejects(session.step("concept",input,async()=>{throw new Error("simulated interruption");}));
  const resumed=await checkpoints(parent,env,session.directory);
  let calls=0;
  await assert.rejects(resumed.step("concept",input,async()=>++calls));
  assert.equal(calls,0);
  assert.equal((await readdir(session.directory)).includes("closed.json"),false);
});

test("removing provider controls, expired jobs, oversize responses and timeouts stop execution",async ()=>{
  for (const option of [{calls:1},{micros:1},{retries:1},{tokens:1},{ms:NaN},{callback:1}]) assert.throws(()=>limits(option));
  let invoked=0;
  const call=(ms,overrides,fn)=>boundedInference(fn,input,Date.now()+ms,limits(overrides),value=>value);
  await assert.rejects(call(-10,{},()=>++invoked));
  await assert.rejects(call(500,{bytes:1},()=>++invoked));
  assert.equal(invoked,0);
  await assert.rejects(call(500,{responseBytes:10},()=>"A".repeat(200)));
  await assert.rejects(call(100,{ms:10},()=>new Promise(()=>{})),/timed out/);
});

test("an edited checkpoint payload cannot become a validated proposal",async t=>{
  const parent=await location(t);
  const original=await checkpoints(parent,env);
  await original.step("rule",input,async()=>["sealed"]);
  const file=path.join(original.directory,"pass-1.json");
  assert.ok((await readFile(file,"utf8")).includes("sealed"));
  await writeFile(file,'["changed"]');
  const replay=await checkpoints(parent,env,original.directory);
  await assert.rejects(replay.step("rule",input,()=>{}));
});
