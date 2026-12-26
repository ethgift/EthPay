/**
 * The owner's own RPC endpoint (Infura, Alchemy…, docs/SCREENS.md 7-6). The
 * URL carries the API key, so it is stored encrypted and shown masked.
 */

/**
 * How every endpoint is asked (audit A4-L63): without cookies, and without following it to another address. Left out,
 * expo/fetch does both, and on Android its cookies are the in-app browser's own: whoever runs an endpoint could tell
 * that a visitor of their site is the owner of an address, and an endpoint could send the question on to another site
 * with the cookies of the owner's sign-in there. An endpoint that answers only through a redirect does not connect.
 */
export const RPC_FETCH_OPTIONS = { credentials: 'omit', redirect: 'error' } as const;

/** Accepts a full https URL; a bare Infura/Alchemy key is turned into one when the network is known. */
export function normalizeRpcInput(input: string, network: 'ethereum' | 'polygon' | 'base' | string): string | null {
  const s = input.trim();
  if (/^https:\/\/[^\s/]+\.[^\s/]+\/?\S*$/i.test(s)) return s;
  if (/^[0-9a-f]{32}$/i.test(s)) {
    const host = { ethereum: 'mainnet', polygon: 'polygon-mainnet', base: 'base-mainnet' }[network as 'ethereum'];
    return host ? `https://${host}.infura.io/v3/${s}` : null;
  }
  // Alchemy's keys: 32 characters, and since 2026 `alch_…` (seen on its page on 2026-12-26; its documents say neither
  // how long they are nor that they go anywhere but where a key always went, the path of the URL). Whether it is one
  // is found out by asking Alchemy, before anything is kept.
  if (/^[A-Za-z0-9_-]{32}$/.test(s) || /^alch_[A-Za-z0-9_-]{16,128}$/.test(s)) {
    const host = { ethereum: 'eth-mainnet', polygon: 'polygon-mainnet', base: 'base-mainnet' }[network as 'ethereum'];
    return host ? `https://${host}.g.alchemy.com/v2/${s}` : null;
  }
  return null;
}

/**
 * "https://eth-mainnet.g.alchemy.com/v2/abcd…wxyz" → "eth-mainnet.g.alchemy.com ••••wxyz". The host ends at the first
 * of / ? #: with a key right after it (rpc.example.com?apikey=…), the whole key was shown as part of it (audit A4-I36).
 */
export function maskRpcUrl(url: string): string {
  const m = /^https?:\/\/([^/?#]+)([/?#].*)?$/i.exec(url);
  if (!m) return '••••';
  const rest = (m[2] ?? '').replace(/\/$/, '');
  return rest.length > 4 ? `${m[1]} ••••${rest.slice(-4)}` : m[1];
}

/**
 * Asks the endpoint for its chain id. Resolves to the id, or null if it does not answer properly: no chain has a number
 * of 0 or below, and one so added could not be chosen and lost its row at the next start (audit A4-I38). 'unreached':
 * no answer to go by, for lack of a connection or as it is busy; that says nothing of the key in the URL (C301).
 */
export async function probeChainId(url: string, fetchFn: typeof fetch = fetch, timeoutMs = 8000): Promise<number | null | 'unreached'> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
      signal: ctrl.signal,
      ...RPC_FETCH_OPTIONS,
    });
    if (r.status === 429 || r.status >= 500) return 'unreached';
    const j = (await r.json()) as { result?: string };
    const id = j.result ? Number(BigInt(j.result)) : NaN;
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  } catch (e) {
    // An answer that is no JSON, or no number.
    return (e as Error | null)?.name === 'SyntaxError' ? null : 'unreached';
  } finally {
    clearTimeout(timer);
  }
}
