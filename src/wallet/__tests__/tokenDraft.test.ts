import { customToken } from '@/core/tokens/registry';

import { tokenDraft } from '../tokenDraft';

// Public development addresses (Hardhat/Foundry), no real funds.
const A = customToken('local', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'AAA', 18);
const B = customToken('local', '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512', 'BBB', 18);

describe('the token being added', () => {
  beforeEach(() => tokenDraft.clear());

  it('keeps the amount typed when the same token is found again (back, then on)', () => {
    tokenDraft.set(A);
    tokenDraft.setAmountText('50');
    tokenDraft.set(A);
    expect(tokenDraft.get()).toEqual(A);
    expect(tokenDraft.amountText()).toBe('50');
  });

  it('keeps the letter and colour chosen when the same token is found again', () => {
    tokenDraft.set(A);
    tokenDraft.setLook({ mark: '犬', hue: 140 });
    tokenDraft.set(A);
    expect(tokenDraft.get()).toMatchObject({ id: A.id, mark: '犬', hue: 140 });
    tokenDraft.set(B);
    expect(tokenDraft.get()).toEqual(B);
  });

  it('keeps the address and the note as typed, and puts on the token only what can be kept', () => {
    tokenDraft.set(A);
    // Nothing typed yet: the fields are the app's to fill.
    expect(tokenDraft.extras()).toEqual({ url: null, memo: null });
    // What stands in the fields goes on the token, typed or found.
    tokenDraft.setExtras({ url: null, memo: null }, { url: 'https://found.example', memo: '追加したトークン' });
    expect(tokenDraft.get()).toMatchObject({ url: 'https://found.example' });
    expect('memo' in (tokenDraft.get() ?? {})).toBe(false);
    expect(tokenDraft.extras()).toEqual({ url: null, memo: null });

    tokenDraft.setExtras({ url: 'example.com', memo: ' メモ ' }, { url: 'example.com', memo: ' メモ ' });
    expect(tokenDraft.get()).toMatchObject({ url: 'https://example.com', memo: 'メモ' });
    expect(tokenDraft.extras()).toEqual({ url: 'example.com', memo: ' メモ ' });
    // Another look leaves them alone; the same token found again keeps them.
    tokenDraft.setLook({ mark: '犬' });
    tokenDraft.set(A);
    expect(tokenDraft.get()).toMatchObject({ mark: '犬', url: 'https://example.com', memo: 'メモ' });
    // An address that cannot be kept stays in the field, not on the token.
    tokenDraft.setExtras({ url: 'http://example.com', memo: '' }, { url: 'http://example.com', memo: '' });
    expect(tokenDraft.extras().url).toBe('http://example.com');
    expect('url' in (tokenDraft.get() ?? {})).toBe(false);
    expect('memo' in (tokenDraft.get() ?? {})).toBe(false);
    tokenDraft.set(B);
    expect(tokenDraft.extras()).toEqual({ url: null, memo: null });
  });

  it('starts another token from nothing', () => {
    tokenDraft.set(A);
    tokenDraft.setAmountText('50');
    tokenDraft.set(B);
    expect(tokenDraft.amountText()).toBe('');
  });

  it('holds nothing once cleared, and takes no amount without a token', () => {
    tokenDraft.setAmountText('50');
    expect(tokenDraft.get()).toBeNull();
    expect(tokenDraft.amountText()).toBe('');
    tokenDraft.set(A);
    tokenDraft.setAmountText('7');
    tokenDraft.clear();
    tokenDraft.set(A);
    expect(tokenDraft.amountText()).toBe('');
  });
});
