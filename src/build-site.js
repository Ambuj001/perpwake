// Hosting builds use the published audit snapshots. The raw-data exporter
// independently replays each capture before generating these files.
import { createHash } from "node:crypto";
import { cp, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "./report-digest.js";
import { writeFrontend } from "./write-frontend.js";

const release = fileURLToPath(new URL("../reader/release/", import.meta.url));
const output = fileURLToPath(new URL("../dist/", import.meta.url));
const { schema, sessions } = JSON.parse(
  await readFile(join(release, "sessions.json")),
);
if (
  schema !== "perpwake.reader/1" ||
  !Array.isArray(sessions) ||
  !sessions.length
) {
  throw new Error("Missing release index");
}
async function checked(id, file, expected) {
  const bytes = await readFile(join(release, id, file));
  if (createHash("sha256").update(bytes).digest("hex") !== expected)
    throw new Error("Invalid release file: " + file);
  return JSON.parse(bytes);
}
const recordings = [];
for (const entry of sessions) {
  if (!/^[0-9a-f]{64}$/.test(entry.id)) throw new Error("Invalid release ID");
  const audit = await checked(entry.id, "audit.json", entry.auditFileSha256);
  const { report, commitment } = await checked(
    entry.id,
    "report.json",
    entry.reportFileSha256,
  );
  if (
    sha256(report) !== entry.id ||
    commitment.sha256 !== entry.id ||
    audit.reportSha256 !== entry.id ||
    audit.inputSha256 !== report.replay.inputSha256 ||
    audit.liveJournalSha256 !== report.replay.journalSha256 ||
    audit.firstMs !== entry.firstMs ||
    audit.lastMs !== entry.lastMs ||
    audit.packets !== report.replay.rows ||
    audit.status !== "JOURNAL_REPRODUCED" ||
    audit.execution !== "PAPER"
  )
    throw new Error("Invalid archived session");
  recordings.push({ audit });
}
await mkdir(output, { recursive: true });
await cp(release, join(output, "data"), { recursive: true });
await writeFrontend(output, recordings);
console.log(
  "Built research frontend with",
  recordings.length,
  "audited sessions.",
);
