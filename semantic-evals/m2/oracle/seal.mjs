import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync, writeFileSync } from 'node:fs';

export function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function verify(bytes, expected) {
  if (digest(bytes) !== expected) throw new Error('Mismatch against registered digest');
  return JSON.parse(bytes);
}

// Evaluator-only files. Check the opened handle so replacing a directory
// entry cannot silently swap the inspected inode for a different file.
export function privateRead(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid() ||
        (info.mode & 0o077) || info.size > 16 * 1024 * 1024) {
      throw new Error('Require single-link evaluator-owned private file of at most 16 MiB');
    }
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function register(vault) {
  const inputs = privateRead(vault + '/inputs.json');
  const answers = privateRead(vault + '/answers.json');
  const seal = { protocol: 1, inputs: digest(inputs), answers: digest(answers) };
  const bytes = Buffer.from(JSON.stringify(seal) + '\n');
  writeFileSync(vault + '/seal.json', bytes, { flag: 'wx', mode: 0o400 });
  return digest(bytes);
}
