import { getAddress, isAddress, type Address } from 'viem';

import { ACCOUNT_COLORS, ACCOUNT_ICONS, type AccountColor, type AccountIcon } from '@/core/accounts/accounts';

/** Someone in the address book (7-10). */
export type Contact = {
  id: string;
  address: Address;
  name: string;
  icon: AccountIcon;
  color: AccountColor;
  /** 「認証なしOK」: sends to them need no Face ID or PIN, whatever the token's 送金認証の設定, and do not count toward the 24-hour total (core/limits). */
  trusted: boolean;
  createdAt: number;
};

export class ContactsError extends Error {
  constructor(public readonly code: 'duplicate' | 'name' | 'address' | 'missing') {
    super(code);
  }
}

const MAX_NAME = 24;

function cleanName(name: string): string {
  const n = name.trim();
  if (!n || n.length > MAX_NAME) throw new ContactsError('name');
  return n;
}

export function findContact(list: Contact[], address: string): Contact | undefined {
  const a = address.toLowerCase();
  return list.find((c) => c.address.toLowerCase() === a);
}

export function addContact(
  list: Contact[],
  c: { id: string; address: string; name: string; icon?: AccountIcon; color?: AccountColor; trusted?: boolean; now: number },
): Contact[] {
  if (!isAddress(c.address, { strict: false })) throw new ContactsError('address');
  if (findContact(list, c.address)) throw new ContactsError('duplicate');
  return [
    ...list,
    {
      id: c.id,
      address: getAddress(c.address),
      name: cleanName(c.name),
      icon: c.icon ?? 'user',
      color: c.color ?? 'blue',
      trusted: c.trusted ?? false,
      createdAt: c.now,
    },
  ];
}

export function updateContact(list: Contact[], id: string, patch: Partial<Pick<Contact, 'name' | 'icon' | 'color' | 'trusted'>>): Contact[] {
  if (!list.some((c) => c.id === id)) throw new ContactsError('missing');
  return list.map((c) =>
    c.id === id ? { ...c, ...patch, ...(patch.name !== undefined ? { name: cleanName(patch.name) } : {}) } : c,
  );
}

export function removeContact(list: Contact[], id: string): Contact[] {
  return list.filter((c) => c.id !== id);
}

/** Keeps only well-formed entries; unknown icons and colours fall back to the defaults. */
export function parseContacts(v: unknown): Contact[] {
  if (!Array.isArray(v)) return [];
  const out: Contact[] = [];
  for (const x of v) {
    if (!x || typeof x !== 'object') continue;
    const c = x as Record<string, unknown>;
    if (typeof c.id !== 'string' || typeof c.address !== 'string' || !isAddress(c.address, { strict: false })) continue;
    if (typeof c.name !== 'string' || !c.name.trim()) continue;
    out.push({
      id: c.id,
      address: getAddress(c.address),
      name: c.name.trim().slice(0, MAX_NAME),
      icon: (ACCOUNT_ICONS as readonly string[]).includes(c.icon as string) ? (c.icon as AccountIcon) : 'user',
      color: (ACCOUNT_COLORS as readonly string[]).includes(c.color as string) ? (c.color as AccountColor) : 'blue',
      trusted: c.trusted === true,
      createdAt: typeof c.createdAt === 'number' ? c.createdAt : 0,
    });
  }
  return out;
}
