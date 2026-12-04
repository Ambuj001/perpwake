import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { observations, sessionFromFile } from './agent-session.js';
import { markets } from './market-data.js';
import { sessionPolicy } from './session-policy.js';

function capture(path, seconds) {
  const script = fileURLToPath(new URL('./record.js', import.meta.url));
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, path, String(seconds)], { stdio: ['ignore', 'inherit', 'inherit'] });
    child.once('error', fail);
    child.once('exit', code => code === 0 ? done() : fail(new Error('Capture interrupted. Partial files are retained.')));
  });
}

try {
  const [output, duration, cycles] = process.argv.slice(2);
  const seconds = Number(duration), count = Number(cycles);
  if (!output || process.argv.length !== 5 || !Number.isInteger(seconds) || seconds < 5 || seconds > 90 ||
      !Number.isInteger(count) || count < 1 || count > 100) throw new Error('Usage: watch.js <output-directory> <seconds: 5..90> <cycles: 1..100>');
  await mkdir(output, { recursive: true });
  for (let i = 0; i < count; i++) {
    const dir = await mkdtemp(join(resolve(output), 'perpwake-'));
    const evidence = await observations(Object.keys(markets), { accountId: process.env.HEDERA_ACCOUNT_ID, ensName: process.env.ENS_NAME });
    const gate = sessionPolicy(evidence, Date.now());
    await writeFile(join(dir, 'preflight.json'), JSON.stringify({ evidence, gate }, null, 2), { flag: 'wx' });
    const path = join(dir, 'capture.ndjson');
    await capture(path, seconds);
    const report = await sessionFromFile(path, { evidence, gate });
    await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
    console.log(dir, report.report.treasury.action, report.report.anchor.publicationDecision);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
