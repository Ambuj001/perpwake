import { createHash } from 'node:crypto';
import { cp, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { verifySavedAudit } from './live-audit.js';

import { renderPage } from './render-reader.js';

const assets = fileURLToPath(new URL('../reader/', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Build a new, immutable, fully audited release. The destination must not already contain a site.
export async function exportReader(output, dirs) {
  if (!dirs.length) throw new Error('At least one completed session is required');
  const target = resolve(output), parent = dirname(target);
  await mkdir(parent, { recursive: true });
  const temp = await mkdtemp(join(parent, '.' + basename(target) + '-'));
  try {
    const data = join(temp, 'data');
    await mkdir(data);
    const sessions = [];
    const inputs = new Set();
    const recordings = [];
    for (const dir of dirs) {
      const reportBytes = await readFile(join(dir, 'report.json'));
      const envelope = JSON.parse(reportBytes);
      const audit = await verifySavedAudit(dir, envelope);
      if (inputs.has(audit.inputSha256)) throw new Error('Duplicate raw capture');
      inputs.add(audit.inputSha256);
      recordings.push({audit});
      const id = audit.reportSha256;
      const destination = join(data, id);
      await mkdir(destination);
      const auditBytes = JSON.stringify(audit, null, 2) + '\n';
      await writeFile(join(destination, 'report.json'), reportBytes);
      await writeFile(join(destination, 'audit.json'), auditBytes);
      sessions.push({ id, firstMs: audit.firstMs, lastMs: audit.lastMs,
        reportFileSha256: hash(reportBytes), auditFileSha256: hash(auditBytes) });
    }
    sessions.sort((a,b) => b.firstMs - a.firstMs || a.id.localeCompare(b.id));
    await writeFile(join(data, 'sessions.json'), JSON.stringify({ schema: 'perpwake.reader/1', sessions }, null, 2) + '\n');
    recordings.sort((a,b)=>b.audit.firstMs-a.audit.firstMs || a.audit.reportSha256.localeCompare(b.audit.reportSha256));
    for (const page of ['index.html','sessions.html','operators.html']) {
      const template = await readFile(join(assets,page),'utf8');
      await writeFile(join(temp,page),renderPage(template,page,recordings));
    }
    await cp(join(assets,'assets'),join(temp,'assets'),{recursive:true});
    await copyFile(join(assets,'reader.css'),join(temp,'reader.css'));
    await build({ entryPoints: ['reader.js','operators.js'].map(name=>join(assets,name)), outdir: temp, bundle: true,
      platform: 'browser', target: 'es2022', format: 'esm', minify: true, legalComments: 'eof',
      define: { 'process.env.SEPOLIA_RPC_URL': 'undefined', 'process.env.NODE_ENV': '"production"' } });
    // All files exist before a new release becomes visible.
    await rename(temp, target);
    return { output: target, sessions: sessions.length, latest: sessions[0].id };
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const [output, ...dirs] = process.argv.slice(2);
    if (!output || !dirs.length) throw new Error('Usage: npm run reader:export -- <new-output-directory> <session-directory> [...]');
    console.log(JSON.stringify(await exportReader(output, dirs), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
