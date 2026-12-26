import { msg } from '@/i18n';

/**
 * Which https hosts an RPC endpoint may have (audit H3, R2-L2; auth-gates-rpc.md §5, D80). An endpoint answers for
 * balances, receipts and fees, so a look-alike host (eth-mainnet.g-alchemy.app), an address on the local network,
 * a name with look-alike letters or a URL carrying a user name is refused. The providers EthPay knows are named.
 *
 * Pure: no network. The host is taken out with a pattern rather than `new URL`, whose handling differs between
 * Hermes and Node.
 */
export type HostVerdict =
  | { ok: true; known: KnownProvider | null; host: string }
  | { ok: false; reason: 'not-https' | 'userinfo' | 'ip' | 'local' | 'port' | 'idn' | 'bad' };

export type KnownProvider = 'Alchemy' | 'Infura' | 'QuickNode' | 'Ankr' | 'dRPC';

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';

/** The five the API key screen takes (D80). A pattern per provider: its own domain, its own labels in front. */
const KNOWN: { name: KnownProvider; test: RegExp }[] = [
  { name: 'Alchemy', test: new RegExp(`^${LABEL}\\.g\\.alchemy\\.com$`) },
  { name: 'Infura', test: new RegExp(`^${LABEL}\\.infura\\.io$`) },
  // name.quiknode.pro for Ethereum, name.base-mainnet.quiknode.pro for the others.
  { name: 'QuickNode', test: new RegExp(`^${LABEL}\\.(?:${LABEL}\\.)?quiknode\\.pro$`) },
  { name: 'Ankr', test: /^rpc\.ankr\.com$/ },
  { name: 'dRPC', test: /^lb\.drpc\.org$/ },
];

/** Their names, for the line that says which are taken. */
export const KNOWN_PROVIDERS: readonly KnownProvider[] = KNOWN.map((k) => k.name);

export function knownProvider(host: string): KnownProvider | null {
  const h = host.toLowerCase();
  return KNOWN.find((k) => k.test.test(h))?.name ?? null;
}

/**
 * Who runs an endpoint, as far as its URL tells: the last two parts of its host (audit A4-L77). lb.drpc.org and
 * eth.drpc.org are one company, whose word must not count as two.
 */
export function rpcCompany(url: string): string {
  const host = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:]*)/i.exec(url.trim())?.[1] ?? '';
  return host.toLowerCase().replace(/\.$/, '').split('.').slice(-2).join('.');
}

export function checkRpcHost(input: string): HostVerdict {
  const s = input.trim();
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([/?#].*)?$/i.exec(s);
  if (!m || /\s/.test(s)) return { ok: false, reason: 'bad' };
  if (m[1].toLowerCase() !== 'https') return { ok: false, reason: 'not-https' };
  const authority = m[2];
  if (authority.includes('@')) return { ok: false, reason: 'userinfo' };
  if (authority.startsWith('[')) return { ok: false, reason: 'ip' };
  const hp = /^([^:]*)(?::(\d*))?$/.exec(authority);
  if (!hp) return { ok: false, reason: 'bad' };
  const port = hp[2];
  if (port !== undefined && port !== '443') return { ok: false, reason: 'port' };
  const h = hp[1].toLowerCase().replace(/\.$/, '');
  if (!h) return { ok: false, reason: 'bad' };
  if (/[^\x21-\x7e]/.test(h)) return { ok: false, reason: 'idn' };
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || /^\d+$/.test(h) || /^0x[0-9a-f]+$/.test(h)) return { ok: false, reason: 'ip' };
  if (h === 'localhost' || !h.includes('.') || /\.(local|localhost|internal|home|lan|test|arpa)$/.test(h)) return { ok: false, reason: 'local' };
  // A last label that is not letters only is an address in disguise: Android reads 127.1 and 0x7f.0x1 as
  // 127.0.0.1 (inet_aton). Every real top-level name is letters (look-alike ones are refused below).
  const tld = h.slice(h.lastIndexOf('.') + 1);
  if (!/^[a-z]{2,63}$/.test(tld)) return { ok: false, reason: /^(0x[0-9a-f]*|\d+)$/.test(tld) ? 'ip' : 'bad' };
  if (h.split('.').some((p) => p.startsWith('xn--'))) return { ok: false, reason: 'idn' };
  if (!h.split('.').every((p) => new RegExp(`^${LABEL}$`).test(p))) return { ok: false, reason: 'bad' };
  return { ok: true, known: knownProvider(h), host: h };
}

/** The line said when a host is refused. */
export const HOST_REFUSED: Record<Exclude<HostVerdict, { ok: true }>['reason'], string> = {
  'not-https': msg('https:// で始まる URL か、APIキーを入れてください'),
  userinfo: msg('この形の URL は使えません。'),
  ip: msg('この接続先は使えません。'),
  local: msg('この接続先は使えません。'),
  port: msg('この形の URL は使えません。'),
  idn: msg('まぎらわしい文字が入っています。使えません。'),
  bad: msg('この形の URL は使えません。'),
};
