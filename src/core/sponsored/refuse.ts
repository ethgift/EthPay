import type { Address } from 'viem';

import { ENTRY_POINTS } from './calibur';

/**
 * What a site may never have signed or sent by this wallet (docs/EIP7702.md §5, release condition 2). Once an account
 * runs Calibur, each of these can move everything it holds, not one allowance; before, they do nothing useful, so
 * refusing them always costs a site nothing it needs (Calibur takes a site's ordinary signatures as before, by
 * ERC-1271's raw path). The rule is short on purpose: addresses and one type name are compared, nothing is read.
 *
 * 1. typed data for an EntryPoint of ERC-4337 (its verifyingContract, or the domain name "ERC4337"): an operation the
 *    account would carry out, signed by its own key;
 * 2. typed data whose verifyingContract is the account itself: under Calibur, a signed batch of calls;
 * 3. typed data whose primary type is TypedDataSign (ERC-7739): a signature wrapped for another app's domain
 *    (Permit2, say) that the account would answer for as its own;
 * 4. a transaction to the account itself: under any delegate, a call into it.
 *
 * eth_sign (an opaque hash) and wallet_sendCalls are refused already (router.ts).
 */
export type AccountWide = 'entry-point' | 'own-domain' | 'typed-data-sign' | 'self-call';

const lower = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : null);
const ENTRY = new Set(ENTRY_POINTS.map((a) => a.toLowerCase()));

/** Which of the forms a site's typed data (as JSON) is, or null. Data that cannot be read is left to the sign sheet's own check. */
export function accountWideTypedData(json: string, account: Address): AccountWide | null {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object') return null;
  const o = v as { domain?: { verifyingContract?: unknown; name?: unknown }; primaryType?: unknown };
  const contract = lower(o.domain?.verifyingContract);
  if ((contract && ENTRY.has(contract)) || lower(o.domain?.name) === 'erc4337') return 'entry-point';
  if (contract && contract === account.toLowerCase()) return 'own-domain';
  if (lower(o.primaryType) === 'typeddatasign') return 'typed-data-sign';
  return null;
}

/** The domain fields that are strings in EIP-712 (chainId is read apart: typedChainIdForRoute). */
const STRING_FIELDS = ['name', 'version', 'verifyingContract', 'salt'] as const;

/**
 * Whether a site's typed data has a domain field that is there but is not a string (audit A3B-L1). viem hashes a
 * `string` field as the bytes of whatever it is given, so a name written as an array of character codes signs the
 * same digest as the name itself while the checks above, which read strings, see none: "ERC4337" written so would
 * pass as no EntryPoint's. A site writes these as strings; anything else is refused before anything is read.
 * Data that cannot be read is left to the sign sheet's own check, as above.
 */
export function domainOutOfShape(json: string): boolean {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return false;
  }
  if (!v || typeof v !== 'object') return false;
  const domain = (v as { domain?: unknown }).domain;
  if (domain === undefined) return false;
  if (!domain || typeof domain !== 'object' || Array.isArray(domain)) return true;
  const d = domain as Record<string, unknown>;
  return STRING_FIELDS.some((k) => Object.prototype.hasOwnProperty.call(d, k) && typeof d[k] !== 'string');
}

/**
 * Whether a site's typed data names what is signed (its primaryType) with anything but text, or not at all (audit
 * A4-I118). An object there brought the whole screen down as the owner opened くわしく見る, and ["TypedDataSign"] is not
 * seen by the check above. Nothing can be signed under such a name. Data that cannot be read is left to the sign
 * sheet's own check, as above.
 */
export function primaryTypeOutOfShape(json: string): boolean {
  try {
    const v = JSON.parse(json) as { primaryType?: unknown } | null;
    return !!v && typeof v === 'object' && typeof v.primaryType !== 'string';
  } catch {
    return false;
  }
}

/** A type whose value is written as text in JSON: `string`, `bytes`, `bytes32` and the like. */
const TEXT_TYPE = /^(string|bytes\d{0,2})$/;

/**
 * Whether a site's typed data gives a member that its types declare as text or bytes as anything but a string (audit
 * A4-J104), as domainOutOfShape looks for in the domain. viem hashes the bytes of whatever stands there:
 * {"I vote for": "proposal 12", "length": 0} is signed as an empty text, while the sheet's 「署名する中身」 showed those
 * words. A number is refused too: it is signed as that byte, not as its digits. Walked by the declared types and each
 * value's own keys, each read once, as the sheet's reader does (declaredMessage). So is anything but an object where a
 * struct is declared (audit A4-J137): of words that stand there only what the struct names is signed, their length or
 * their first letter, or nothing. A member that is not there, one that is declared twice and data that cannot be read
 * are left to the sign sheet's own check, as above.
 */
export function messageOutOfShape(json: string): boolean {
  try {
    const td = JSON.parse(json) as { types?: Record<string, unknown>; primaryType?: unknown; message?: unknown } | null;
    if (!td?.types || typeof td.types !== 'object' || typeof td.primaryType !== 'string') return false;
    const types = td.types;
    const members = new Map<string, Map<string, string | null>>();
    const bad = (type: string, value: unknown): boolean => {
      const fields = Object.hasOwn(types, type) ? types[type] : undefined;
      if (Array.isArray(fields)) {
        if (value === null || value === undefined) return false;
        if (typeof value !== 'object' || Array.isArray(value)) return true;
        let named = members.get(type);
        if (!named) {
          named = new Map();
          for (const f of fields as ({ name?: unknown; type?: unknown } | null)[]) {
            if (!f || typeof f !== 'object' || typeof f.type !== 'string') continue;
            const name = String(f.name);
            named.set(name, named.has(name) ? null : f.type);
          }
          members.set(type, named);
        }
        const declared = named;
        return Object.entries(value).some(([key, v]) => {
          const member = declared.get(key);
          return !!member && bad(member, v);
        });
      }
      if (TEXT_TYPE.test(type)) return typeof value !== 'string';
      return type.endsWith(']') && Array.isArray(value) && value.some((v) => bad(type.slice(0, type.lastIndexOf('[')), v));
    };
    return bad(td.primaryType, td.message);
  } catch {
    return false;
  }
}

/** Whether a site's transaction goes to the account itself. */
export function isSelfCall(to: unknown, account: Address): boolean {
  return typeof to === 'string' && to.toLowerCase() === account.toLowerCase();
}
