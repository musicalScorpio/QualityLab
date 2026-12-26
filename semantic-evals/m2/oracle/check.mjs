import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluate } from './evaluate.mjs';
import { verify } from './seal.mjs';

// Test the evaluator in isolation with deliberate errors in copies of the
// frozen answers. This module never starts or imports discovery.
const read = key => readFileSync(new URL(key + '.json', import.meta.url));
const seal = JSON.parse(read('seal'));
const packets = verify(read('inputs'), seal.inputs);
const expected = verify(read('answers'), seal.answers);
assert.throws(() => verify(Buffer.concat([read('inputs'), Buffer.from(' ')]), seal.inputs));
assert.equal(evaluate(packets, expected, structuredClone(expected)).passed, true);

function challenge(edit) {
  const predictions = structuredClone(expected);
  edit(predictions);
  const report = evaluate(packets, expected, predictions);
  assert.equal(report.passed, false);
  return report;
}

for (const type of ['concept', 'relationship']) {
  const report = challenge(rows => {
    for (const row of rows) row.claims = row.claims.filter(claim => claim.type !== type);
  });
  assert.equal(report.metrics[type].micro.recall, 0);
  assert.equal(report.metrics[type].macro.recall, 0);
}
for (const field of ['evidence', 'domain', 'unit', 'scope', 'condition', 'exception']) {
  challenge(rows => {
    rows.flatMap(row => row.claims).find(claim => claim.type === 'rule')[field] = 'corrupted';
  });
}
challenge(rows => {
  for (const { questions } of rows) questions.concepts = [];
});
challenge(rows => {
  for (const { questions } of rows) questions.gaps = [];
});
challenge(rows => {
  for (const row of rows) {
    for (const claim of row.claims) {
      if (claim.disposition === 'disputed') claim.disposition = 'supported';
    }
  }
});
assert.throws(() => evaluate(packets, expected, []));
