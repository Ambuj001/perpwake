import "./wallet.js";
import { discover } from "../src/sponsors/ens.js";

const el = (id) => document.getElementById(id);
function element(tag, value) {
  const item = document.createElement(tag);
  item.textContent = value;
  return item;
}
el("lookup").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button"),
    status = el("lookupStatus");
  button.disabled = true;
  status.textContent = "Reading Sepolia ENS records…";
  try {
    const record = await discover(el("name").value.trim());
    if (record.discovery !== "RESOLVED") {
      status.textContent = "This name returned no HTTPS report endpoint.";
      return;
    }
    const link = element("a", record.endpoint);
    link.href = record.endpoint;
    link.rel = "noreferrer";
    status.replaceChildren(
      document.createTextNode(
        "Endpoint for " +
          record.name +
          " at block " +
          record.block.number +
          " · ",
      ),
      link,
    );
  } catch {
    status.textContent = "Lookup failed. Check the name and try again.";
  } finally {
    button.disabled = false;
  }
});

el("lookup").querySelector("button").disabled = false;
