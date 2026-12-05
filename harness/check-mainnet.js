// Read-only inspection of the owner's locally configured dedicated trading accounts.
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { clientFor, venueNames } from "./venues.js";
import {
  mainnetBalance,
  mainnetChecks,
  mainnetVenues,
} from "./mainnet-orders.js";
import { flatTestAccount } from "./venue-orders.js";
const path =
  process.env.PERPWAKE_VENUES_FILE ||
  join(homedir(), ".config/perpwake/venues.json");
let owner;
try {
  const file = await stat(path);
  if (file.mode & 0o077) throw Error("Use file mode 600.");
  owner = JSON.parse(await readFile(path, "utf8")).owner;
} catch (e) {
  console.error(
    e.code === "ENOENT"
      ? "Local venue accounts have not been configured. See harness/README.md#mainnet-setup."
      : "Cannot read private venue settings. Check the file permissions and owner.",
  );
  process.exit(1);
}
if (!/^0x[0-9a-f]{40}$/i.test(owner)) throw Error("Missing EVM owner.");
let enabledCount = 0;
for (const id of mainnetVenues) {
  try {
    const { client, allowArbitrage, feeBudget } = await clientFor(id, owner);
    if (!allowArbitrage) {
      console.log(venueNames[id], "· disabled");
      continue;
    }
    enabledCount++;
    await client.loadMarkets();
    const m = Object.values(client.markets).find(
      (m) =>
        m.base === "BTC" &&
        m.swap &&
        m.linear &&
        m.active !== false &&
        !m.expiry,
    );
    if (!m) throw Error();
    const rate = await mainnetChecks(client, m, feeBudget);
    if (!Number.isFinite(rate)) throw Error();
    await flatTestAccount(client, id === "lighter" ? m.symbol : undefined);
    const balance = await mainnetBalance(client, m);
    if (!(balance.free > 0 && balance.equity > 0)) throw Error();
    console.log(
      venueNames[id],
      "· private checks passed ·",
      m.symbol,
      "·",
      rate * 10000,
      "bp per fill",
    );
  } catch {
    console.error(
      venueNames[id],
      "· private check incomplete. Inspect account credentials, collateral, fees and open positions.",
    );
    process.exitCode = 1;
  }
}
if (!enabledCount) {
  console.error(
    "Enable a dedicated mainnet account to complete the private check.",
  );
  process.exitCode = 1;
}
