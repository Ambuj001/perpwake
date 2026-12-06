const byId = id => document.getElementById(id);
const form = byId('discover'), status = byId('status'), report = byId('report'), explorer = byId('explorer');
const facts = byId('testnetFacts'), time = byId('testnetTime'), messages = byId('testnetMessages');
const hbar = tinybar => (Number(tinybar) / 1e8).toLocaleString(undefined, {maximumFractionDigits: 8}) + ' HBAR';
let epoch = 0;

form.onsubmit = async event => {
  event.preventDefault();
  const request = ++epoch;
  status.textContent = 'Checking Hedera testnet…';
  report.replaceChildren();
  for (const item of [explorer, facts, time, messages]) item.hidden = true;
  try {
    const response = await fetch('/api/agent/report?account=' + encodeURIComponent(form.elements.account.value.trim()), {cache: 'no-store'});
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'No verified report');
    if (request !== epoch) return;
    explorer.href = data.accountUrl;
    explorer.hidden = false;
    status.textContent = 'Verified account ' + data.payer;
    if (data.reserve) {
      const {balanceTinybar, floorTinybar, check, timestamp} = data.reserve;
      byId('testnetBalance').textContent = hbar(balanceTinybar);
      byId('testnetDecision').textContent = check === 'HOLD' ? 'Hold · reserve sufficient' : 'Refill preflight required';
      facts.hidden = false;
      const observed = new Date(Number(timestamp) * 1000);
      time.textContent = 'Reserve floor ' + hbar(floorTinybar) +
        (Number.isFinite(observed.getTime()) ? ' · Balance snapshot ' + observed.toLocaleString() : '');
      time.hidden = false;
    }
    if (data.topic) {
      messages.hidden = false;
      if (!data.decisions.length) {
        const item = document.createElement('li');
        item.textContent = 'No agent messages in the latest 25 entries for topic ' + data.topic + '.';
        report.append(item);
      }
      for (const row of data.decisions) {
        const item = document.createElement('li');
        item.textContent = row.time + ' · ' + row.message;
        report.append(item);
      }
    }
  } catch (error) {
    if (request === epoch) status.textContent = error.message;
  }
};
form.requestSubmit();
