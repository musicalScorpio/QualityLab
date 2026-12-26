// Independently authored projection evaluation against a wholly fictional observatory.
// These checks never open an application, evaluation registry, or prior run.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { projectDiscovery } from '../../src/semantic/project.js';

const RUN = { project_id: 'synthetic-observatory', run_id: '01ARZ3NDEKTSV4RRFFQ69G5FAV' };
const CANARY = 'M11_EXCLUDED_PAYLOAD_2D68B053';
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fixture = (marker = CANARY) => {
  const model = {
    requirements: {
      userStories: [
        { id: 'OBS-US-1', title: 'Reserve a telescope', file: 'docs/qualitylab-requirements/observatory.md', findings: marker },
        { id: 'OBS-US-2', title: marker, file: 'hidden/synthetic-holdout.md' },
        { id: 'OBS-US-3', title: `password=${marker}`, file: 'docs/qualitylab-requirements/observatory.md' },
        { id: 'OBS-US-4', title: marker, file: 'docs/qualitylab-requirements/../holdout.md' },
      ],
      acceptanceCriteria: [
        { id: 'OBS-AC-1', description: 'Show availability to visitor', file: 'docs/qualitylab-requirements/observatory.md', clarifications: marker },
        { id: 'OBS-AC-1', description: 'Show separate night schedule', file: 'docs/qualitylab-requirements/night.md' },
      ],
      clarifications: marker,
    },
    evaluation: { marker },
    web: { screens: [{ path: '/', label: marker }], runtimeGraph: { pages: [{ path: `/${marker}`, identity: 'visitor' }] } },
    findings: [marker],
    entities: [{ name: marker }],
  };
  const manifest = {
    api: { operations: [
      { path: '/sessions/{slot}', method: 'post', operationId: marker, summary: marker, responseBody: marker,
        requestSchema: { properties: {
          slot: { type: 'string', default: marker, example: marker },
          nested: { type: 'object', properties: { [marker]: { type: 'string' } } },
          unknownType: { description: marker },
          [`${marker}/invalid-name`]: { type: 'string' },
        } },
        responseSchema: { properties: { slot: { type: 'integer', examples: [marker] } } },
      },
      { path: '/catalog/../archive', method: 'GET', summary: marker },
      { path: '//example.invalid', method: 'GET', summary: marker },
      { path: '/unavailable', method: 'CONNECT', summary: marker },
    ], errors: [marker] },
    web: {
      runtimeGraph: {
        pages: [
          { path: '/lobby', identity: 'visitor', title: marker, screenshot: marker, controls: [marker] },
          { path: '/calendar', identity: 'visitor', labels: [marker] },
          { path: '/lobby', identity: 'staff', body: marker },
          { path: '/staff-only', identity: 'staff', body: marker },
          { path: '/public', identity: null, name: marker },
          { path: '/private/../outside', identity: 'staff' },
          { path: '/bad-identity', identity: 'staff/visitor' },
        ],
        edges: [
          { from: '/lobby', to: '/calendar', identity: 'visitor', action: marker },
          { from: '/lobby', to: '/staff-only', identity: 'staff', action: marker },
          { from: '/lobby', to: '/staff-only', identity: 'visitor', action: marker },
          { from: '/public', to: '/calendar', identity: null, action: marker },
          { from: '/lobby', to: '/declared-only', identity: 'visitor', action: marker },
          { from: '/lobby', to: '/calendar', identity: 'staff/visitor', action: marker },
        ],
        network: [{ responseBody: marker }],
      },
      screens: [{ path: '/lobby', title: marker }, { path: '/declared-only', title: marker }],
    },
    history: { findings: [marker] },
    registry: { known: [marker] },
  };
  return { model, manifest };
};

function project({ model, manifest }) {
  return projectDiscovery({ run: RUN, model, manifest, modelHash: hash(model), manifestHash: hash(manifest) });
}

function recordById(graph, id) {
  return graph.records.find(record => record.id === id);
}

function screenInventory(graph) {
  return graph.records.filter(record => record.kind === 'Screen').map(({ status, attributes: { role, path } }) => `${status}:${role}:${path}`).sort();
}

function pointerTarget(data, pointer) {
  return pointer.slice(1).split('/').map(part => part.replaceAll('~1', '/').replaceAll('~0', '~')).reduce((value, key) => value[key], data);
}

function stableProjection(graph, { includePointer = true } = {}) {
  const stripHash = ({ source, ...record }) => ({ ...record, source: includePointer ? { artifact: source.artifact, pointer: source.pointer } : { artifact: source.artifact } });
  return { ...graph, records: graph.records.map(stripHash), links: graph.links.map(stripHash) };
}

test('independent canary: unknown fields, unapproved requirements and raw application content never become projected facts', () => {
  const evidence = fixture();
  const graph = project(evidence);
  // Check the entire output payload, including provenance and metrics, not just labels.
  assert.equal(JSON.stringify(graph).includes(CANARY), false);
  assert.equal(graph.records.length, 16);
  assert.equal(graph.links.length, 9);
  assert.deepEqual(graph.omissions, { unapprovedRequirement: 2, invalidRecord: 8, unresolvedNavigation: 4 });
  assert.deepEqual(graph.records.filter(r => r.kind === 'UserStory').map(r => r.label), ['Reserve a telescope']);
  assert.deepEqual(graph.records.filter(r => r.kind === 'AcceptanceCriterion').map(r => r.label).sort(), ['Show availability to visitor', 'Show separate night schedule']);
  // Every registered source points into the real synthetic artifact, with its correct hash.
  for (const { source } of [...graph.records, ...graph.links]) {
    const original = source.artifact === 'application-model.json' ? evidence.model : evidence.manifest;
    assert.equal(source.sha256, hash(original));
    assert.notEqual(pointerTarget(original, source.pointer), undefined);
  }
});

