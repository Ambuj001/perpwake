import { initWatchMeter } from "./assets/watch-meter.js";
import { initLaunch } from "./launch.js";
import { profiles, studioCards, drawPortrait } from "./studio-profiles.js";

const $ = (id) => document.getElementById(id);
const elem = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const bridge = "http://127.0.0.1:18789";
let identity=null;
async function call(path, token, payload, signal) {
  if(!["/venues/challenge","/venues/unlock"].includes(path)){
    const account=await fetch("/api/login",{cache:"no-store",signal}).then(r=>r.json());
    if(!identity || identity.owner!==account.address)throw Error("Sign in and pair this profile again.");
  }
  let response;
  try {
    response = await fetch(bridge + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(identity?{"X-PerpWake-Owner":identity.owner,"X-PerpWake-Session":identity.grant}:{}),
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw Error("Request ended. Retry when ready.");
    throw Error(
      "Connector unreachable. Start it on this device and allow local network access.",
    );
  }
  const result = await response.json();
  if (!response.ok)
    throw Error(result.error || "Connector rejected the request.");
  return result;
}

async function sampleBooks(market, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(null);
    const stream = new EventSource(
      "/api/books?market=" + encodeURIComponent(market),
    );
    let last = null;
    const stop = () => {
      clearTimeout(timer);
      stream.close();
      signal.removeEventListener("abort", stop);
      resolve(last);
    };
    const timer = setTimeout(stop, 3200);
    signal.addEventListener("abort", stop, { once: true });
    stream.onmessage = (e) => {
      try {
        const pkt = JSON.parse(e.data);
        if (pkt.market !== market) return;
        last = {
          sampledAt: pkt.time,
          books: pkt.books,
          feedStatus: pkt.status,
        };
        if (["Arcus", "Binance", "Bybit"].every((v) => pkt.books[v]?.valid))
          stop();
      } catch {
        /* Wait for another packet. */
      }
    };
  });
}

