import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { testnetInstrumentFeed } from "./testnet-feed.js";
import { startScanner } from './arb-scan.js';
import { collect } from '../agent/inputs.js';
import { score } from '../agent/score.js';

const directory = process.env.PERPWAKE_WATCH_DIR || join(homedir(), '.config/perpwake/watch');
const sessions = new Map();
const gapMarkets = new Map([['gaps','BTC'], ['gaps-eth','ETH'], ['gaps-sol','SOL'], ['gaps-zec','ZEC']]);
const fundingSources = ['hbarQuotes', 'hyperHistory', 'lighterHistory', 'hyperContext', 'lighterFunding'];

export function carryReading(inputs) {
  const screen = score(inputs);
  const best = screen.candidates.find(row => row.notional <= 250);
  const estimates = new Map();
  for (const row of screen.candidates) {
    if (!estimates.has(row.sizeHBAR)) estimates.set(row.sizeHBAR, row);
  }
  return {
    decision: !best ? 'WAIT' : best.reasons.length ? 'SKIP' : 'OBSERVE',
    quoteTime: inputs.hbarQuotes?.data?.time || null,
    block: inputs.hbarQuotes?.data?.block || null,
    best: best || null,
    reason: best?.reasons.join(', ') || screen.status,
    entries: 0,
    estimates: [...estimates.values()],
  };
}

export function gapReading(scanner) {
  const ledger = scanner.summary();
  const best = scanner.rows.find(row => row.mode === 'paired');
  let reason = 'Waiting for comparable books';
  if (best) reason = best.net <= 0 ? 'Estimated costs exceed the quoted gap' : 'Depth, persistence and latency checks apply';
  return {
    decision: ledger.positions.length ? 'SHADOW POSITION' : best ? 'WATCH' : 'WAIT',
    quoteTime: best?.time || null, best: best || null,
    entries: ledger.entries, closes: ledger.closes, equity: ledger.equity,
    peak: ledger.best.paired, frames: ledger.frames.paired, venues: ledger.venues,
    reason: ledger.halt || reason,
  };
}

export function meterAction(action, owner, strategy, network = "mainnet") {
  if (network === "testnet" && !["gaps","gaps-eth"].includes(strategy)) throw Error("Unsupported testnet watch.");
  if (!/^0x[a-f0-9]{40}$/.test(owner) || (strategy !== 'carry' && !gapMarkets.has(strategy)) ||
      !['start', 'status', 'stop'].includes(action)) throw Error('Invalid watch selection');
  const key = owner + '/' + network + '/' + strategy;
  let job = sessions.get(key);
  if (action === 'start' && !job?.state.running) {
    const state = {id:randomUUID(), strategy, running:true, started:Date.now(), records:0, latest:null};
    const scanner = gapMarkets.has(strategy) ? startScanner(gapMarkets.get(strategy), {}, {mode:'paired', ...(network === 'testnet' ? {instrumentFeed:testnetInstrumentFeed} : {})}) : null;
    job = {state, scanner, timer:null};
    sessions.set(key, job);
    const run = async () => {
      try {
        const result = scanner ? gapReading(scanner) : carryReading(await collect(fundingSources));
        if (!state.running) return;
        const latest = {...result, at:Date.now()};
        await mkdir(join(directory, owner), {recursive:true, mode:0o700});
        await appendFile(join(directory, owner, state.id + '.ndjson'),
          JSON.stringify({strategy, network, ...latest}) + '\n', {mode:0o600});
        state.records++;
        state.latest = latest;
        state.error = null;
      } catch {
        state.error = 'Sample unavailable. Retrying.';
      }
      if (state.running) job.timer = setTimeout(run, scanner ? 3000 : 30000);
    };
    void run();
  } else if (action === 'stop' && job) {
    job.state.running = false;
    clearTimeout(job.timer);
    job.scanner?.close();
  }
  return job?.state || {strategy, running:false, records:0, latest:null};
}
