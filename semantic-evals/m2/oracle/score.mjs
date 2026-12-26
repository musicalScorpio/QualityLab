import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { evaluate } from './evaluate.mjs';
import { digest, verify } from './seal.mjs';

const local = file => new URL(file, import.meta.url);
const seal = JSON.parse(readFileSync(local('seal.json')));
const input = readFileSync(local('inputs.json'));
const packets = verify(input, seal.inputs);

// Public CI only. The audited local producer gets the input array on stdin.
// Keep the evaluator and its answers out of the producer's module graph.
const result = spawnSync(process.execPath, [fileURLToPath(local('../candidate.mjs'))], {
  input, env: { PATH: process.env.PATH }, timeout: 120_000, killSignal: 'SIGKILL',
  maxBuffer: 16 * 1024 * 1024
});
if (result.error || result.status !== 0) {
  throw new Error('M2 candidate failed before scoring', { cause: result.error });
}
const frozen = Buffer.from(result.stdout);
const outputHash = digest(frozen);
const predictions = verify(frozen, outputHash);
await import('./check.mjs');
const expected = verify(readFileSync(local('answers.json')), seal.answers);
const report = evaluate(packets, expected, predictions);
console.log(JSON.stringify({ corpus: 'public-synthetic', seal, outputHash, ...report }));
if (!report.passed) process.exitCode = 1;