export function initStudio({
  getOwner,
  getTracked,
  getPlan,
  getContext,
  configure, openWallet, sign, savePlan,
}) {
  const initialProfile = new URLSearchParams(location.search).get("agent");
  let selected = Math.max(
      0,
      profiles.findIndex((p) => p.id === initialProfile),
    ),
    token = "",
    installed = [],
    pane = "profile",
    active,
    pairing;
  let contextCatalog=[],catalogTime;
  async function loadCatalog(){
    try {
      const response=await fetch("/api/markets");
      if(!response.ok) return;
      const {markets,checked}=await response.json();
      catalogTime=checked;
      contextCatalog=markets;
      const selected=$("contextMarket").value || new URLSearchParams(location.search).get("listing");
      $("contextMarket").replaceChildren(new Option("Agent’s configured market",""),...markets.map(m=>
        new Option(m.marketDisplayName+" · "+m.product,m.product+"/"+m.marketDisplayName)));
      if(selected && [...$("contextMarket").options].some(o=>o.value===selected)) $("contextMarket").value=selected;
    } catch { /* The configured agent remains available while the catalog is offline. */ }
  }
  loadCatalog();

  let localSession = null,
    changing = false;
  let modelCheck;
  let testnetRelay = false;
  let pairText = "",
    notice = "";
  const key = () =>
    [
      "perpwake.studio.v1",
      getOwner() || "guest",
      getTracked().toLowerCase(),
      profiles[selected].id,
    ].join(".");
  const read = () => {
    if(!getOwner())return {};
    try {
      return JSON.parse(localStorage.getItem(key())) || {};
    } catch {
      return {};
    }
  };
  function write(change) {
    if(!getOwner())return;
    try {
      localStorage.setItem(key(), JSON.stringify({ ...read(), ...change }));
    } catch {
      notice = "Device storage is unavailable.";
    }
  }
  const provider = () => read().provider || "codex";
  const connected = () => Boolean(token && installed.includes(provider()));
  async function pairCode(code) {
    if (!code) throw Error("Enter the code from npm run agent:local.");
    const scope=key();
    const owner=getOwner()?.toLowerCase();
    if(!owner){openWallet();throw Error("Sign in with email or wallet first.");}
    const site=await fetch("/api/login",{cache:"no-store"}).then(r=>r.json());
    if(site.address!==owner)throw Error("Sign in again before pairing.");
    const {message}=await call("/venues/challenge",code,{owner},AbortSignal.timeout(12000));
    const signature=await sign(message);
    if(scope!==key())throw Error("Profile changed during pairing.");
    const access=await call("/venues/unlock",code,{owner,signature},AbortSignal.timeout(12000));
    if(scope!==key())throw Error("Profile changed during pairing.");
    identity={owner,grant:access.grant};
    const result=await call("/connect",code,{},AbortSignal.timeout(12000));
    if(result.owner!==owner || scope!==key())throw Error("Update your connector and pair the signed-in profile.");
    launch.linkedAccounts(owner,access);
    token=code;installed=result.providers;testnetRelay=result.testnetRelay===true;pairText=testnetRelay?"Connector paired.":"Update and restart the connector for testnet execution.";render();
  }
  const refreshMeter = initWatchMeter({
    connection: () => testnetRelay && identity?.owner === getOwner()?.toLowerCase() ? token : "",
    request: (action, code, strategy) => call("/meter/" + action, code, {strategy}, AbortSignal.timeout(12000)),
  });
  const launch=initLaunch({
    profiles,selected:()=>selected,selectProfile:i=>$("roster").children[i].click(),owner:getOwner,
    wallet:openWallet,sign,getPlan,savePlan,harness:provider,availableModels:()=>installed,supportsTestnet:()=>testnetRelay,instructions:()=>read().notes || "",setHarness(value){write({provider:value});render();},
    ready:connected,pair:pairCode,api(path,payload){
      if(!token) throw Error("Enter the pairing code printed by the local connector.");
      return call(path,token,payload,AbortSignal.timeout(45000));
    },started(s){location.hash="studio";localSession=s;write({events:event("Started "+(s.purpose || "shadow")+" session · "+s.market)});render();choosePane("profile");}
  });
  function choosePane(next) {
    pane = next;
    for (const tab of document.querySelectorAll("[data-pane]")) {
      const match = tab.dataset.pane === pane;
      tab.setAttribute("aria-pressed", String(match));
      $("pane-" + tab.dataset.pane).hidden = !match;
    }
  }
  function cancel() {
    modelCheck?.abort();
    modelCheck = null;
    $("harnessCheck").textContent = "";
    active?.abort();
    active = null;
    pairing?.abort();
    pairing = null;
    notice = "";
  }
  function render() {
    refreshMeter();
    const p = profiles[selected],
      memory = read(),
      plan = getPlan(p);
    $("roster").querySelectorAll("button.profile-card").forEach((b, i) =>
      b.setAttribute("aria-pressed", String(i === selected)),
    );
    $("profileAgent").value=p.id;
    $("chatTitle").textContent = p.name;
    $("profileMode").textContent = p.tagline;
    $("profileBrief").textContent = p.brief;
    $("profileStats").replaceChildren(
      ...[
        ["Market", plan.market],
        ["Allocation cap", "$" + plan.allocation],
        ["Order cap", "$" + plan.size],
        ["Drawdown limit", plan.drawdown + "%"],
        ["Daily loss limit", "$" + plan.loss],
      ].map(([k, v]) => {
        const row = elem("div");
        row.append(elem("dt", k), elem("dd", v));
        return row;
      }),
    );
    $("agentNotes").value = memory.notes || "";
    $("memoryCount").textContent =
      (memory.messages?.length || 0) + " messages in local history.";
    $("forgetChat").disabled = !memory.messages?.length || Boolean(active);
    $("provider").value = provider();
    $("checkHarness").disabled = !connected() || Boolean(modelCheck);
    $("providerHelp").textContent=({codex:"Sign in with codex login on the computer running your connector.",claude:"Open Claude Code on the connector computer and sign in.",bedrock:"Configure AWS credentials on the connector and set the Bedrock model ID. Pairing checks configuration. A model response verifies access.",compatible:"Set PERPWAKE_MODEL_BASE_URL and PERPWAKE_MODEL on the connector computer. Set the API key there if required."})[provider()];
    $("hcsCheck").disabled=!token;
    $("pairState").textContent =
      pairText ||
      (connected()
        ? "Paired with the local connector."
        : "Start the connector to pair this device.");
    $("pairHarness").disabled = Boolean(pairing);
    $("disconnectHarness").hidden = !token;
    $("chatConnection").textContent = connected()
      ? ($("provider").selectedOptions[0]?.textContent || provider()) + " · paired"
      : "Connect harness";
    $("chatStatus").textContent = active
      ? "Reading context and waiting for the harness…"
      : notice ||
        "Send shares this conversation, public wallet activity, quotes and risk settings with your harness.";
    $("chatSend").textContent = active ? "Cancel" : "Send ↗";
    $("chatThread").replaceChildren();
    if (!memory.messages?.length) {
      const intro = elem("div", null, "chat-empty"),
        btn = elem("button", "Use this question ↗", "studio-secondary");
      btn.onclick = () => {
        $("chatInput").value = p.question;
        $("chatInput").focus();
      };
      intro.append(elem("small", p.tagline), elem("h3", p.question), btn);
      $("chatThread").append(intro);
    }
    for (const m of memory.messages || []) {
      const node = elem("div", null, "chat-message " + m.role);
      node.append(
        elem("small", m.role === "user" ? "You" : p.name),
        elem("p", m.content),
      );
      $("chatThread").append(node);
    }
    const proposal = memory.proposal;
    if (proposal?.until > Date.now()) {
      const btn = elem(
        "button",
        "Review " + proposal.posture + " mandate",
        "studio-secondary",
      );
      btn.onclick = () => configure(p, proposal);
      $("chatThread").append(btn);
    }
    $("chatThread").scrollTop = $("chatThread").scrollHeight;
    const events = [...(memory.events || [])];
    if (plan.last) events.unshift(plan.last);
    $("studioEvents").replaceChildren(
      ...(events.length
        ? events
        : ["No activity recorded for this profile."]
      ).map((s) => elem("li", s)),
    );
    paintSession();
    choosePane(pane);
  }
  function paintSession() {
    const s = localSession,
      running = s && s.phase !== "ended";
    $("runLocal").textContent = (getPlan(profiles[selected]).venue || (["relay","vector"].includes(profiles[selected].id)?"scanner":"arcus"))!=="arcus" ? "Set up session" : "Start local shadow session";
    $("runLocal").disabled = changing || Boolean(running);
    $("stopLocal").hidden = !running;
    $("stopLocal").disabled = changing;
    $("localStatus").textContent = s
      ? [
          s.phase,
          s.provider,
          s.market,
          s.purpose === "orders" ? (s.network === "testnet" ? "Testnet orders" : "Mainnet orders") : s.purpose === "reduce" ? "Reduce only" : s.purpose === "observe" ? "Monitor" : "Shadow $" + Number(s.cash).toFixed(2),
          ...(s.gates?[(s.gates.persisted??0)+" qualifying frames"]:[]),
          s.reviews + "/3 reviews",
          s.reviewState || s.posture,
          ...(s.order ? [s.order.venue + " " + s.order.side + " · " + s.order.status + " · " + s.order.fill + " filled"] : []),
          ...(s.marketsScanned ? [s.marketsScanned + " markets scanned"] : []),
          ...(s.selectedRoute ? [s.selectedRoute.split("/").slice(0, 3).join(" · ")] : []),
        ].join(" · ")
      : connected()
        ? "Ready to start."
        : "Pair a harness to start.";
    if (s?.events?.length && pane === "activity") {
      const rows = s.events
        .slice()
        .reverse()
        .map((e) =>
          elem("li", new Date(e.time).toLocaleTimeString() + " · " + e.message),
        );
      $("studioEvents").replaceChildren(
        ...rows,
        ...(read().events || []).map((v) => elem("li", v)),
      );
    }
  }
  async function sessionRequest(action) {
    if (!token || (action === "start" && !connected())) {
      location.hash="profile";
      document.querySelector("#profileTabs [data-view=watch]").click();
      $("pairCode").focus();
      return;
    }
    const saved=getPlan(profiles[selected]);
    if(saved.venue==="scanner" || ["relay","vector"].includes(profiles[selected].id) && !saved.venue && action==="start" || saved.venue && saved.venue!=="arcus"){
      if(action==="start"){launch.open();return;}
      if(!launch.hasGrant()) return;
      const scope=key();
      try {const result=await launch.venueCall(saved.venue==="scanner"?"arb"+action:action,{profile:profiles[selected].id});if(scope===key()){localSession=result.session;paintSession();}}
      catch(e){if(scope===key() && action!=="status")$("localStatus").textContent=e.message;}return;
    }
    const scope = key(),
      code = token,
      p = profiles[selected],
      identity = { profile: p.id, owner: getOwner() || "guest" };
    const signal = AbortSignal.timeout(14000);
    if (action !== "status") {
      changing = true;
      paintSession();
    }
    try {
      const payload =
        action === "start"
          ? {
              ...identity,
              provider: provider(),
              notes: read().notes || "",
              plan: getPlan(p),
              tracked: getTracked(),
              context: await getContext(signal),
            }
          : identity;
      if (key() !== scope || token !== code) return;
      const result = await call("/session/" + action, code, payload, signal);
      if (key() !== scope || token !== code) return;
      localSession = result.session;
      paintSession();
    } catch (e) {
      if (key() === scope && token === code)
        $("localStatus").textContent = e.message;
    } finally {
      if (key() === scope && token === code) {
        changing = false;
        $("runLocal").disabled = Boolean(
          localSession && localSession.phase !== "ended",
        );
        $("stopLocal").disabled = false;
      }
    }
  }
  $("runLocal").onclick = () => sessionRequest("start");
  $("stopLocal").onclick = () => sessionRequest("stop");
  let polling = false;
  setInterval(async () => {
    if (!token || document.hidden || changing || polling) return;
    polling = true;
    try {
      await sessionRequest("status");
    } finally {
      polling = false;
    }
  }, 5000);
  function event(text) {
    return [
      new Date().toLocaleTimeString() + " · " + text,
      ...(read().events || []),
    ].slice(0, 24);
  }
  studioCards.forEach((profile, index) => {
    const card = elem(profile.preview ? "article" : "button", null, "profile-card");
    const canvas = elem("canvas");
    const meta = elem("span", null, "profile-meta");
    canvas.setAttribute("aria-hidden", "true");
    drawPortrait(canvas, index);
    meta.append(elem("strong", profile.name), elem("small", profile.tagline));
    card.append(canvas, meta);
    $("roster").append(card);
    if (profile.preview) {
      card.classList.add("profile-preview");
      meta.append(elem("span", "Planned", "preview-status"));
      return;
    }
    card.type = "button";
    const arrow = elem("i", "↗");
    arrow.setAttribute("aria-hidden", "true");
    meta.append(arrow);
    card.onclick = () => {
      if (selected === index) return;
      cancel();
      localSession = null;
      changing = false;
      selected = index;
      pairText = "";
      $("chatInput").value = "";
      render();
      if (token) sessionRequest("status");
    };
  });
  document.querySelectorAll("[data-pane]").forEach(
    (tab) =>
      (tab.onclick = () => {
        choosePane(tab.dataset.pane);
        if (pane === "activity") render();
      }),
  );
  $("profileAgent").replaceChildren(...profiles.map(p=>new Option(p.name,p.id)));
  $("profileAgent").onchange=()=>{const i=profiles.findIndex(p=>p.id===$("profileAgent").value);$("roster").children[i]?.click();};
  async function hedera(action,body={}){
    if(!token || !getOwner())throw Error("Pair your local connector first.");
    return call("/hedera/"+action,token,{owner:getOwner(),...body},AbortSignal.timeout(40000));
  }
  const mirror="https://mainnet-public.mirrornode.hedera.com/api/v1";
  let revision=0;
  $("hederaAccount").onclick=async()=>{
    const owner=getOwner(), scope=revision;
    if(!owner){openWallet();return;}
    const out=$("mirrorAccount");out.textContent="Looking up account…";
    try{
      const r=await fetch(mirror+"/accounts/"+encodeURIComponent(owner),{signal:AbortSignal.timeout(8000)});
      if(r.status===404){if(scope===revision)out.textContent="No mainnet account found for this wallet.";return;}
      if(!r.ok)throw Error();
      const account=await r.json();
      if(scope===revision)out.textContent=account.account+" · "+(Number(account.balance.balance)/1e8).toLocaleString()+" HBAR";
    }catch{if(scope===revision)out.textContent="Mirror node unavailable. Try again.";}
  };
  const verifier=$("mirrorVerify");
  let check=0;
  verifier.oninput=()=>{check++;$("mirrorResult").textContent="";};
  verifier.onsubmit=async event=>{
    event.preventDefault();
    const request=++check, out=$("mirrorResult"), {topic,sequence,payer,journal}=verifier.elements;
    const file=journal.files[0], topicId=topic.value, seq=sequence.value, payerId=payer.value;
    if(!file || file.size>32*1024*1024){out.textContent="Choose a journal up to 32 MB.";return;}
    out.textContent="Checking mainnet receipt…";
    try{
      const bytes=await crypto.subtle.digest("SHA-256",await file.arrayBuffer());
      const digest=Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,"0")).join("");
      const r=await fetch(mirror+"/topics/"+topicId+"/messages/"+seq,{signal:AbortSignal.timeout(8000)});
      if(!r.ok)throw Error(r.status===404?"Receipt not found.":"Mirror node unavailable.");
      const m=await r.json();
      const payload=JSON.parse(atob(m.message));
      if(m.topic_id!==topicId || String(m.sequence_number)!==seq || m.payer_account_id!==payerId || (!["perpwake.execution.v1","perpwake.shadow.checkpoint.v1"].includes(payload.schema) || payload.sha256!==digest))throw Error("Receipt does not match the journal and payer.");
      if(request===check)out.textContent="Journal matched · consensus timestamp "+m.consensus_timestamp;
    }catch(error){if(request===check)out.textContent=error.message;}
  };
  function resetHedera(){
    revision++;check++;verifier.reset();$("mirrorAccount").textContent="";$("mirrorResult").textContent="";
    $("hcsJournals").replaceChildren();
    $("hcsStatus").textContent="";
  }
  $("hcsCheck").onclick=async()=>{
    const scope=key();
    resetHedera();
    $("hcsStatus").textContent="Checking mainnet…";
    try{
      const result=await hedera("status");
      if(key()!==scope)return;
      $("hcsStatus").textContent=result.configured
        ? "Account "+result.account+" · "+(Number(result.balanceTinybar)/1e8).toLocaleString()+" HBAR · Topic "+result.topic+" · "+result.journals.length+" completed journals"
        : "Configure your dedicated mainnet operator and HCS topic on the connector.";
      if(result.wallet){
        const link=elem("a","Hedera wallet "+result.wallet.id+" · "+(Number(result.wallet.tinybar)/1e8).toLocaleString()+" HBAR · "+result.wallet.tokens.length+(result.wallet.moreTokens?"+":"")+" token associations");
        link.href="https://hashscan.io/mainnet/account/"+result.wallet.id;
        link.target="_blank";link.rel="noreferrer";$("hcsJournals").append(link);
      }else $("hcsJournals").append(elem("p","No Hedera mainnet account found for this EVM address."));
      for(const journal of result.journals||[]){
        if(journal.receipt){
          const link=elem("a",journal.receipt.state+" · "+journal.digest.slice(0,12));
          link.href="https://hashscan.io/mainnet/topic/"+result.topic;
          link.target="_blank";link.rel="noreferrer";
          $("hcsJournals").append(link);
          if(journal.receipt.sequence){
            const verify=elem("button","Verify journal on mainnet");
            verify.onclick=async()=>{
              try{
                const proof=await hedera("verify",{file:journal.file});
                if(key()===scope)$("hcsStatus").textContent="Verified at consensus timestamp "+proof.consensusTimestamp;
              }catch(e){if(key()===scope)$("hcsStatus").textContent=e.message;}
            };
            $("hcsJournals").append(verify);
          }
        }else{
          const publish=elem("button","Publish receipt "+journal.digest.slice(0,12));
          publish.onclick=async()=>{
            publish.disabled=true;
            try{
              const t=await hedera("ticket",{file:journal.file});
              if(key()!==scope)return;
              const signature=await sign(t.message);
              if(key()!==scope)return;
              await hedera("publish",{file:journal.file,nonce:t.nonce,signature});
              if(key()===scope)$("hcsCheck").click();
            }catch(e){if(key()===scope)$("hcsStatus").textContent=e.message;}
            finally{publish.disabled=false;}
          };
          $("hcsJournals").append(publish);
        }
      }
    }catch(e){if(key()===scope)$("hcsStatus").textContent=e.message;}
  };
  $("copyInstall").onclick=async()=>{
    try{await navigator.clipboard.writeText($("connectorInstall").textContent);$("pairState").textContent="Setup command copied.";}
    catch{$("pairState").textContent="Select and copy the setup command above.";}
  };
  $("copyConnector").onclick=async()=>{
    try{await navigator.clipboard.writeText($("connectorCommand").textContent);$("pairState").textContent="Command copied.";}
    catch{$("pairState").textContent="Select and copy the start command above.";}
  };
  $("openModelSettings").onclick = () => {
    document.querySelector('#profileTabs [data-view="local"]').click();
    $("provider").focus();
  };
  $("checkHarness").onclick = async () => {
    if (!connected() || modelCheck) return;
    const scope = key(), code = token, model = provider();
    const check = new AbortController();
    modelCheck = check;
    $("checkHarness").disabled = true;
    $("harnessCheck").textContent = "Waiting for a model response…";
    const current = () => scope === key() && code === token && model === provider() && !check.signal.aborted;
    try {
      const reply = await call("/chat", code, {
        provider: model,
        mode: profiles[selected].mode,
        messages: [{role:"user",content:"This is a read-only connection check. Reply with the exact text Model connection verified and posture none."}],
      }, AbortSignal.any([check.signal, AbortSignal.timeout(45000)]));
      if (current()) $("harnessCheck").textContent = reply.reply;
    } catch (error) {
      if (current()) $("harnessCheck").textContent = error.message;
    } finally {
      if (modelCheck === check) {
        modelCheck = null;
        $("checkHarness").disabled = !connected();
      }
    }
  };
  $("provider").onchange = (e) => {
    cancel();
    write({ provider: e.target.value });
    pairText = "";
    render();
  };
  $("forgetChat").onclick = () => {
    if (
      confirm(
        "Clear this agent’s conversation and pending proposal on this device?",
      )
    ) {
      write({ messages: [], proposal: null });
      render();
    }
  };
  $("agentNotes").oninput = (e) => write({ notes: e.target.value });
  $("configureAgent").onclick = () => ["relay","vector"].includes(profiles[selected].id)?launch.open():configure(profiles[selected]);
  $("chatConnection").onclick = () => {
    location.hash="profile";
    document.querySelector("#profileTabs [data-view=local]").click();
    $("provider").focus();
  };
  $("disconnectHarness").onclick = () => {
    cancel();
    localSession = null;
    changing = false;
    identity=null;
    token = "";
    installed = [];
    launch.reset();resetHedera();
    pairText = "Disconnected.";
    render();
  };
  $("pairHarness").onclick = async () => {
    const code = $("pairCode").value.trim();
    if (!code) {
      $("pairState").textContent =
        "Enter the code printed by the local connector.";
      document.querySelector("#profileTabs [data-view=watch]").click();
      $("pairCode").focus();
      return;
    }
    const controller = (pairing = new AbortController());
    pairText = "Waiting for your owner signature…";
    render();
    try {
      await pairCode(code);
      if(controller.signal.aborted)return;
      $("pairCode").value = "";
      pairText = testnetRelay ? "Terminal paired for testnet." : "Update and restart the connector for testnet execution.";
    } catch (e) {
      if (!controller.signal.aborted) {
        identity=null;
    token = "";
        installed = [];
        pairText = e.message;
      }
    } finally {
      if (pairing === controller) {
        pairing = null;
        render();
      }
    }
  };
  $("composer").onsubmit = async (e) => {
    e.preventDefault();
    if (active) {
      cancel();
      notice = "Message cancelled.";
      render();
      return;
    }
    const question = $("chatInput").value.trim();
    if (!question) {
      $("chatInput").focus();
      return;
    }
    if (!connected()) {
      location.hash="profile";
      $("pairState").textContent =
        "Pair your chosen harness to send this message.";
      document.querySelector("#profileTabs [data-view=watch]").click();
      $("pairCode").focus();
      return;
    }
    const scope = key(),
      p = profiles[selected],
      plan = getPlan(p),
      controller = (active = new AbortController());
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(100000),
    ]);
    const messages = [
      ...(read().messages || []).slice(-11),
      { role: "user", content: question },
    ];
    const askedAt = Date.now();
    write({ messages, proposal: null });
    $("chatInput").value = "";
    render();
    try {
      const listing=contextCatalog.find(m=>m.product+"/"+m.marketDisplayName===$("contextMarket").value);
      const external=plan.venue && plan.venue!=="arcus";
      const [context, market] = await Promise.all([
        getContext(signal),
        external ? (launch.hasGrant() ? launch.venueCall(plan.venue==="scanner"?"arbstatus":"snapshot",{profile:p.id,venue:plan.venue,pair:plan.pair}).catch(()=>null) : null) : listing?.product==="Spot"?null:sampleBooks(listing?.marketDisplayName || plan.market, signal),
      ]);
      if (key() !== scope || controller.signal.aborted) return;
      const result = await call(
        "/chat",
        token,
        {
          provider: provider(),
          mode: p.mode,
          instructions: read().notes || "",
          messages,
          context: {
            ...context,
            plan,
            market,
            selectedArcusListing:listing ? {...listing, catalogTime}:null,
            localShadow: localSession,
            requestedAt: askedAt,
          },
        },
        signal,
      );
      if (key() !== scope || controller.signal.aborted) return;
      const proposal =
        external || (listing && (listing.product!=="Perpetual" || listing.marketDisplayName!==plan.market)) || result.posture === "none"
          ? null
          : {
              provider: provider(),
              posture: result.posture,
              until: askedAt + 900000,
              market: plan.market,
            };
      write({
        messages: [...messages, { role: "assistant", content: result.reply }],
        proposal,
        events: event("Received " + provider() + " response"),
      });
    } catch (err) {
      if (!controller.signal.aborted && key() === scope) {
        notice = err.message;
        $("chatInput").value = question;
        write({ messages: messages.slice(0, -1) });
      }
    } finally {
      if (active === controller) {
        active = null;
        render();
      }
    }
  };
  render();
  return {
    openSetup(id){const i=profiles.findIndex(p=>p.id===id);if(i>=0)$("roster").children[i].click(); launch.open();},
    refresh: render,
    reset() {
      resetHedera();
    launch.reset();
      cancel();
      localSession = null;
      changing = false;
      identity=null;
    token = "";
      installed = [];
      pairText = "";
      $("pairCode").value = "";
      $("chatInput").value = "";
      render();
    },
  };
}
