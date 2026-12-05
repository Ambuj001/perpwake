import { scannerBases, equityBases } from "../src/arb-markets.js";
// Guided launch shares the studio's owner, profile, harness and risk configuration.
const $ = (id) => document.getElementById(id);
const captions = [
  "Connections",
  "Strategy",
  "Harness",
  "Controls",
  "Deployment",
];
const purposeNames = {
  orders: "Trade on dedicated mainnet accounts",
  observe: "Monitor signals",
  shadow: "Simulate trades on live books",
  reduce: "Trade · reduce an existing position",
  test: "Trade · open and close on testnet",
};
export function initLaunch({
  profiles,
  selected,
  selectProfile,
  owner,
  wallet,
  sign,
  getPlan,
  savePlan,
  harness,
  setHarness,
  pair,
  ready,
  api,
  started,
}) {
  const dialog = $("launch"),
    panels = [...dialog.querySelectorAll("[data-stage]")];
  let stage = 0,
    grant = "",
    venues = [],
    accountOwner = "",
    version = 0,
    linked = "",
    busy = false,
    routeInfo;
  const report = (msg) => {
    $("launchStatus").textContent = msg;
  };
  const venue = () => $("launchVenue").value || "arcus";
  const venueCall = (action, body = {}) =>
    api("/venues/" + action, { owner: owner(), grant, ...body });
  function refresh() {
    panels.forEach((p, i) => (p.hidden = i !== stage));
    $("launchTitle").textContent = captions[stage];
    $("launchStep").textContent = stage + 1 + " / " + panels.length;
    $("launchBack").disabled = busy || !stage;
    $("launchNext").disabled = busy;
    $("launchNext").textContent = stage === 4 ? "Start agent" : "Continue";
    $("launchOwner").textContent = owner()
      ? owner().slice(0, 6) + "…" + owner().slice(-4)
      : "Connect EVM wallet";
    $("launchProvider").value = harness();
    $("launchPairStatus").textContent = ready()
      ? "Harness paired"
      : "Connector code required";
    $("arbModeRow").hidden = $("arbFields").hidden =
      profiles[selected()].id !== "relay";
    if(profiles[selected()].id==="vector"){$("arbMode").value="lead";$("arbFields").hidden=false;}
    $("launchStrategy").value = profiles[selected()].id;
    $("stageProgress").replaceChildren(
      ...captions.map((c, i) => {
        const n = document.createElement("span");
        n.textContent = c;
        if (i === stage) n.setAttribute("aria-current", "step");
        return n;
      }),
    );
  }
  function routeOptions() {
    const plan = getPlan(profiles[selected()]);
    const relay = ["relay","vector"].includes(profiles[selected()].id);
    const prior = linked || plan.venue || (relay ? "scanner" : "arcus");
    $("launchVenue").replaceChildren(
      ...(relay
        ? [new Option("Perp DEX network", "scanner")]
        : [new Option("Arcus", "arcus")]),
      ...(relay ? [] : venues.filter(v=>v.id!=="edgex")).map(
        (v) =>
          new Option(
            v.name +
              (v.sandbox ? " · testnet" : "") +
              (v.configured ? " · API configured" : " · public"),
            v.id,
          ),
      ),
    );
    $("launchVenue").value = [...$("launchVenue").options].some(
      (o) => o.value === prior,
    )
      ? prior
      : relay
        ? "scanner"
        : "arcus";
  }
  function controls() {
    const plan = getPlan(profiles[selected()]);
    const relay = ["relay","vector"].includes(profiles[selected()].id);
    if (relay) {
      for (const [id, key, def] of [
        ["arbPersistence", "persistence", 400],
        ["arbLatency", "latency", 200],
        ["arbFunding", "funding", 1],
      ])
        $(id).value = plan[key] ?? def;
    }
    const fields = [...document.querySelectorAll("#config [name]")];
    $("launchFields").replaceChildren(
      ...fields
        .filter(
          (f) =>
            !["name", "strategy"].includes(f.name) &&
            (!relay ||
              ![
                "fee",
                "rest",
                "lev",
                "order",
                "market",
                ...($("arbMode").value === "paired"
                  ? ["direction", "condition"]
                  : []),
              ].includes(f.name)) &&
            (f.name !== "source" || plan.strategy === "Copy public fills"),
        )
        .map((f) => {
          const label = f.parentElement.cloneNode(true),
            field = label.querySelector("[name]");
          label.hidden = false;
          field.disabled = false;
          field.value = plan[f.name] ?? f.value;
          if (relay && f.name === "allocation")
            label.firstChild.textContent = "Allocation · USD";
          if (relay && f.name === "fresh") field.min = "100";
          return label;
        }),
    );
  }
  function readPlan() {
    const p = profiles[selected()],
      plan = { ...getPlan(p), strategy: p.mode, studioId: p.id };
    for (const f of $("launchFields").querySelectorAll("[name]"))
      plan[f.name] = f.value;
    return plan;
  }
  async function markets() {
    const gen = ++version,
      id = venue(),
      plan = readPlan();
    routeInfo = null;
    const purpose = $("launchPurpose"),
      wanted = purpose.value || plan.purpose || "shadow";
    purpose.replaceChildren(
      ...Object.entries(purposeNames)
        .filter(([v]) =>
          id === "scanner"
            ? ["observe", "shadow", "orders"].includes(v)
            : v !== "orders" &&
              (id !== "arcus" || ["observe", "shadow"].includes(v)),
        )
        .map(([v, n]) => new Option(n, v)),
    );
    purpose.value = [...purpose.options].some((o) => o.value === wanted)
      ? wanted
      : "shadow";
    $("launchPair").replaceChildren();
    $("launchContractRow").hidden = id === "arcus";
    $("routeState").textContent =
      id === "arcus"
        ? "Public Arcus books · " + plan.market
        : "Checking venue contracts…";
    $("arbAccounts").hidden = true;
    if (id === "scanner") {
      const pairs = [
        "ALL",
        ...scannerBases.filter(
          (b) => $("arbMode").value === "lead" || !equityBases.includes(b),
        ),
      ];
      $("launchPair").replaceChildren(
        ...pairs.map(
          (s) => new Option(s === "ALL" ? "Scan all mapped markets" : s, s),
        ),
      );
      const current = plan.market?.split("-")[0];
      if (pairs.includes(current)) $("launchPair").value = current;
      const configured = venues.filter((v) => v.allowArbitrage);
      const count = $("arbMode").value === "paired" ? 2 : 1;
      const orderOption = purpose.querySelector('[value="orders"]');
      const checkMarket = () => {
        orderOption.disabled =
          configured.length < count ||
          equityBases.includes($("launchPair").value);
        if (orderOption.disabled && purpose.value === "orders")
          purpose.value = "shadow";
        $("arbAccounts").hidden = purpose.value !== "orders";
      };
      $("launchPair").onchange = checkMarket;
      checkMarket();
      if (orderOption.disabled && purpose.value === "orders")
        purpose.value = "shadow";
      $("arbAccounts")
        .querySelector("div")
        .replaceChildren(
          ...configured.map((v) => {
            const label = document.createElement("label"),
              input = document.createElement("input");
            input.type = "checkbox";
            input.value = v.id;
            label.append(input, v.name);
            return label;
          }),
        );
      purpose.onchange = () => {
        $("arbAccounts").hidden =
          venue() !== "scanner" || purpose.value !== "orders";
      };
      purpose.onchange();
      $("routeState").textContent =
        configured.length < count
          ? "Mainnet orders require " +
            count +
            " linked, enabled DEX account" +
            (count > 1 ? "s" : "")
          : "Public feeds and dedicated accounts available";
      return;
    }
    $("launchPair").onchange=null;
    purpose.onchange = null;
    if (id === "arcus") return;
    try {
      const r = await venueCall("markets", { venue: id });
      if (gen !== version) return;
      routeInfo = r;
      const pairs = r.pairs.filter((s) =>
        ["BTC", "ETH", "SOL", "DOGE", "XRP", "NEAR"].includes(s.split("/")[0]),
      );
      $("launchPair").replaceChildren(...pairs.map((s) => new Option(s, s)));
      const preferred = r.pairs.includes(plan.pair)
        ? plan.pair
        : pairs.find((s) => s.startsWith(plan.market.split("-")[0] + "/"));
      if (preferred) $("launchPair").value = preferred;
      const reduce = purpose.querySelector('[value="reduce"]');
      reduce.disabled = !r.allowReduce;
      purpose.querySelector('[value="test"]').disabled = !r.allowEntry;
      if (purpose.selectedOptions[0]?.disabled) purpose.value = "shadow";
      $("routeState").textContent =
        r.account +
        " · " +
        (r.sandbox ? "testnet" : "mainnet") +
        " · " +
        pairs.length +
        " mapped contracts";
    } catch (e) {
      if (gen === version) $("routeState").textContent = e.message;
    }
  }
  function open() {
    if (dialog.open) return;
    $("launchPurpose").replaceChildren();
    stage = 0;
    linked =
      getPlan(profiles[selected()]).venue ||
      (["relay","vector"].includes(profiles[selected()].id) ? "scanner" : "arcus");
    $("arbMode").value = getPlan(profiles[selected()]).arbMode || "paired";
    routeOptions();
    report("");
    refresh();
    dialog.showModal();
  }
  $("openSetup").onclick = open;
  $("launchClose").onclick = () => dialog.close();
  $("launchOwner").onclick = () => {
    dialog.close();
    const vault = $("vault");
    function returnToSetup() {
      if (vault.dataset.walletPairing) return;
      vault.removeEventListener("close", returnToSetup);
      if (!dialog.open) {
        dialog.showModal();
        refresh();
      }
    }
    vault.addEventListener("close", returnToSetup);
    wallet();
  };
  async function authenticate() {
    if (!owner()) throw Error("Connect your EVM wallet first.");
    if (!grant || accountOwner !== owner()) {
      const code =
        $("launchCode").value.trim() || $("launchHarnessCode").value.trim();
      if (code) {
        await pair(code);
        $("launchCode").value = $("launchHarnessCode").value = "";
      }
      const current = owner(),
        { message } = await api("/venues/challenge", { owner: current });
      const signature = await sign(message);
      if (owner() !== current)
        throw Error("Owner changed. Reconnect the exchange account.");
      const r = await api("/venues/unlock", { owner: current, signature });
      if (owner() !== current)
        throw Error("Owner changed. Reconnect the exchange account.");
      accountOwner = current;
      grant = r.grant;
      venues = r.venues;
      routeOptions();
    }
  }
  $("linkVenues").onclick = async () => {
    busy = true;
    refresh();
    report("Connecting to your local exchange accounts…");
    try {
      await authenticate();
      $("venueConnection").textContent =
        venues.filter((v) => v.configured).length +
        " configured accounts · " +
        venues.length +
        " venue adapters";
      report("Choose a venue at deployment.");
    } catch (e) {
      report(e.message);
    } finally {
      busy = false;
      refresh();
    }
  };
  $("launchStrategy").replaceChildren(
    ...profiles.map((p) => new Option(p.name + " · " + p.tagline, p.id)),
  );
  $("launchStrategy").onchange = (e) => {
    selectProfile(profiles.findIndex((p) => p.id === e.target.value));
    linked = "";
    $("arbMode").value = getPlan(profiles[selected()]).arbMode || "paired";
    refresh();
  };
  $("launchProvider").onchange = (e) => {
    setHarness(e.target.value);
    refresh();
  };
  $("launchPairButton").onclick = async () => {
    busy = true;
    refresh();
    try {
      await pair($("launchHarnessCode").value.trim());
      $("launchHarnessCode").value = "";
      report(
        ready()
          ? "Harness paired."
          : "Selected harness unavailable on this device.",
      );
    } catch (e) {
      report(e.message);
    } finally {
      busy = false;
      refresh();
    }
  };
  $("launchVenue").onchange = () => {
    linked = venue();
    void markets();
  };
  $("launchBack").onclick = () => {
    if (stage > 0) stage--;
    report("");
    refresh();
  };
  $("launchNext").onclick = async () => {
    const genOwner = owner();
    busy = true;
    refresh();
    report("");
    try {
      if (!genOwner) throw Error("Connect your EVM wallet first.");
      if (stage === 2 && !ready())
        throw Error("Pair the selected harness to continue.");
      if (stage === 3) {
        for (const field of $("launchFields").querySelectorAll("[name]"))
          if (!field.reportValidity()) return;
        if (
          readPlan().strategy === "Copy public fills" &&
          !/^0x[0-9a-f]{40}$/i.test(readPlan().source)
        )
          throw Error("Enter a valid EVM copy source.");
      }
      if (stage < 4) {
        stage++;
        if (stage === 3) controls();
        if (stage === 4) {
          routeOptions();
          await markets();
        }
      } else {
        const p = profiles[selected()],
          id = venue(),
          purpose = $("launchPurpose").value;
        if (id === "scanner") {
          if (
            !["arbPersistence", "arbLatency", "arbFunding"].every((field) =>
              $(field).reportValidity(),
            )
          )
            return;
          const plan = {
            ...readPlan(),
            venue: id,
            market: $("launchPair").value + "-USD",
            arbMode: $("arbMode").value,
            purpose,
            provider: harness(),
            latency: +$("arbLatency").value,
            persistence: +$("arbPersistence").value,
            funding: +$("arbFunding").value,
          };
          const input = {
            profile: p.id,
            plan,
            purpose,
            provider: harness(),
            venues: [...$("arbAccounts").querySelectorAll("input:checked")].map(
              (v) => v.value,
            ),
          };
          await authenticate();
          if (purpose === "orders") {
            const t = await venueCall("arbticket", input);
            input.ticket = t.ticket;
            input.signature = await sign(t.message);
          }
          if (owner() !== genOwner) throw Error("Owner changed during setup.");
          const result = await venueCall("arbstart", input);
          if (owner() === genOwner) {
            savePlan(p, plan);
            started(result.session);
            dialog.close();
          }
          return;
        }
        if (id !== "arcus" && (!grant || !routeInfo || !$("launchPair").value))
          throw Error("Connect this venue and choose a listed contract.");
        const plan = {
          ...readPlan(),
          venue: id,
          purpose,
          provider: harness(),
          pair: id === "arcus" ? null : $("launchPair").value,
        };
        if (id !== "arcus") plan.market = plan.pair.split("/")[0] + "-USD";
        const input = {
          profile: p.id,
          provider: harness(),
          plan,
          purpose,
          venue: id,
          pair: plan.pair,
          notes: $("agentNotes").value,
        };
        let result;
        if (id === "arcus")
          result = await api("/session/start", {
            ...input,
            owner: genOwner,
            tracked: $("address").value,
          });
        else {
          if (["reduce", "test"].includes(purpose)) {
            const t = await venueCall("ticket", input);
            input.ticket = t.ticket;
            input.signature = await sign(t.message);
          }
          if (owner() !== genOwner) throw Error("Owner changed during setup.");
          result = await venueCall("start", input);
        }
        if (owner() !== genOwner) return;
        savePlan(p, plan);
        started(result.session);
        dialog.close();
      }
    } catch (e) {
      report(e.message);
    } finally {
      busy = false;
      refresh();
    }
  };
  dialog.addEventListener("cancel", (e) => {
    if (busy) e.preventDefault();
  });
  return {
    open,
    refresh,
    venueCall,
    hasGrant: () => Boolean(grant && accountOwner === owner()),
    reset() {
      grant = "";
      venues = [];
      accountOwner = "";
      routeInfo = null;
      version++;
      stage = 0;
      $("venueConnection").textContent = "Arcus public feed available";
      routeOptions();
      refresh();
    },
  };
}
