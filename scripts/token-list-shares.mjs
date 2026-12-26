/**
 * Whether one of a token is one share, for scripts/token-list.mjs (audit A4-I34, the owner's decision D19 of 2026-12-24).
 *
 * The app shows and sends the number of tokens and says nothing of shares: whoever is asked for 8 shares of SNDK and
 * types 8 sends 64. So a token that is far from a share (sharesPerToken) is left out of the list, until the app says how
 * many shares one token is. Which tokens are asked, and what, is in token-list-check.js (shareQuestions).
 */
import { parseAbi } from 'viem';

import { readShares, shareQuestions } from './token-list-check.js';

const ABI = parseAbi([
  'function uiMultiplier() view returns (uint256)',
  'function newUIMultiplier() view returns (uint256)',
  'function convertToAssets(uint256 shares) view returns (uint256)',
]);

/** `off`: by address, how many shares one of the token is, where that is far from one. `silent`: the tokens asked that have no such number. */
export async function notOneShare(client, network, tokens) {
  const asked = shareQuestions(network.id, tokens);
  const contracts = asked.map(({ token, functionName, args }) => ({ address: token.address, abi: ABI, functionName, args }));
  const answers = asked.length ? await client.multicall({ contracts, allowFailure: true, batchSize: 16_384 }) : [];
  // Some tokens have no such function. Calls that were not answered at all are something else: nothing is known then.
  const lost = answers.find((a) => a.status === 'failure' && !contracts.some((c) => c.functionName === a.error?.functionName));
  if (lost) throw lost.error;
  return readShares(network.id, asked, answers.map((a) => a.result ?? null));
}
