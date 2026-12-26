import { createJsonStore } from '@/store/jsonStore';
import { memoryDriver, type KeyValueDriver } from '@/store/settings/drivers';

import { addAccount, addMnemonicWallet, AccountsError, EMPTY, nameTaken, parseAccounts, updateAccount, uniqueNames, type AccountsState } from '../accounts';
import { longAddress, groupedAddress, midAddress } from '../addressText';
import { createAccountsStore } from '../store';

/** The list kept as plain JSON (the app signs it: wallet/protectedStores). */
const plainBase = (driver: KeyValueDriver) => ({ ...createJsonStore(driver, 'accounts.v1', parseAccounts), tampered: () => false });

// Audit R2-M3: someone with the unlocked phone for a moment adds their own key with the same name, picture and
// colour as the owner's account and puts it in use; the receive screen showed 0x + 4 … 4 only, which a PC
// matches in seconds. Now names differ, and the address is shown with 8 + 8 characters.

// Public development addresses (Hardhat/Foundry), no real funds.
const A0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const A1 = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const A2 = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

function ids() {
  let n = 0;
  return () => `id${++n}`;
}

function twoAccounts(): AccountsState {
  return addMnemonicWallet(EMPTY, { walletId: 'w1', backup: 'none', picks: [{ index: 0, address: A0 }, { index: 1, address: A1 }], now: 0, newId: ids() });
}

describe('names', () => {
  it('a second account cannot take a name another has', () => {
    const s = updateAccount(twoAccounts(), 'id1', { name: '貯金' });
    expect(() => updateAccount(s, 'id2', { name: '貯金' })).toThrow(new AccountsError('same-name'));
    expect(() => updateAccount(s, 'id2', { name: ' 貯金 ' })).toThrow(new AccountsError('same-name'));
    expect(nameTaken(s, 'id2', ' 貯金')).toBe(true);
    // Keeping one's own name is not taking another's.
    expect(updateAccount(s, 'id1', { name: '貯金' }).accounts[0].name).toBe('貯金');
    expect(nameTaken(s, 'id1', '貯金')).toBe(false);
  });

  it('a name that only looks the same is the same: unseen characters are refused, wide forms are one', () => {
    const s = updateAccount(twoAccounts(), 'id1', { name: 'Savings' });
    expect(() => updateAccount(s, 'id2', { name: 'Savings\u200b' })).toThrow(new AccountsError('bad-input'));
    expect(() => updateAccount(s, 'id2', { name: 'Sav\u202eings' })).toThrow(new AccountsError('bad-input'));
    expect(() => updateAccount(s, 'id2', { name: 'Ｓａｖｉｎｇｓ' })).toThrow(new AccountsError('same-name'));
    expect(() => updateAccount(s, 'id2', { name: 'Savings\nx' })).toThrow(new AccountsError('bad-input'));
  });

  it('a character drawn as nothing that Unicode keeps unassigned is refused like the other unseen ones (audit A2-L1; A2-L67, round 6)', () => {
    // U+FFF0–FFF8, U+E0080–E00FF and U+E01F0–E0FFF: no keyboard types them; hasHiddenCharacters (shared with recipes) counts them.
    const s = updateAccount(twoAccounts(), 'id1', { name: 'Savings' });
    for (const c of [0xfff0, 0xfff8, 0xe0080, 0xe00ff, 0xe01f0, 0xe0fff]) {
      const x = String.fromCodePoint(c);
      expect(() => updateAccount(s, 'id2', { name: `Sav${x}ings` })).toThrow(new AccountsError('bad-input'));
      expect(() => updateAccount(s, 'id2', { name: `貯${x}金` })).toThrow(new AccountsError('bad-input'));
    }
    // A kanji with its variation selector (VS17 and on) and an emoji with VS16 are names as before.
    const kanji = `${String.fromCodePoint(0x8fbb)}${String.fromCodePoint(0xe0100)}さん`;
    const emoji = `貯金 ${String.fromCodePoint(0x2764, 0xfe0f)}`;
    expect(updateAccount(s, 'id2', { name: kanji }).accounts[1].name).toBe(kanji);
    expect(updateAccount(s, 'id2', { name: emoji }).accounts[1].name).toBe(emoji);
  });

  it('the name an account is given at first is never one already taken', () => {
    let s = updateAccount(twoAccounts(), 'id1', { name: 'アドレス 3' });
    s = addAccount(s, { walletId: 'w1', index: 2, address: A2, newId: () => 'id3' });
    expect(s.accounts.map((a) => a.name)).toEqual(['アドレス 3', 'アドレス 2', 'アドレス 4']);
  });

  it('two with one name from before: the later one gets a number, once, and the owner is told', () => {
    const base = twoAccounts();
    const dup: AccountsState = { ...base, accounts: base.accounts.map((a) => ({ ...a, name: '貯金' })) };
    const r = uniqueNames(dup);
    expect(r.state.accounts.map((a) => a.name)).toEqual(['貯金', '貯金 2']);
    expect(r.renamed).toBe('貯金 2');
    expect(uniqueNames(r.state).renamed).toBeNull();

    const driver = memoryDriver();
    driver.set('accounts.v1', JSON.stringify(dup));
    const store = createAccountsStore(plainBase(driver));
    expect(store.get().accounts.map((a) => a.name)).toEqual(['貯金', '貯金 2']);
    expect(JSON.parse(driver.get('accounts.v1') ?? '{}').accounts[1].name).toBe('貯金 2');
    expect(store.takeRenamed()).toBe('貯金 2');
    expect(store.takeRenamed()).toBeNull();
  });

  it('a long name keeps within 24 characters when numbered', () => {
    const base = twoAccounts();
    const long = 'あ'.repeat(24);
    const r = uniqueNames({ ...base, accounts: base.accounts.map((a) => ({ ...a, name: long })) });
    expect(Array.from(r.state.accounts[1].name)).toHaveLength(24);
    expect(r.state.accounts[1].name.endsWith(' 2')).toBe(true);
  });
});

describe('how an own address is written', () => {
  it('8 + 8 characters in groups of four; all of it on a tap', () => {
    expect(longAddress(A0)).toBe('0xf39F d6e5 … fFb9 2266');
    expect(groupedAddress(A0)).toBe('0xf39F d6e5 1aad 88F6 F4ce 6aB8 8272 79cf fFb9 2266');
    expect(midAddress(A0)).toBe('0xf39Fd6e5…fFb92266');
  });
});
