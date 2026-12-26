import { createJsonStore } from '@/store/jsonStore';
import { memoryDriver, type KeyValueDriver } from '@/store/settings/drivers';

import {
  activeAccount,
  addAccount,
  addedAtOf,
  addMnemonicWallet,
  addPrivateKeyWallet,
  backupsOf,
  AccountsError,
  authorityOf,
  numbersInUse,
  setAuthority,
  type Authority,
  EMPTY,
  keyImported,
  knownWordCount,
  originOf,
  parseAccounts,
  phraseToBackUp,
  removeAccount,
  secretErased,
  repairAccount,
  setActive,
  setBackup,
  updateAccount,
  usedIndexes,
  type AccountsState,
  type BackupState,
  type WalletOrigin,
} from '../accounts';
import { createAccountsStore } from '../store';

/** The list kept as plain JSON (the app signs it: wallet/protectedStores). */
const plainBase = (driver: KeyValueDriver) => ({ ...createJsonStore(driver, 'accounts.v1', parseAccounts), tampered: () => false });

// Public development addresses (Hardhat/Foundry), no real funds.
const A0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const A1 = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const A2 = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const A3 = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';

function ids() {
  let n = 0;
  return () => `a${++n}`;
}

function withPhrase() {
  return addMnemonicWallet(EMPTY, {
    walletId: 'w1',
    backup: 'none',
    picks: [
      { index: 0, address: A0.toLowerCase() },
      { index: 1, address: A1 },
    ],
    now: 1,
    newId: ids(),
  });
}

