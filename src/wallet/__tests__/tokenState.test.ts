import { majorTokens } from '@/core/tokens/majorList';
import { customToken, findToken } from '@/core/tokens/registry';

import { clearGrants, grant, NotAuthorized } from '../authGate';

import {
  allTokens,
  checkSendTo,
  everyToken,
  findAnyToken,
  getTokenStore,
  NO_TOKEN_PREFS,
  rememberTokenName,
  removedTokens,
  removeToken,
  restoreToken,
  changesTokenNotes,
  saveTokenOwn,
  setTokenShown,
  shownTokens,
} from '../tokenState';

jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});

// A public development address (Hardhat/Foundry), no real funds.
const ADDED = customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'TUSD', 18);
const symbols = () => allTokens('ethereum').map((t) => t.symbol);

const mockFound: { site: string | null } = { site: null };
jest.mock('../tokenSiteState', () => ({ foundTokenSite: () => mockFound.site }));

beforeEach(() => {
  getTokenStore().update(() => NO_TOKEN_PREFS);
  clearGrants();
  mockFound.site = null;
});

describe("the owner's token list", () => {
  it('starts as the listed currencies', () => {
    expect(symbols()).toEqual(['JPYC', 'COINU', 'ETH']);
    expect(removedTokens('ethereum')).toEqual([]);
  });

  it('takes a listed currency off the list, and puts it back as the app has it', () => {
    saveTokenOwn('ethereum:JPYC', { mark: '円', hue: 140 });
    setTokenShown('ethereum:JPYC', false);
    removeToken('ethereum:JPYC');
    expect(symbols()).toEqual(['COINU', 'ETH']);
    expect(shownTokens('ethereum').map((t) => t.symbol)).toEqual(['COINU', 'ETH']);
    expect(removedTokens('ethereum')).toEqual([findToken('ethereum:JPYC')]);
    // Only on this network's list.
    expect(allTokens('polygon').map((t) => t.symbol)).toEqual(['JPYC', 'POL']);
    // What was recorded with it still has its name.
    expect(findAnyToken('ethereum:JPYC')).toEqual(findToken('ethereum:JPYC'));

    restoreToken('ethereum:JPYC');
    expect(symbols()).toEqual(['JPYC', 'COINU', 'ETH']);
    expect(allTokens('ethereum')[0]).toEqual(findToken('ethereum:JPYC'));
    expect(shownTokens('ethereum').map((t) => t.symbol)).toEqual(['JPYC', 'COINU', 'ETH']);
    expect(removedTokens('ethereum')).toEqual([]);
  });

  it("never takes off a network's own currency, nor changes it", () => {
    removeToken('ethereum:ETH');
    saveTokenOwn('ethereum:ETH', { mark: 'E', hue: 10, memo: 'x' });
    expect(symbols()).toEqual(['JPYC', 'COINU', 'ETH']);
    expect(findAnyToken('ethereum:ETH')).toEqual(findToken('ethereum:ETH'));
    expect(getTokenStore().get()).toEqual(NO_TOKEN_PREFS);
  });

  it('never shows a listed currency twice: one added by hand while it was off the list stays out', () => {
    const jpyc = findToken('ethereum:JPYC')!;
    removeToken(jpyc.id);
    getTokenStore().update((p) => ({ ...p, custom: [customToken('ethereum', jpyc.address!, 'JPYC', 18)] }));
    expect(symbols()).toEqual(['COINU', 'ETH']);
    restoreToken(jpyc.id);
    expect(symbols()).toEqual(['JPYC', 'COINU', 'ETH']);
  });

  it("keeps the owner's look and notes for a listed currency, and only what differs from the app's own", () => {
    grant('token.note');
    saveTokenOwn('ethereum:JPYC', { mark: '円', hue: 140, url: 'example.com', memo: ' 円のお金 ' });
    expect(allTokens('ethereum')[0]).toMatchObject({ id: 'ethereum:JPYC', mark: '円', hue: 140, url: 'https://example.com', memo: '円のお金' });
    expect(findAnyToken('ethereum:JPYC')).toMatchObject({ mark: '円', hue: 140 });
    // The same currency on another network is another token.
    expect(allTokens('polygon')[0]).toEqual(findToken('polygon:JPYC'));

    // Back to the app's own letter and colour: only the note is left.
    grant('token.note');
    saveTokenOwn('ethereum:JPYC', { mark: '', memo: '円のお金' });
    expect(getTokenStore().get().looks).toEqual({ 'ethereum:JPYC': { memo: '円のお金' } });
    expect(allTokens('ethereum')[0]).toEqual({ ...findToken('ethereum:JPYC'), memo: '円のお金' });
    grant('token.note');
    saveTokenOwn('ethereum:JPYC', {});
    expect(getTokenStore().get().looks).toEqual({});
    expect(allTokens('ethereum')[0]).toEqual(findToken('ethereum:JPYC'));
  });

  it('lets COINU go by its letter instead of its logo', () => {
    saveTokenOwn('ethereum:COINU', { noImage: true });
    expect(allTokens('ethereum')[1]).toMatchObject({ id: 'ethereum:COINU', mark: 'C', noImage: true });
  });

  it('learns the name of a token added before names were kept, once', () => {
    getTokenStore().update((p) => ({ ...p, custom: [{ ...ADDED, memo: 'True USD' }] }));
    rememberTokenName(ADDED.id, ' True USD ');
    // The note only repeated the name: it is dropped, and the name stands in.
    const named = findAnyToken(ADDED.id)!;
    expect(named.name).toBe('True USD');
    expect('memo' in named).toBe(false);
    rememberTokenName(ADDED.id, 'Other');
    expect(findAnyToken(ADDED.id)?.name).toBe('True USD');
    // Not for a listed currency, nor a token that is not on the list.
    rememberTokenName('ethereum:JPYC', 'Fake');
    rememberTokenName('ethereum:0x0000000000000000000000000000000000000001', 'Ghost');
    expect(findAnyToken('ethereum:JPYC')?.name).toBe('JPY Coin');
    expect(getTokenStore().get().custom).toHaveLength(1);
  });

  it('marks such a token at once when the name it learns reads as a listed currency (audit A2-L1)', () => {
    // A synthetic contract address: no real funds.
    const nameless = customToken('ethereum', '0x00000000000000000000000000000000000000cc', 'XYZ', 18, { memo: 'もらった' });
    getTokenStore().update((p) => ({ ...p, custom: [nameless] }));
    rememberTokenName(nameless.id, `JPY${String.fromCodePoint(0xe0100)} Coin`);
    expect(findAnyToken(nameless.id)).toMatchObject({ symbol: 'XYZ', name: 'JPY Coin', imitates: 'JPYC', note: '偽物の可能性', memo: 'もらった' });
  });

  it("marks it too when the name it learns is one of the app's lines (audit A2-L40)", () => {
    // A synthetic contract address: no real funds.
    const nameless = customToken('ethereum', '0x00000000000000000000000000000000000000c1', 'JPY', 18);
    getTokenStore().update((p) => ({ ...p, custom: [nameless] }));
    rememberTokenName(nameless.id, '日本円のステーブルコイン');
    expect(findAnyToken(nameless.id)).toMatchObject({ symbol: 'JPY', name: '日本円のステーブルコイン', imitates: 'JPYC', note: '偽物の可能性' });
  });

  it('changes and forgets a token the owner added', () => {
    getTokenStore().update((p) => ({ ...p, custom: [ADDED] }));
    grant('token.note');
    saveTokenOwn(ADDED.id, { mark: '犬', hue: 44, url: 'https://example.com/t', memo: 'ためし' });
    expect(findAnyToken(ADDED.id)).toMatchObject({ mark: '犬', hue: 44, url: 'https://example.com/t', memo: 'ためし' });
    setTokenShown(ADDED.id, false);
    removeToken(ADDED.id);
    expect(symbols()).toEqual(['JPYC', 'COINU', 'ETH']);
    expect(findAnyToken(ADDED.id)).toBeUndefined();
    expect(getTokenStore().get()).toEqual(NO_TOKEN_PREFS);
  });
});

