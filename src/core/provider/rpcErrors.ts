import { isHex, type Hex } from 'viem';

/** What a web page gets back when a read it asked for (eth_call, eth_getBalance, …) fails upstream. */
export type PageError = { code: number; message: string; data?: Hex };

/**
 * Messages for the codes a page may see, used when the upstream message cannot be passed on.
 * The standard JSON-RPC ones, and 3 (a revert), as nodes and other wallets word them.
 */
const CODE_MESSAGES: Record<number, string> = {
  3: 'execution reverted',
  [-32700]: 'Parse error.',
  [-32600]: 'Invalid request.',
  [-32601]: 'Method not found.',
  [-32602]: 'Invalid parameters.',
  [-32603]: 'Internal JSON-RPC error.',
};

/** The longest revert data passed on (4 KB): enough for any error a contract gives. */
const MAX_DATA_CHARS = 2 + 2 * 4096;

/** Any URL ("https://…", "wss://…"), or viem's "URL:" line: the RPC's address, which can hold the owner's API key. */
const HAS_URL = /[a-z][a-z0-9+.-]*:\/\/|\bURL:/i;

/**
 * An upstream RPC error as a page may see it (audit M13). viem's messages carry the RPC's URL, and with it the
 * owner's API key (Infura, Alchemy, an added network's RPC), so a message with a URL in it is never passed on:
 * the page gets the code's usual message instead. The code is kept, and so is a revert's data, which dApps
 * read to say why a call failed.
 */
export function toPageError(err: unknown): PageError {
  const e = (err ?? {}) as { code?: unknown; message?: unknown; data?: unknown };
  const code = typeof e.code === 'number' && Number.isInteger(e.code) ? e.code : -32603;
  const upstream = typeof e.message === 'string' ? e.message.slice(0, 200) : '';
  const message = upstream && !HAS_URL.test(upstream) ? upstream : (CODE_MESSAGES[code] ?? CODE_MESSAGES[-32603]);
  const data = typeof e.data === 'string' && isHex(e.data) && e.data.length <= MAX_DATA_CHARS ? e.data : undefined;
  return data === undefined ? { code, message } : { code, message, data };
}
