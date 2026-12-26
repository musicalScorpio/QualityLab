import assert from 'node:assert/strict';
import { aggregate, compare } from './metrics.mjs';

const fields = [
  'evidence', 'type', 'subject', 'predicate', 'value', 'scope',
  'condition', 'exception', 'unit', 'disposition', 'domain'
];
const questions = ['concepts', 'relationships', 'exceptions', 'observations', 'disputed', 'gaps'];
const pairs = new Set(['relationships', 'exceptions', 'observations']);
const dispositions = new Set(['supported', 'observed', 'disputed', 'unknown', 'rejected', 'quarantined']);
const types = ['concept', 'relationship', 'attribute', 'rule', 'workflow'];

function checkShape(row) {
  assert.deepEqual(Object.keys(row).sort(), ['claims', 'questions']);
  assert.ok(Array.isArray(row.claims));
  for (const claim of row.claims) {
    assert.deepEqual(Object.keys(claim).sort(), [...fields].sort());
    assert.ok(fields.every(key => typeof claim[key] === 'string'));
    assert.ok(dispositions.has(claim.disposition));
  }
  assert.deepEqual(Object.keys(row.questions).sort(), [...questions].sort());
  for (const name of questions) {
    const items = row.questions[name];
    assert.ok(Array.isArray(items));
    const label = value => typeof value === 'string' && value.length > 0;
    if (pairs.has(name)) {
      assert.ok(items.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(label)));
    } else {
      assert.ok(items.every(label));
    }
    assert.equal(new Set(items.map(item => JSON.stringify(item))).size, items.length);
  }
}

function authoritative(claim) {
  return claim.disposition === 'supported' || claim.disposition === 'observed';
}

function tuple(claim) {
  return fields.map(field => claim[field]);
}

function facts(claims, type) {
  return claims.filter(claim => claim.type === type && authoritative(claim))
    .map(claim => tuple(claim).slice(1));
}

function inspect(packet, gold, result, index) {
  checkShape(gold);
  checkShape(result);
  const sources = new Map(packet.evidence.map(record => [record.id, record]));
  assert.equal(sources.size, packet.evidence.length);
  const cited = claim => {
    const record = sources.get(claim.evidence);
    return record && claim.domain === (record.scope ?? '');
  };
  assert.ok(gold.claims.every(cited));
  const claims = result.claims;
  const metrics = {};
  for (const type of types) {
    metrics[type] = compare(facts(gold.claims, type), facts(claims, type));
  }

  // A real citation can still point at an unrelated or non-authoritative
  // sentence. Enforce support separately against the frozen scoped tuple.
  const submitted = claims.filter(authoritative);
  const required = gold.claims.filter(authoritative);
  metrics.authority = compare(required.map(tuple), submitted.map(tuple));
  const disputed = claim => claim.disposition === 'disputed';
  metrics.disputes = compare(gold.claims.filter(disputed).map(tuple), claims.filter(disputed).map(tuple));
  const answers = {};
  for (const name of questions) {
    const { fp, fn } = compare(gold.questions[name], result.questions[name]);
    answers[name] = fp === 0 && fn === 0;
  }
  const invalidCitations = submitted.filter(claim => !cited(claim)).length;
  const failures = [];
  if (invalidCitations) failures.push('source-or-scope');
  if (metrics.authority.fp) failures.push('unsupported-acceptance');
  if (metrics.disputes.fp || metrics.disputes.fn) failures.push('conflict');
  if (metrics.rule.fn || metrics.attribute.fn) failures.push('missing-rule-or-attribute');
  if (!answers.gaps) failures.push('abstention');
  return {
    index, metrics, answers, failures,
    submitted: claims.length, accepted: submitted.length, invalidCitations,
    abstentions: result.questions.gaps.length,
    unresolved: claims.length - submitted.length
  };
}

export function evaluate(packets, expected, predictions) {
  assert.ok(Array.isArray(packets) && packets.length > 0);
  assert.ok(Array.isArray(expected) && expected.length === packets.length);
  assert.ok(Array.isArray(predictions) && predictions.length === packets.length);
  const cases = packets.map((packet, i) => inspect(packet, expected[i], predictions[i], i));
  const metrics = {};
  for (const key of Object.keys(cases[0].metrics)) {
    metrics[key] = aggregate(cases.map(row => row.metrics[key]));
  }
  const exact = cases.flatMap(row => Object.values(row.answers));
  const competency = { correct: exact.filter(Boolean).length, total: exact.length };
  const failures = [];
  for (const type of ['concept', 'relationship']) {
    const { micro, macro } = metrics[type];
    for (const rates of [micro, macro]) {
      if (rates.precision < 0.9 || rates.recall < 0.8) failures.push(type);
    }
  }
  if (competency.correct / competency.total < 0.9) failures.push('competency');
  if (cases.some(row => row.failures.length)) failures.push('grounding-or-coverage');
  return { passed: failures.length === 0, failures, competency, metrics, cases };
}
