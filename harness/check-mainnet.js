import {testnetVenues} from "./testnet-feed.js";
// Read-only inspection of the owner's locally configured dedicated trading accounts.
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import {venueNames} from "./venues.js";
import {mainnetVenues} from "./mainnet-orders.js";
import {accountPreflight} from "./account-preflight.js";
const network = process.argv.includes("--testnet") ? "testnet" : "mainnet";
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
      ? "Local venue accounts have not been configured. See harness/README.md#relay-testnet."
      : "Cannot read private venue settings. Check the file permissions and owner.",
  );
  process.exit(1);
}
if (!/^0x[0-9a-f]{40}$/i.test(owner)) throw Error("Missing EVM owner.");
let enabledCount = 0;
for (const id of network === "testnet" ? testnetVenues : mainnetVenues) {
  try {
    const result=await accountPreflight(id,owner,"BTC",network);
    if(!result.enabled){console.log(venueNames[id],"· disabled");continue;}
    enabledCount++;
    console.log(
      venueNames[id],
      "· private checks passed ·",
      result.contract,
      "·",
      result.feeBps,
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
    "Enable a dedicated " + network + " account to complete the private check.",
  );
  process.exitCode = 1;
}