describe('accounts', () => {
  it('a phrase made here is "created"; one typed in, or read back from a cloud backup, came from outside ("words")', () => {
    const made = (backup: 'none' | 'imported' | 'icloud' | 'google') =>
      addMnemonicWallet(EMPTY, { walletId: 'w1', backup, picks: [{ index: 0, address: A0 }], now: 1, newId: ids() }).wallets[0];
    expect(made('none')).toMatchObject({ backup: 'none', origin: 'created' });
    expect(made('imported')).toMatchObject({ backup: 'imported', origin: 'words' });
    // Restored from the owner's cloud: marked as saved there, and still a phrase that was taken in (audit R2-L9's warning stays).
    expect(made('google')).toMatchObject({ backup: 'google', origin: 'words' });
    expect(made('icloud')).toMatchObject({ backup: 'icloud', origin: 'words' });
  });

  it('adds a phrase with picked addresses and makes the first active', () => {
    const s = withPhrase();
    expect(s.accounts.map((a) => [a.address, a.index, a.name])).toEqual([
      [A0, 0, 'アドレス 1'],
      [A1, 1, 'アドレス 2'],
    ]);
    expect(activeAccount(s)?.address).toBe(A0);
    expect(usedIndexes(s, 'w1')).toEqual([0, 1]);
  });

  it('the phrase to back up is the one behind the address in use, never another', () => {
    expect(phraseToBackUp(EMPTY)).toBeNull();
    let s = withPhrase();
    s = addPrivateKeyWallet(s, { walletId: 'w2', address: A2, now: 2, newId: () => 'pk' });
    expect(phraseToBackUp(setActive(s, 'a2'))?.id).toBe('w1');
    // A private key has no phrase, though another phrase is not backed up.
    expect(phraseToBackUp(setActive(s, 'pk'))).toBeNull();
    s = addMnemonicWallet(s, { walletId: 'w3', backup: 'none', picks: [{ index: 0, address: A3 }], now: 3, newId: () => 'c1' });
    s = setBackup(s, 'w1', 'google');
    expect(phraseToBackUp(setActive(s, 'a1'))).toBeNull();
    expect(phraseToBackUp(setActive(s, 'c1'))?.id).toBe('w3');
  });

  it('says how many words only of a phrase made here', () => {
    const w = (backup: BackupState, origin?: WalletOrigin, kind: 'mnemonic' | 'privateKey' = 'mnemonic') => knownWordCount({ kind, backup, origin });
    for (const b of ['none', 'paper', 'icloud', 'google'] as const) expect(w(b, 'created')).toBe(12);
    for (const b of ['imported', 'paper', 'icloud', 'google'] as const) expect(w(b, 'words')).toBeNull();
    // Saved before the origin was kept: only one not backed up is surely made here.
    expect(w('none')).toBe(12);
    for (const b of ['imported', 'paper', 'google'] as const) expect(w(b)).toBeNull();
    expect(w('imported', 'key', 'privateKey')).toBeNull();
    expect(knownWordCount(undefined)).toBeNull();
  });

  it('a phrase brought in still counts as such once backed up, also in a list from before the origin was kept', () => {
    const imported = addMnemonicWallet(EMPTY, { walletId: 'w1', backup: 'imported', picks: [{ index: 0, address: A0 }], now: 1, newId: ids() });
    const old = { ...imported, wallets: imported.wallets.map(({ origin: _o, ...w }) => w) };
    for (const s of [imported, old]) for (const how of ['paper', 'google'] as const) expect(originOf(setBackup(s, 'w1', how).wallets[0])).toBe('words');
    // Not known: nothing is made up.
    const unsure = { ...old, wallets: old.wallets.map((w) => ({ ...w, backup: 'paper' as const })) };
    expect(setBackup(unsure, 'w1', 'google').wallets[0].origin).toBeUndefined();
  });

  it('keeps both backups, in either order, and only what is known (owner, 2026-12-23)', () => {
    const made = (...how: BackupState[]) => how.reduce((s, h) => setBackup(s, 'w1', h), withPhrase()).wallets[0];
    expect(backupsOf(made())).toEqual([]);
    expect(backupsOf(made('paper'))).toEqual(['paper']);
    expect(backupsOf(made('google'))).toEqual(['google']);
    for (const cloud of ['google', 'icloud'] as const) {
      for (const order of [['paper', cloud], [cloud, 'paper'], ['paper', cloud, cloud], [cloud, 'paper', 'paper']] as const) {
        const w = made(...order);
        expect(backupsOf(w)).toEqual([cloud, 'paper']);
        // `backup` alone goes on saying that it is backed up, and in which cloud.
        expect(w).toMatchObject({ backup: cloud, origin: 'created' });
        expect(knownWordCount(w)).toBe(12);
      }
    }
    const s = setBackup(setBackup(withPhrase(), 'w1', 'paper'), 'w1', 'google');
    expect(phraseToBackUp(s)).toBeNull();
    // Saved and read back.
    expect(parseAccounts(JSON.stringify(s))).toEqual(s);
    // One brought in: still from outside with both.
    const imported = addMnemonicWallet(EMPTY, { walletId: 'w1', backup: 'imported', picks: [{ index: 0, address: A0 }], now: 1, newId: ids() });
    expect(backupsOf(imported.wallets[0])).toEqual([]);
    const both = setBackup(setBackup(imported, 'w1', 'google'), 'w1', 'paper').wallets[0];
    expect([backupsOf(both), originOf(both)]).toEqual([['google', 'paper'], 'words']);
  });

  it('a list saved by the build before both were kept: read unchanged, only the one it knows of, the other once made again', () => {
    const list = (backup: BackupState) => ({ ...withPhrase(), wallets: [{ id: 'w1', kind: 'mnemonic' as const, backup, createdAt: 1, origin: 'created' as const }] });
    for (const backup of ['none', 'paper', 'icloud', 'google', 'imported'] as const) expect(parseAccounts(JSON.stringify(list(backup)))).toEqual(list(backup));
    const cloud = parseAccounts(JSON.stringify(list('google')));
    expect(backupsOf(cloud.wallets[0])).toEqual(['google']);
    expect(backupsOf(setBackup(cloud, 'w1', 'google').wallets[0])).toEqual(['google']);
    expect(backupsOf(setBackup(cloud, 'w1', 'paper').wallets[0])).toEqual(['google', 'paper']);
    const paper = parseAccounts(JSON.stringify(list('paper')));
    expect(backupsOf(setBackup(paper, 'w1', 'google').wallets[0])).toEqual(['google', 'paper']);
  });

  it('refuses the same address twice and mismatched kinds', () => {
    const s = withPhrase();
    expect(() => addPrivateKeyWallet(s, { walletId: 'w2', address: A0, now: 2, newId: () => 'x' })).toThrow(
      new AccountsError('duplicate-address'),
    );
    expect(() => addAccount(s, { walletId: 'w1', index: null, address: A2, newId: () => 'x' })).toThrow(AccountsError);
    expect(() => addAccount(s, { walletId: 'nope', index: 2, address: A2, newId: () => 'x' })).toThrow(AccountsError);
    expect(() => addAccount(s, { walletId: 'w1', index: 2, address: '0x123', newId: () => 'x' })).toThrow(AccountsError);
  });

  it('renames, recolours and switches the active address', () => {
    let s = withPhrase();
    s = updateAccount(s, 'a2', { name: '  お店  ', icon: 'star', color: 'green' });
    expect(s.accounts[1]).toMatchObject({ name: 'お店', icon: 'star', color: 'green' });
    expect(() => updateAccount(s, 'a2', { name: '   ' })).toThrow(AccountsError);
    s = setActive(s, 'a2');
    expect(activeAccount(s)?.address).toBe(A1);
  });

  it('removes the wallet with its last address and reports it for the vault', () => {
    let s = withPhrase();
    s = setActive(s, 'a1');
    let r = removeAccount(s, 'a1');
    expect(r.removedWalletId).toBeNull();
    expect(activeAccount(r.state)?.id).toBe('a2');
    r = removeAccount(r.state, 'a2');
    expect(r.removedWalletId).toBe('w1');
    // To be erased from the vault, until that is done (C304).
    expect(r.state).toEqual({ ...EMPTY, erase: ['w1'] });
    expect(parseAccounts(JSON.stringify(r.state))).toEqual(r.state);
    expect(secretErased(r.state, 'w1')).toEqual(EMPTY);
  });

  it('survives damaged saved data', () => {
    expect(parseAccounts('{bad')).toEqual(EMPTY);
    const old = withPhrase();
    const legacy = { ...old, accounts: old.accounts.map((a) => ({ ...a, icon: 'circle', color: 'gray' })) };
    expect(parseAccounts(JSON.stringify(legacy)).accounts[0]).toMatchObject({ icon: 'user', color: 'blue' });
    const s = withPhrase();
    const broken = { ...s, accounts: [...s.accounts, { ...s.accounts[0], id: 'orphan', walletId: 'gone' }], activeId: 'orphan' };
    const loaded = parseAccounts(JSON.stringify(broken));
    expect(loaded.accounts.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(loaded.activeId).toBe('a1');
  });

  it('A4-J249: gives an address whose name is no text the name a new one gets, one that no other has', () => {
    const s = withPhrase();
    const named = (...names: unknown[]) => parseAccounts(JSON.stringify({ ...s, accounts: s.accounts.map((a, i) => ({ ...a, name: names[i] })) })).accounts.map((a) => a.name);
    expect(named(7, { a: 1 })).toEqual(['アドレス 1', 'アドレス 2']);
    expect(named(null, 'アドレス 1')).toEqual(['アドレス 2', 'アドレス 1']);
    expect(named(undefined, 'アドレス  １')).toEqual(['アドレス 2', 'アドレス  １']);
    // What is text is left as it is.
    expect(named('', '貯金')).toEqual(['', '貯金']);
  });

  it('A4-J249: opens whatever stands in one field: the start of the app, and starting over, never stop at the list', () => {
    const s = withPhrase();
    // The last one has no text of its own: what is read by the text it turns into throws.
    const odd: unknown[] = [undefined, null, 0, -1, 1.5, 7, '', 'x', '\u202E', true, [], ['x'], [s.accounts[0].address], {}, { a: 1 }, 1e300, { toString: 1, valueOf: 1 }];
    const opened = (state: unknown) => {
      const driver = memoryDriver();
      driver.set('accounts.v1', JSON.stringify(state));
      // Not saved again at load, as one that fails its check is not (store.ts).
      const store = createAccountsStore({ ...plainBase(driver), tampered: () => true });
      // What the start, Home and the wallets screen read of it.
      for (const x of store.get().wallets) expect(typeof x.id).toBe('string');
      for (const a of store.get().accounts) {
        expect([typeof a.id, typeof a.address, typeof a.name]).toEqual(['string', 'string', 'string']);
        expect(['number', 'object']).toContain(typeof addedAtOf(store.get(), a));
      }
      store.update(() => EMPTY);
      expect(store.get()).toEqual(EMPTY);
    };
    for (const v of odd) {
      for (const field of Object.keys(s)) opened({ ...s, [field]: v });
      for (const field of ['id', 'kind', 'backup', 'paper', 'createdAt', 'origin']) opened({ ...s, wallets: [{ ...s.wallets[0], [field]: v }] });
      for (const field of ['id', 'walletId', 'index', 'address', 'name', 'icon', 'color', 'authority', 'addedAt']) opened({ ...s, accounts: [{ ...s.accounts[0], [field]: v }, s.accounts[1]] });
      opened({ ...s, wallets: [v] });
      opened({ ...s, accounts: [v, s.accounts[0]] });
    }
  });

  it('A4-J249: an entry that is none is left out alone: the other wallets and addresses stay', () => {
    const s = withPhrase();
    const [first, second] = s.accounts;
    const kept = (accounts: unknown[], wallets: unknown[] = s.wallets) => {
      const read = parseAccounts(JSON.stringify({ ...s, wallets, accounts }));
      return [read.wallets.map((w) => w.id), read.accounts.map((a) => a.address)];
    };
    const only = [[s.wallets[0].id], [second.address]];
    // viem's isAddress takes a list with an address in it for one: Home then threw at every start.
    for (const address of [[first.address], [[first.address]], { toString: 1, valueOf: 1 }, 5, null]) expect(kept([{ ...first, address }, second])).toEqual(only);
    for (const entry of [null, 'x', 7, [], { ...first, id: 7 }, { ...first, id: { toString: 1, valueOf: 1 } }]) expect(kept([entry, second])).toEqual(only);
    for (const entry of [null, 'x', 7, [], { ...s.wallets[0], id: ['w'] }]) expect(kept([second], [entry, ...s.wallets])).toEqual(only);
    // One id, one entry.
    expect(kept([second, { ...second, address: first.address }], [...s.wallets, ...s.wallets])).toEqual(only);
    expect(kept(s.accounts)).toEqual([[s.wallets[0].id], [first.address, second.address]]);
  });

  it('A4-J249: a place among the addresses that is no number counts for none: ＋ and 「正しいアドレスに戻す」 put them in order', () => {
    const s = withPhrase();
    const [first] = s.accounts;
    const read = (...index: unknown[]) =>
      parseAccounts(JSON.stringify({ ...s, accounts: index.map((at, i) => ({ ...first, id: `x${i}`, address: `0x${String(i + 1).padStart(40, '0')}`, index: at })) }));
    const odd: unknown[] = [{ toString: 1, valueOf: 1 }, {}, [1], 'x', '1', true, null];
    for (const a of odd) {
      for (const b of odd) {
        const three = read(a, b, 4);
        expect(three.accounts.map((x) => x.index)).toEqual([null, null, 4]);
        expect(usedIndexes(three, 'w1')).toEqual([4]);
      }
    }
    expect(usedIndexes(read(3, 0, 1), 'w1')).toEqual([0, 1, 3]);
  });

  it('A4-J249: a time that is no number is none', () => {
    const s = withPhrase();
    const time = (addedAt: unknown, createdAt: unknown) => addedAtOf({ ...s, wallets: [{ ...s.wallets[0], createdAt: createdAt as number }] }, { ...s.accounts[0], addedAt: addedAt as number });
    expect(time(5, 9)).toBe(5);
    expect(time({ toString: 1, valueOf: 1 }, 9)).toBe(9);
    expect(time(undefined, { toString: 1, valueOf: 1 })).toBeNull();
    expect(time('5', '9')).toBeNull();
  });

  it('persists through the store and notifies listeners', () => {
    const driver = memoryDriver();
    const store = createAccountsStore(plainBase(driver));
    const seen: number[] = [];
    store.subscribe(() => seen.push(store.get().accounts.length));
    store.update(() => withPhrase());
    expect(seen).toEqual([2]);
    expect(createAccountsStore(plainBase(driver)).get().accounts).toHaveLength(2);
  });
});

describe('authority: the old key or a hash-based key', () => {
  const KEY = `0x${'ab'.repeat(32)}`;
  const hashBased = (walletId: string, number = 0): Authority => ({
    kind: 'hashBased',
    source: { walletId, number, keyType: 'SLH-DSA-SHA2-128s', derivation: 'HBKD/v1' },
    publicKey: KEY,
    since: 5,
  });

  it('every address starts on its old key, and saved data from before has no note', () => {
    const s = withPhrase();
    expect(s.accounts.every((a) => authorityOf(a).kind === 'legacy')).toBe(true);
    expect(s.accounts.every((a) => !('authority' in a))).toBe(true);
    const reloaded = parseAccounts(JSON.stringify(s));
    expect(reloaded).toEqual(s);
  });

  it('notes the new key with where it comes from, and keeps it through a save', () => {
    const s0 = withPhrase();
    const id = s0.accounts[1].id;
    const s = setAuthority(s0, id, hashBased('w1', 3));
    expect(authorityOf(s.accounts[1])).toEqual(hashBased('w1', 3));
    expect(authorityOf(s.accounts[0]).kind).toBe('legacy');
    expect(numbersInUse(s, 'w1', 'SLH-DSA-SHA2-128s')).toEqual([{ number: 3, address: s.accounts[1].address }]);
    expect(numbersInUse(s, 'w1', 'SLH-DSA-SHAKE-128s')).toEqual([]);
    expect(parseAccounts(JSON.stringify(s))).toEqual(s);
    // Going back to the old key takes the note away again.
    expect('authority' in setAuthority(s, id, { kind: 'legacy' }).accounts[1]).toBe(false);
  });

  it('refuses a key from a phrase that is not in the wallet, from a private key, or a malformed note', () => {
    const s = addPrivateKeyWallet(withPhrase(), { walletId: 'w2', address: A2, now: 1, newId: () => 'imported' });
    const id = s.accounts[0].id;
    expect(() => setAuthority(s, id, hashBased('nope'))).toThrow(AccountsError);
    expect(() => setAuthority(s, id, hashBased('w2'))).toThrow(AccountsError);
    expect(() => setAuthority(s, id, { ...hashBased('w1'), publicKey: 'ab' } as Authority)).toThrow(AccountsError);
    expect(() => setAuthority(s, id, hashBased('w1', -1))).toThrow(AccountsError);
    expect(() => setAuthority(s, 'nope', hashBased('w1'))).toThrow(AccountsError);
  });

  it('an imported private key can take a key from a phrase, and that phrase then stays', () => {
    const s0 = addPrivateKeyWallet(withPhrase(), { walletId: 'w2', address: A2, now: 1, newId: () => 'imported' });
    const imported = s0.accounts.find((a) => a.walletId === 'w2')!;
    let s = setAuthority(s0, imported.id, hashBased('w1', 0));
    for (const a of s.accounts.filter((x) => x.walletId === 'w1')) {
      const r = removeAccount(s, a.id);
      expect(r.removedWalletId).toBeNull();
      s = r.state;
    }
    expect(s.wallets.map((w) => w.id).sort()).toEqual(['w1', 'w2']);
    // Once that address is gone too, nothing needs the phrase and it goes.
    const last = removeAccount(s, imported.id);
    expect(last.state.accounts).toEqual([]);
    expect(last.removedWalletId).toBe('w2');
  });

  it('drops a damaged note on load instead of the address', () => {
    const s = setAuthority(withPhrase(), withPhrase().accounts[0].id, hashBased('w1'));
    const damaged = JSON.parse(JSON.stringify(s)) as typeof s;
    (damaged.accounts[0].authority as { source: { number: unknown } }).source.number = 'three';
    const loaded = parseAccounts(JSON.stringify(damaged));
    expect(loaded.accounts).toHaveLength(s.accounts.length);
    expect(authorityOf(loaded.accounts[0]).kind).toBe('legacy');
  });
});

describe('how and when an address came (audit R2-L8)', () => {
  const ids = () => {
    let n = 0;
    return () => `id${++n}`;
  };
  // Public development addresses (Hardhat/Foundry), no real funds.
  const A = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as const;
  const B = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

  it('keeps how each wallet came, and when each address was added', () => {
    const newId = ids();
    let s = addMnemonicWallet(EMPTY, { walletId: 'w1', backup: 'none', picks: [{ index: 0, address: A }], now: 100, newId });
    s = addPrivateKeyWallet(s, { walletId: 'w2', address: B, now: 200, newId });
    expect(s.wallets.map(originOf)).toEqual(['created', 'key']);
    expect(s.accounts.map((a) => addedAtOf(s, a))).toEqual([100, 200]);
    expect(s.accounts.map((a) => keyImported(s, a))).toEqual([false, true]);
    expect(originOf({ kind: 'mnemonic', backup: 'imported' })).toBe('words');
    expect(addMnemonicWallet(EMPTY, { walletId: 'w3', backup: 'imported', picks: [{ index: 0, address: A }], now: 1, newId }).wallets[0].origin).toBe('words');
  });

  it('for what was saved before: as near as the kind and the backup tell, and the wallet\'s time', () => {
    const s: AccountsState = { wallets: [{ id: 'w', kind: 'mnemonic', backup: 'paper', createdAt: 50 }], accounts: [{ id: 'a', walletId: 'w', index: 0, address: A, name: 'x', icon: 'user', color: 'blue' }], activeId: 'a' };
    expect(originOf(s.wallets[0])).toBe('created');
    expect(addedAtOf(s, s.accounts[0])).toBe(50);
  });
});

describe('putting right an address that failed its check (audit L31)', () => {
  it('takes the address the secret gives, at the index given', () => {
    const s = setActive(withPhrase(), 'a1');
    const planted = { ...s, accounts: s.accounts.map((a) => (a.id === 'a1' ? { ...a, address: A2 as typeof a.address } : a)) };
    const r = repairAccount(planted, 'a1', { address: A0, index: 0 });
    expect(r.outcome).toBe('fixed');
    expect(r.state.accounts.map((a) => [a.id, a.address, a.index])).toEqual([
      ['a1', A0, 0],
      ['a2', A1, 1],
    ]);
    expect(r.state.wallets).toEqual(s.wallets);
    expect(r.state.activeId).toBe('a1');
  });

  it('an address already in the list, or none to take, only lets the entry go; the wallet always stays', () => {
    const s = setActive(withPhrase(), 'a1');
    let r = repairAccount(s, 'a1', { address: A1, index: 1 });
    expect(r.outcome).toBe('removed');
    expect(r.state.accounts.map((a) => a.id)).toEqual(['a2']);
    expect(r.state.activeId).toBe('a2');
    expect(r.state.wallets).toEqual(s.wallets);
    r = repairAccount(r.state, 'a2', null);
    expect(r.outcome).toBe('removed');
    expect(r.state.accounts).toEqual([]);
    expect(r.state.wallets).toEqual(s.wallets);
  });
});
