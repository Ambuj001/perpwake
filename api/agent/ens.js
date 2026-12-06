import { normalize } from 'viem/ens';
import { discover } from '../../src/sponsors/ens.js';

export function createEnsHandler(resolve = discover) {
  return async function ensLookup(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return res.status(405).end();
    }
    let name;
    try {
      const input = req.query?.name;
      if (typeof input !== 'string' || !input.trim() || input.length > 255)
        throw Error();
      name = normalize(input.trim());
      if (!name.endsWith('.eth') || name.length <= 4) throw Error();
    } catch {
      return res.status(400).json({ discovery: 'INVALID_NAME' });
    }
    try {
      const result = await resolve(name);
      if (result.discovery === 'ENDPOINT_UNSET')
        return res.status(200).json({ discovery: 'ENDPOINT_UNSET', name, block: result.block });
      let url;
      try { url = new URL(result.endpoint); }
      catch { throw Error('INVALID_REPORT_ENDPOINT'); }
      if (result.discovery !== 'RESOLVED' || url.protocol !== 'https:' ||
          url.username || url.password || url.href.length > 2048) throw Error('INVALID_REPORT_ENDPOINT');
      return res.status(200).json({
        discovery: 'RESOLVED', name, block: result.block, endpoint: url.href,
        context: typeof result.context === 'string' ? result.context.slice(0, 500) : null,
      });
    } catch (error) {
      if (error.message === 'INVALID_REPORT_ENDPOINT')
        return res.status(422).json({ discovery: 'INVALID_ENDPOINT', name });
      return res.status(502).json({ discovery: 'LOOKUP_UNAVAILABLE', name });
    }
  };
}

export default createEnsHandler();
