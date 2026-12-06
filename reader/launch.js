import { scannerBases, equityBases } from "../src/arb-markets.js";
// Guided launch shares the studio's owner, profile, harness and risk configuration.
const $ = (id) => document.getElementById(id);
const captions = [
  "Strategy",
  "Controls",
  "Deployment",
];
const modelNames = {codex: "Codex", claude: "Claude Code", compatible: "My model endpoint", bedrock: "Amazon Bedrock"};
const purposeNames = {
  orders: "Trade on dedicated mainnet accounts",
  observe: "Monitor signals",
  shadow: "Simulate trades on live books",
  reduce: "Trade · reduce an existing position",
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
  availableModels,
  instructions,
  setHarness,
  pair,
  ready,
  api,
  started,
}) {
  const dialog = $("launch"),
    panels = [...dialog.querySelectorAll("[data-stage]")];
  let wantedPurpose,
    stage = 0,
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
    const orders = stage === 2 && $("launchPurpose").value === "orders";
    const needed = $("arbMode").value === "paired" ? 2 : 1;
    $("launchNext").disabled = busy || (orders && (
      equityBases.includes($("launchPair").value) ||
      $("arbAccounts").querySelectorAll("input:checked").length < needed
    ));
    $("launchNext").textContent = stage !== 2 ? "Continue" : orders ? "Check accounts and sign" : "Start session";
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
      wanted = purpose.value || wantedPurpose || plan.purpose || "shadow";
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
          (s) => new Option(s === "ALL" ? "Automatic market selection" : s, s),
        ),
      );
      const current = plan.market?.split("-")[0];
      if (pairs.includes(current)) $("launchPair").value = current;
      const configured = venues.filter((v) => v.allowArbitrage);
      const count = $("arbMode").value === "paired" ? 2 : 1;
      $("arbAccounts").querySelector("div").replaceChildren(
        ...configured.map(v => {
          const label = document.createElement("label");
          const input = document.createElement("input");
          input.type = "checkbox";
          input.value = v.id;
          input.onchange = refresh;
          label.append(input, v.name);
          return label;
        }),
      );
      function renderRoute() {
        const orders = purpose.value === "orders";
        $("arbAccounts").hidden = !orders;
        const market = $("launchPair").value;
        $("routeState").textContent = !orders ? "Public quotes · shadow sessions use simulated fills." :
          equityBases.includes(market) ? "Choose a supported crypto market for execution." :
          configured.length < count ? "Link " + count + " dedicated, funded DEX accounts in Profile → Exchanges." :
          "Select your execution accounts. Relay checks collateral and fees before wallet authorization.";
        refresh();
      }
      $("launchPair").onchange = renderRoute;
      purpose.onchange = renderRoute;
      renderRoute();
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

      if (purpose.selectedOptions[0]?.disabled) purpose.value = "shadow";
      $("routeState").textContent =
        r.account +
        " · " +
        "mainnet" +
        " · " +
        pairs.length +
        " mapped contracts";
    } catch (e) {
      if (gen === version) $("routeState").textContent = e.message;
    }
  }
  function open(purpose) {
    if (dialog.open) return;
    if (!owner()){wallet();return;}
    if (!grant) {
      location.hash = "profile";
      document.querySelector('#profileTabs [data-view="watch"]').click();
      return;
    }
    const models = availableModels();
    $("launchModel").replaceChildren(...models.map(id => new Option(modelNames[id] || id, id)));
    $("launchModel").value = models.includes(harness()) ? harness() : models[0] || "";
    $("launchInstructions").value = getPlan(profiles[selected()]).instructions ?? instructions();
    wantedPurpose = purpose;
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
  $("openSetup").onclick = () => open("orders");
  $("watchSetup").onclick = () => open("orders");
  $("launchClose").onclick = () => dialog.close();
  $("launchAccountsLink").onclick = () => {
    dialog.close();
    document.querySelector('#profileTabs [data-view="venues"]').click();
  };
  function authenticate(){
    if(!grant || accountOwner!==owner() || !ready())throw Error("Pair your connector in Profile.");
  }
  $("launchStrategy").replaceChildren(
    ...profiles.map((p) => new Option(p.name + " · " + p.tagline, p.id)),
  );
  $("launchStrategy").onchange = (e) => {
    selectProfile(profiles.findIndex((p) => p.id === e.target.value));
    linked = "";
    $("arbMode").value = getPlan(profiles[selected()]).arbMode || "paired";
    refresh();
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
      if (!availableModels().includes($("launchModel").value))
        throw Error("Configure Codex, Claude Code or a model endpoint on the paired connector.");
      if (stage === 0) setHarness($("launchModel").value);
      if (!ready()) throw Error("Pair the selected model to continue.");
      if (stage === 1) {
        for (const field of $("launchFields").querySelectorAll("[name]"))
          if (!field.reportValidity()) return;
        if (
          readPlan().strategy === "Copy public fills" &&
          !/^0x[0-9a-f]{40}$/i.test(readPlan().source)
        )
          throw Error("Enter a valid EVM copy source.");
      }
      if (stage < 2) {
        stage++;
        if (stage === 1) controls();
        if (stage === 2) {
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
            instructions: $("launchInstructions").value.trim(),
          };
          const input = {
            profile: p.id,
            plan,
            instructions: plan.instructions,
            purpose,
            provider: harness(),
            venues: [...$("arbAccounts").querySelectorAll("input:checked")].map(
              (v) => v.value,
            ),
          };
          await authenticate();
          if (purpose === "orders") {
            report("Checking balances, fees and order access…");
            const t = await venueCall("arbticket", input);
            if (owner() !== genOwner) throw Error("Owner changed during preflight.");
            if (!Array.isArray(t.accounts)) throw Error("Update and restart the connector to enable mainnet preflight.");
            report("Check the signed scope in your wallet. " + t.accounts.map(account =>
              account.venue + " · " + account.feeBps.toFixed(2) + " bp · " + account.free + " " + account.settle + " available"
            ).join(" / "));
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
          if (purpose === "reduce") {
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
    linkedAccounts(current, access){
      accountOwner=current;grant=access.grant;venues=access.venues.filter(v=>!v.sandbox);
      $("profileVenues").replaceChildren(...venues.filter(v=>["hyperliquid","aster","edgex","lighter","grvt","paradex"].includes(v.id)).map(v=>{
        const li=document.createElement("li");
        li.textContent=v.name+" · "+(v.allowArbitrage?"Enabled locally":v.configured?"Configured":"Unlinked");
        if(v.allowArbitrage){
          const check=document.createElement("button");
          check.textContent="Check account";
          const out=document.createElement("output");out.setAttribute("role","status");
          check.onclick=async()=>{
            check.disabled=true;out.textContent="Checking…";
            try{
              const r=await venueCall("preflight",{venue:v.id});
              out.textContent=r.enabled?r.contract+" · "+r.feeBps+" bp · "+r.free+" "+r.settle+" available":"Account disabled.";
            }catch{out.textContent="Check credentials, fees, collateral and open positions.";}
            finally{check.disabled=false;}
          };
          li.append(" ",check,out);
        }
        return li;
      }));
      $("venueConnection").textContent="Mainnet accounts on this connector. Private checks run before orders.";
      routeOptions();
    },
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
      $("profileVenues").replaceChildren();
      $("venueConnection").textContent="Pair your local connector to check your mainnet accounts.";
      routeOptions();
      refresh();
    },
  };
}
