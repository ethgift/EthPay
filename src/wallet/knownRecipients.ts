import { useMemo, useSyncExternalStore } from 'react';

import type { AccountsState } from '@/core/accounts/accounts';
import { knownAddresses, type KnownAddress, type KnownSources } from '@/core/contacts/lookalike';
import { useJsonStore } from '@/store/jsonStore';

import { useAddressCheck } from './addressCheck';
import { getHistoryStore } from './chainState';
import { useWarnedPairs } from './lookalikeMemory';
import { getContactsStore } from './protectedStores';
import { getAccountsStore } from './WalletProvider';

/** Own accounts whose address the vault gave at this unlock (audit L31): one only in the saved list is not counted. */
function ownOf(list: AccountsState, ok: ReadonlySet<string>) {
  return list.accounts.filter((a) => ok.has(a.id)).map((a) => ({ address: a.address, name: a.name }));
}

/**
 * What the owner knows addresses from (audit M16), kept up to date: contacts, sends from this app, own accounts, and
 * the look-alike pairs warned about since the app was opened (audit A2-L2, D126).
 */
export function useRecipientSources(): KnownSources {
  const contacts = useJsonStore(getContactsStore());
  const history = useJsonStore(getHistoryStore());
  const store = getAccountsStore();
  const accounts = useSyncExternalStore(store.subscribe, store.get, store.get);
  const checked = useAddressCheck();
  const warned = useWarnedPairs();
  const own = useMemo(() => ownOf(accounts, checked.ok), [accounts, checked]);
  return useMemo(() => ({ contacts, history, own, warned }), [contacts, history, own, warned]);
}

/** The addresses the owner knows (audit M16), named ones first. */
export function useKnownAddresses(): KnownAddress[] {
  const sources = useRecipientSources();
  return useMemo(() => knownAddresses(sources), [sources]);
}
