import {wethReference} from './reference.js';
import {appendFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {score} from './score.js';
import {collect} from './inputs.js';
import {reviewScreen} from './decision.js';
import {decideRefill} from '../src/treasury-agent.js';

const mode = process.argv[2];
if (process.argv.length !== 3 || !['--inputs-only', '--dry-run', '--watch'].includes(mode)) {
  throw new Error('Select one of --inputs-only, --dry-run or --watch');
}
const account = process.env.HEDERA_AGENT_ACCOUNT_ID || process.env.HEDERA_ACCOUNT_ID || '0.0.11717182';
const journal = process.env.PERPWAKE_CYCLE_JOURNAL || 'captures/part-a/cycles.ndjson';
const watch = mode === '--watch';
if (watch) await mkdir(dirname(journal), {recursive: true});

let accessDenied = false;
do {
  try {
    const [inputs, decision] = await Promise.all([
      collect(),
      mode === '--inputs-only' ? null : decideRefill(account).catch(() => ({status:'HOLD', reason:'TESTNET_PREFLIGHT_UNAVAILABLE'})),
    ]);
    if (mode === '--inputs-only') {
      console.log(JSON.stringify(inputs));
      break;
    }
    const screen = score(inputs);
    const reference = wethReference(inputs);
    const review = await reviewScreen(screen, accessDenied ? {configured:false} : {});
    if (accessDenied) review.reason = 'MODEL_ACCESS_DENIED';
    accessDenied ||= review.reason === 'MODEL_ACCESS_DENIED';
    const record = {at: new Date().toISOString(), mode:'TESTNET_PREFLIGHT', account,
      decision: {status:decision.status, reason:decision.reason, trace:decision.trace}, screen, reference, review};
    if (watch) {
      await appendFile(journal, JSON.stringify(record) + '\n', {mode:0o600});
      console.log(record.at, record.decision.status, record.review.action, record.screen.status);
    } else {
      console.log(JSON.stringify({...record, inputs}, null, 2));
    }
    if (decision.status === 'READY_FOR_OWNER_REVIEW') break;
  } catch (error) {
    if (!watch) throw error;
    console.error('Cycle failed.', error.code || error.name);
  }
  if (watch) await sleep(60000);
} while (watch);
