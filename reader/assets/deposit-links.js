// Official deposit, bridge and on-ramp links shown in Profile → Wallet.
// Checked on 6 December 2026. Hashport was decommissioned on 31 May 2026: never add it back.
export const depositGroups = Object.freeze([
  {
    title: "Bridge to Hedera",
    note: "Choose Hedera as the destination and check the receiving account in the bridge preview before you confirm.",
    links: [
      { label: "SaucerSwap bridge", detail: "Axelar and LayerZero routes · open Bridge in the app", href: "https://www.saucerswap.finance/" },
      { label: "Stargate", detail: "LayerZero · USDC and other assets", href: "https://stargate.finance/bridge" },
      { label: "Squid", detail: "Axelar · swap and bridge from many chains", href: "https://app.squidrouter.com/" },
      { label: "USDT0", detail: "Native USDT0 transfer", href: "https://usdt0.to/transfer" },
      { label: "EtaFinance", detail: "LayerZero USDC bridge for Hedera", href: "https://eta.finance/" },
    ],
  },
  {
    title: "Buy HBAR with INR",
    note: "Withdraw on the Hedera network to the 0.0.x account shown above. Send a small test amount first.",
    links: [
      { label: "Mudrex", detail: "FIU-registered · UPI and bank", href: "https://mudrex.com/buy-hedera" },
      { label: "CoinDCX", detail: "INR deposits", href: "https://coindcx.com/how-to-buy/hedera-hbar/" },
      { label: "Kraken", detail: "Card and bank", href: "https://www.kraken.com/in/buy/hbar" },
    ],
  },
  {
    title: "Hedera wallet",
    note: "Exchanges usually ask for a 0.0.x account ID. HashPack creates one for you.",
    links: [{ label: "HashPack", detail: "Hedera wallet with account creation", href: "https://www.hashpack.app/" }],
  },
  {
    title: "Fund trading venues",
    note: "Perpetual margin lives on each exchange, not on Hedera. Use agent keys that cannot withdraw.",
    links: [
      { label: "Hyperliquid", detail: "Deposit USDC from Arbitrum", href: "https://app.hyperliquid.xyz/portfolio" },
      { label: "Lighter", detail: "Deposit USDC", href: "https://app.lighter.xyz/" },
    ],
  },
]);

export function renderDepositLinks(container, groups = depositGroups) {
  container.replaceChildren();
  for (const group of groups) {
    const section = document.createElement("section");
    section.className = "deposit-group";
    const heading = document.createElement("h4");
    heading.textContent = group.title;
    const list = document.createElement("ul");
    for (const link of group.links) {
      const url = new URL(link.href);
      if (url.protocol !== "https:") continue;
      const item = document.createElement("li");
      const anchor = document.createElement("a");
      anchor.href = url.href;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.textContent = link.label + " ↗";
      const detail = document.createElement("small");
      detail.textContent = link.detail;
      item.append(anchor, detail);
      list.append(item);
    }
    const note = document.createElement("p");
    note.textContent = group.note;
    section.append(heading, list, note);
    container.append(section);
  }
}
