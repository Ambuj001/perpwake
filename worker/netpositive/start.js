// One process serves HTTP and records independently of browser sessions.
import {dirname, join} from 'node:path';
import {recordCarry} from '../hbar-carry.js';

const directory = dirname(process.env.SHADOW_DB || '/data/shadow.sqlite');
await import('../service.js');
void recordCarry(join(directory, 'hbar-carry.ndjson')).catch(error => {
  console.error('HBAR recorder stopped:', error.message);
  process.exit(1);
});
