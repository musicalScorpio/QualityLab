import { lstatSync, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate } from './evaluate.mjs';
import { privateRead, register, verify } from './seal.mjs';

// Run in an evaluator-only service account, never in a discovery process.
// The trial broker registers the two digests independently of this workspace.
// OS identity separation, broker custody and ACL policy are external controls.
const [action, path, registeredSeal, frozenOutput] = process.argv.slice(2);
const checkout = realpathSync(fileURLToPath(new URL('../../../', import.meta.url)));
const vault = resolve(path);
const info = lstatSync(vault);
if (vault !== realpathSync(vault) || vault === checkout || vault.startsWith(checkout + sep) ||
    !info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o700) {
  throw new Error('Require a canonical external evaluator-owned 0700 directory');
}

if (action === 'register' && process.argv.length === 4) {
  console.log(register(vault));
} else if (action === 'score' && process.argv.length === 6) {
  // Verify the broker's pre-committed output before opening the answer file.
  // This process never invokes a producer, harness or model.
  const predictions = verify(privateRead(vault + '/frozen.json'), frozenOutput);
  const seal = verify(privateRead(vault + '/seal.json'), registeredSeal);
  if (seal.protocol !== 1) throw new Error('Unsupported evaluation protocol');
  const inputs = verify(privateRead(vault + '/inputs.json'), seal.inputs);
  const expected = verify(privateRead(vault + '/answers.json'), seal.answers);
  const report = evaluate(inputs, expected, predictions);
  console.log(JSON.stringify({ registeredSeal, frozenOutput, ...report }));
  if (!report.passed) process.exitCode = 1;
} else {
  throw new Error('Use register VAULT or score VAULT REGISTERED_SEAL FROZEN_OUTPUT_SHA256');
}
