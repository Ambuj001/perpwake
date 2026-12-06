import {askBedrock, bedrockConfigured} from '../agent/bedrock.js';
export async function reviewCarry(settlement) {
  if (!bedrockConfigured()) return null;
  const rows = settlement.results.map(({sizeHBAR,long,short,estimatedNet})=>({sizeHBAR,long,short,estimatedNet}));
  return askBedrock('Summarize this completed HBAR shadow settlement in two sentences. Values are modeled USD with prefunded margin. Mention uncertainty.', rows);
}
