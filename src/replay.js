import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { decide } from './decision.js';

export function replay({ dataKind, policy, frames }) {
  if (!['synthetic', 'recorded'].includes(dataKind)) throw new TypeError('Unknown dataKind');
  if (!Array.isArray(frames) || frames.length === 0) throw new TypeError('At least one frame is required');
  let previousTime = -Infinity;
  return frames.map(frame => {
    if (frame.atMs < previousTime) throw new RangeError('Frames must be in time order');
    previousTime = frame.atMs;
    const decision = decide(frame, policy);
    const receipt = { dataKind, policy, frame, decision };
    const receiptHash = createHash('sha256').update(JSON.stringify(receipt)).digest('hex');
    return { ...receipt, receiptHash };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node src/replay.js <frames.json>');
    const input = JSON.parse(await readFile(process.argv[2], 'utf8'));
    for (const receipt of replay(input)) console.log(JSON.stringify(receipt));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
