const form = document.querySelector('#ensLookup');
const status = document.querySelector('#ensStatus');
const result = document.querySelector('#ensResult');
const endpoint = document.querySelector('#ensEndpoint');
const context = document.querySelector('#ensContext');
const block = document.querySelector('#ensBlock');
const messages = {
  INVALID_NAME: 'Enter a valid .eth name.',
  ENDPOINT_UNSET: 'No agent-endpoint[web] record found for this name on Sepolia.',
  INVALID_ENDPOINT: 'The published agent endpoint is not a supported HTTPS URL.',
  LOOKUP_UNAVAILABLE: 'The Sepolia lookup is unavailable. Try again.',
};
let pending;
function reset() {
  pending?.abort();
  result.hidden = true;
  endpoint.removeAttribute('href');
  endpoint.textContent = '';
  context.textContent = '';
  block.textContent = '';
}
form.addEventListener('input', () => {
  reset();
  status.textContent = '';
});
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  reset();
  const controller = new AbortController();
  pending = controller;
  const query = new URLSearchParams({ name: form.elements.name.value.trim() });
  status.textContent = 'Reading ENS records on Sepolia…';
  try {
    const response = await fetch('/api/agent/ens?' + query, {
      cache: 'no-store',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
    });
    const data = await response.json();
    if (controller.signal.aborted) return;
    if (!response.ok || data.discovery !== 'RESOLVED') {
      status.textContent = Object.hasOwn(messages, data.discovery) ?
        messages[data.discovery] : messages.LOOKUP_UNAVAILABLE;
      return;
    }
    const url = new URL(data.endpoint);
    if (url.protocol !== 'https:' || url.username || url.password || data.block?.chainId !== 11155111)
      throw Error();
    status.textContent = 'Resolved ' + data.name + ' on Sepolia.';
    endpoint.href = url.href;
    endpoint.textContent = url.href;
    context.textContent = data.context || 'No agent context was published.';
    block.textContent = 'Sepolia block ' + data.block.number;
    result.hidden = false;
  } catch {
    if (!controller.signal.aborted) status.textContent = messages.LOOKUP_UNAVAILABLE;
  }
});
