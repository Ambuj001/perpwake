import { createHash } from 'node:crypto';

import { canonical } from './canonical.js';
export { canonical } from './canonical.js';

export function sha256(value) {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}
