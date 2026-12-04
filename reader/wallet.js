const list = document.getElementById('wallet');
const button = document.getElementById('connectWallet');
const status = document.getElementById('walletStatus');
const wallets = [];
let revision = 0;
let unsubscribe = () => {};

function offer(name, provider) {
  if (typeof provider?.request !== 'function' || wallets.includes(provider)) return;
  if (!wallets.length) list.replaceChildren();
  list.add(new Option(String(name).slice(0, 80), String(wallets.length)));
  wallets.push(provider);
  if (wallets.length === 1) {
    button.disabled = false;
    status.textContent = 'Choose the wallet you want to connect.';
  }
}
window.addEventListener('eip6963:announceProvider', ({ detail }) => {
  if (detail?.info?.name) offer(detail.info.name, detail.provider);
});
window.dispatchEvent(new Event('eip6963:requestProvider'));
offer('Phantom', window.phantom?.ethereum);
offer('OKX Wallet', window.okxwallet?.ethereum ?? window.okxwallet);
for (const provider of window.ethereum?.providers ?? [window.ethereum]) offer('Browser wallet', provider);

function reset() {
  revision++;
  window.dispatchEvent(new CustomEvent("ownerchange"));
  unsubscribe();
  unsubscribe = () => {};
  button.disabled = !wallets.length;
  status.textContent = 'Choose Connect wallet to refresh the address and network.';
}
list.addEventListener('change', reset);
button.addEventListener('click', async () => {
  reset();
  const version = revision;
  const provider = wallets[Number(list.value)];
  if (!provider) return;
  button.disabled = true;
  status.textContent = 'Waiting for the selected wallet…';
  try {
    await provider.request({ method: 'eth_requestAccounts' });
    if (version !== revision) return;
    const events = ['accountsChanged', 'chainChanged', 'disconnect'];
    if (provider.on && provider.removeListener) {
      unsubscribe = () => events.forEach(event => provider.removeListener(event, reset));
      events.forEach(event => provider.on(event, reset));
    }
    const [accounts, chain] = await Promise.all(['eth_accounts', 'eth_chainId'].map(method => provider.request({ method })));
    if (version !== revision) return;
    if (!Array.isArray(accounts) || !/^0x[0-9a-f]{40}$/i.test(accounts[0]) || !/^0x[0-9a-f]+$/i.test(chain)) throw Error();
    const id = BigInt(chain);
    const network = id === 296n ? 'Hedera testnet' : id === 11155111n ? 'Sepolia' : 'Chain ' + id;
    status.textContent = accounts[0] + ' · ' + network;
    window.dispatchEvent(new CustomEvent('ownerchange',{detail:{address:accounts[0],provider,chain}}));
  } catch (error) {
    if (version === revision) status.textContent = error?.code === 4001 ? 'Connection declined.' : 'Wallet unavailable. Unlock it and retry.';
  } finally {
    if (version === revision) button.disabled = false;
  }
});

export function offerEmail(provider){offer('Email wallet',provider);list.value=String(wallets.indexOf(provider));button.click()}
