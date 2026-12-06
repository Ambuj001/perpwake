import { checkRisk, parseRiskRequest } from '../src/riskdesk.js';

export default async function riskDesk(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).end();
  }
  const input = parseRiskRequest(req.query?.market, req.query?.amount);
  if (!input) return res.status(400).json({ verdict: 'HOLD', reason: 'INVALID_INPUT' });
  return res.status(200).json(await checkRisk(input));
}