test('independent role boundary: same URL is not same identity and only observed same-role transitions survive', () => {
  const graph = project(fixture());
  assert.deepEqual(screenInventory(graph), [
    'discovered:unspecified:/declared-only', 'discovered:unspecified:/lobby',
    'observed:anonymous:/public', 'observed:staff:/lobby', 'observed:staff:/staff-only',
    'observed:visitor:/calendar', 'observed:visitor:/lobby',
  ].sort());
  const lobby = graph.records.filter(r => r.kind === 'Screen' && r.attributes.path === '/lobby');
  assert.equal(new Set(lobby.map(r => r.id)).size, 3);
  assert.deepEqual(graph.records.filter(r => r.kind === 'IdentityAlias').map(r => r.label).sort(), ['staff', 'visitor']);
  const edges = graph.links.filter(link => link.kind === 'navigatesTo').map(link => {
    const from = recordById(graph, link.from), to = recordById(graph, link.to);
    assert.equal(from.attributes.role, to.attributes.role);
    assert.equal(from.status, 'observed');
    assert.equal(to.status, 'observed');
    return `${from.attributes.role}:${from.attributes.path}->${to.attributes.path}`;
  });
  assert.deepEqual(edges.sort(), ['staff:/lobby->/staff-only', 'visitor:/lobby->/calendar']);
  const actorLinks = graph.links.filter(link => link.kind === 'observedFor');
  assert.equal(actorLinks.length, 4);
  for (const link of actorLinks) {
    const screen = recordById(graph, link.from), actor = recordById(graph, link.to);
    assert.equal(screen.attributes.role, actor.label);
    assert.notEqual(screen.attributes.role, 'anonymous');
    assert.notEqual(screen.attributes.role, 'unspecified');
  }
});

test('independent API boundary: typed top-level property facts preserve request/response distinction', () => {
  const graph = project(fixture());
  assert.deepEqual(graph.records.filter(r => r.kind === 'ApiOperation').map(r => r.attributes), [{ method: 'POST', path: '/sessions/{slot}' }]);
  const properties = graph.records.filter(r => r.kind === 'ApiProperty');
  assert.deepEqual(properties.map(p => `${p.label}:${p.attributes.direction}:${p.attributes.dataType}`).sort(), [
    'nested:request:object', 'slot:request:string', 'slot:response:integer',
  ]);
  assert.equal(new Set(properties.map(p => p.id)).size, 3);
  const links = graph.links.filter(l => l.kind === 'describesOperation');
  assert.equal(links.length, 3);
  for (const link of links) {
    assert.equal(recordById(graph, link.from).kind, 'ApiProperty');
    assert.equal(recordById(graph, link.to).kind, 'ApiOperation');
    assert.equal(link.source.pointer, recordById(graph, link.from).source.pointer);
  }
});

test('independent metamorphic: changing only excluded information changes provenance, not semantic projection', () => {
  const original = project(fixture());
  const changed = project(fixture('DIFFERENT_EXCLUDED_CANARY_6A8AA'));
  assert.equal(JSON.stringify(changed).includes('DIFFERENT_EXCLUDED_CANARY_6A8AA'), false);
  assert.notEqual(original.records[0].source.sha256, changed.records[0].source.sha256);
  assert.deepEqual(stableProjection(original), stableProjection(changed));
});

test('independent metamorphic: input order changes pointers and hashes, but not fact identities or assertions', () => {
  const evidence = fixture();
  const original = project(evidence);
  evidence.model.requirements.userStories.reverse();
  evidence.model.requirements.acceptanceCriteria.reverse();
  evidence.manifest.api.operations.reverse();
  evidence.manifest.web.runtimeGraph.pages.reverse();
  evidence.manifest.web.runtimeGraph.edges.reverse();
  evidence.manifest.web.screens.reverse();
  const permuted = project(evidence);
  assert.deepEqual(stableProjection(original, { includePointer: false }), stableProjection(permuted, { includePointer: false }));
  assert.notDeepEqual(original.records.map(r => r.source), permuted.records.map(r => r.source));
});

test('independent rejection: non-string HTTP methods must not be coerced into valid operations', () => {
  const evidence = { model: {}, manifest: { api: { operations: [
    { path: '/typed-method', method: ['GET'] },
  ] } } };
  const graph = project(evidence);
  assert.equal(graph.records.filter(r => r.kind === 'ApiOperation').length, 0);
});

test('independent rejection: array-valued schema maps must not invent named API properties', () => {
  const evidence = { model: {}, manifest: { api: { operations: [
    { path: '/array-schema-map', method: 'GET', responseSchema: { properties: [{ type: 'string' }] } },
  ] } } };
  const graph = project(evidence);
  assert.equal(graph.records.filter(r => r.kind === 'ApiOperation').length, 1);
  assert.equal(graph.records.filter(r => r.kind === 'ApiProperty').length, 0);
});