describe("a token's URL and note need パスワード認証 (D137, audit A2-L41)", () => {
  it('a new note or URL for JPYC without the leave: refused, nothing kept', () => {
    expect(() => saveTokenOwn('ethereum:JPYC', { memo: '公式の受け取り口' })).toThrow(NotAuthorized);
    expect(() => saveTokenOwn('ethereum:COINU', { url: 'https://coinu.example' })).toThrow(NotAuthorized);
    expect(getTokenStore().get()).toEqual(NO_TOKEN_PREFS);
  });

  it('for a token the owner added too, and taking a note or a URL away', () => {
    getTokenStore().update((p) => ({ ...p, custom: [customToken('ethereum', ADDED.address!, 'TUSD', 18, { url: 'https://a.example', memo: 'メモ' })] }));
    expect(() => saveTokenOwn(ADDED.id, { url: 'https://a.example', memo: 'ちがうメモ' })).toThrow(NotAuthorized);
    expect(() => saveTokenOwn(ADDED.id, { memo: 'メモ' })).toThrow(NotAuthorized);
    expect(() => saveTokenOwn(ADDED.id, { url: 'https://a.example' })).toThrow(NotAuthorized);
    expect(findAnyToken(ADDED.id)).toMatchObject({ url: 'https://a.example', memo: 'メモ' });
    // The leave is used up by one save.
    grant('token.note');
    saveTokenOwn(ADDED.id, { url: 'https://a.example', memo: 'ちがうメモ' });
    expect(() => saveTokenOwn(ADDED.id, { url: 'https://b.example', memo: 'ちがうメモ' })).toThrow(NotAuthorized);
  });

  it('the letter, colour or picture alone, or the same URL and note again: not asked', () => {
    getTokenStore().update((p) => ({ ...p, custom: [customToken('ethereum', ADDED.address!, 'TUSD', 18, { url: 'https://a.example', memo: 'メモ' })] }));
    saveTokenOwn(ADDED.id, { mark: '犬', hue: 44, noImage: true, url: 'https://a.example', memo: 'メモ' });
    expect(findAnyToken(ADDED.id)).toMatchObject({ mark: '犬', hue: 44 });
    saveTokenOwn('ethereum:JPYC', { mark: '円', hue: 140 });
    // The note written as its name is no note, as it is kept.
    saveTokenOwn('ethereum:COINU', { memo: 'コイヌ' });
    expect(changesTokenNotes('ethereum:JPYC', { mark: '円', memo: 'JPY Coin' })).toBe(false);
  });

  it("the URL the public list gave, taken as it was for a token with none: not asked; another one is", () => {
    getTokenStore().update((p) => ({ ...p, custom: [ADDED] }));
    mockFound.site = 'https://tusd.example';
    saveTokenOwn(ADDED.id, { url: 'https://tusd.example' });
    expect(findAnyToken(ADDED.id)).toMatchObject({ url: 'https://tusd.example' });
    getTokenStore().update((p) => ({ ...p, custom: [ADDED] }));
    expect(() => saveTokenOwn(ADDED.id, { url: 'https://other.example' })).toThrow(NotAuthorized);
    // With a note as well: asked.
    expect(changesTokenNotes(ADDED.id, { url: 'https://tusd.example', memo: 'わたしの' })).toBe(true);
  });
});

describe('checkSendTo: the contract of a token the app knows of is never a recipient (audit A4-L49)', () => {
  const refused = { ok: false, reason: 'token-contract' };

  it.each(['ethereum', 'polygon', 'base', 'custom:42161'] as const)('every major token of %s, added or not', (network) => {
    const majors = majorTokens(network);
    expect(majors.length).toBeGreaterThan(0);
    for (const m of majors) expect(checkSendTo(network, m.address.toLowerCase())).toEqual(refused);
  });

  it('the token a request asked for, on its own network (audit A2-I11)', () => {
    getTokenStore().update(() => NO_TOKEN_PREFS);
    expect(checkSendTo('ethereum', ADDED.address!, { asked: ADDED })).toEqual(refused);
    expect(checkSendTo('base', ADDED.address!, { asked: ADDED }).ok).toBe(true);
    expect(checkSendTo('ethereum', ADDED.address!).ok).toBe(true);
  });

  it("a major token is still not one the owner has (Home and the picker offer it): everyToken is as it was", () => {
    const have = new Set(everyToken('ethereum').map((x) => x.address?.toLowerCase()));
    expect(majorTokens('ethereum').filter((m) => have.has(m.address.toLowerCase()))).toEqual([]);
  });
});
