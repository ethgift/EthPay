/**
 * L10 (docs/security/AUDIT_2026-12-09.md): a scanned or pasted payment request whose
 * mixed-case address has a wrong EIP-55 checksum is refused, with the same message
 * as any other request EthPay cannot read, and nothing is put into the send draft.
 */
import { majorTokens } from '@/core/tokens/majorList';
import { customToken, findToken } from '@/core/tokens/registry';
import { getSettingsStore } from '@/store/settings';

import { applyPaymentText, type SwitchQuestion } from '../applyPayment';
import { sendDraft } from '../sendDraft';
import { getTokenStore, NO_TOKEN_PREFS, removeToken, setTokenShown } from '../tokenState';

// Public development address (Hardhat/Foundry), no real funds.
const TO = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
/** What contracts the app does not know say of themselves, by address (lower case). */
const mockInfo: Record<string, { address: string; name: string; symbol: string; decimals: number }> = {};
jest.mock('@/core/tokens/info', () => ({ readTokenInfo: async (_client: unknown, address: string) => mockInfo[address.toLowerCase()] ?? null }));
const BAD_TO = TO.replace('C51812', 'c51812');

/** The owner's answer to the network question, and what was asked. */
const asked: SwitchQuestion[] = [];
let answer = false;
const askSwitch = async (q: SwitchQuestion) => {
  asked.push(q);
  return answer;
};
const apply = (text: string, self?: `0x${string}`) => applyPaymentText(text, { self, askSwitch });

beforeEach(() => {
  sendDraft.reset();
  getSettingsStore().set('network', 'ethereum');
  asked.length = 0;
  answer = false;
});

describe('applyPaymentText and the address checksum (L10)', () => {
  it('refuses a wrong checksum like an unreadable request, and leaves the draft empty', async () => {
    const unreadable = await apply('ethereum:0x123');
    expect(unreadable.ok).toBe(false);
    for (const text of [BAD_TO, `ethereum:${BAD_TO}`, `ethereum:${BAD_TO}?value=1000`]) {
      expect(await apply(text)).toEqual(unreadable);
    }
    expect(sendDraft.get().to).toBeNull();
  });

  it('takes all lower case and a right checksum, as before', async () => {
    expect(await apply(`ethereum:${TO.toLowerCase()}?value=1000`)).toEqual({ ok: true });
    expect(sendDraft.get()).toMatchObject({ to: TO, amount: 1000n, requested: true });
    sendDraft.reset();
    expect((await apply(TO)).ok).toBe(true);
    expect(sendDraft.get().to).toBe(TO);
  });
});

it('a yes to another network that cannot be kept, on a phone with no room: it says why, and nothing is begun (audit A4-J221)', async () => {
  answer = true;
  const store = getSettingsStore();
  const write = store.set;
  store.set = () => {
    throw new Error('Error code 13: database or disk is full');
  };
  const said = await apply(`ethereum:${TO}@137?value=1000`);
  store.set = write;
  expect(asked).toHaveLength(1);
  expect(said).toEqual({ ok: false, message: '空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。' });
  expect(sendDraft.get().to).toBeNull();
});

describe('applyPaymentText never sends to the payer or to a token contract (audit L10)', () => {
  // Public development addresses (Hardhat/Foundry), no real funds.
  const ME = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

  beforeEach(() => getTokenStore().update(() => NO_TOKEN_PREFS));

  it("refuses a request to the account that pays, and says it is one's own", async () => {
    expect(await apply(`ethereum:${ME}?value=1000`, ME)).toEqual({ ok: false, message: '自分のアドレスです' });
    expect((await apply(ME.toLowerCase(), ME)).ok).toBe(false);
    expect(sendDraft.get().to).toBeNull();
  });

  it.each([
    ['shown', () => {}],
    ['hidden', () => setTokenShown('ethereum:JPYC', false)],
    ['taken off the list', () => removeToken('ethereum:JPYC')],
  ])("refuses a token's own contract as the recipient when the token is %s", async (_label, arrange) => {
    arrange();
    const jpyc = findToken('ethereum:JPYC')!.address!;
    expect(await apply(`ethereum:${jpyc}?value=1000`, ME)).toEqual({ ok: false, message: '通貨そのもののアドレスです。送り先ではありません' });
    const coinu = findToken('ethereum:COINU')!.address!;
    expect((await apply(`ethereum:${coinu}/transfer?address=${jpyc}&uint256=1`, ME)).ok).toBe(false);
    // A major token the owner did not add (audit A4-L49): USDC.
    expect((await apply(`ethereum:${coinu}/transfer?address=0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48&uint256=1`, ME)).ok).toBe(false);
    expect(sendDraft.get().to).toBeNull();
  });
});

describe('the currency a request opens in is never changed silently (D127)', () => {
  it('an amount it brings is not the 「100%」 chosen before it (audit A4-I185)', async () => {
    sendDraft.set({ tokenId: 'ethereum:ETH', amount: 5n, all: true });
    expect((await apply(`ethereum:${TO}?value=1000`)).ok).toBe(true);
    expect(sendDraft.get()).toMatchObject({ amount: 1000n, requested: true });
    expect(sendDraft.get().all).toBeUndefined();
  });

  it('read again after going back, it is still said to have changed from the one the send was begun in (audit A4-L56)', async () => {
    getTokenStore().update(() => NO_TOKEN_PREFS);
    sendDraft.set({ tokenId: 'ethereum:COINU' });
    const changed = { tokenId: 'ethereum:ETH', switched: { from: 'ethereum:COINU', to: 'ethereum:ETH' } };
    await apply(TO);
    expect(sendDraft.get()).toMatchObject(changed);
    await apply(TO);
    expect(sendDraft.get()).toMatchObject(changed);
    // Asked for in the one it was begun in: nothing has changed after all.
    await apply(`ethereum:${findToken('ethereum:COINU')!.address}/transfer?address=${TO}&uint256=1`);
    expect(sendDraft.get()).toMatchObject({ tokenId: 'ethereum:COINU', switched: undefined });
  });
});

// Audit A4-J199: 「通貨が JPYC から JPYC に変わりました」 after the owner had just agreed to the other network.
describe('the same currency on another network is no other currency (audit A4-J199)', () => {
  const JPYC = findToken('polygon:JPYC')!.address!;
  const onPolygon = (token: string) => `ethereum:${token}@137/transfer?address=${TO}&uint256=1000`;
  beforeEach(() => {
    getTokenStore().update(() => NO_TOKEN_PREFS);
    answer = true;
  });

  it('JPYC to JPYC, ETH to ETH: nothing more is said', async () => {
    sendDraft.set({ tokenId: 'ethereum:JPYC' });
    expect((await apply(onPolygon(JPYC))).ok).toBe(true);
    expect(sendDraft.get()).toMatchObject({ tokenId: 'polygon:JPYC', amount: 1000n });
    expect(sendDraft.get().switched).toBeUndefined();
    sendDraft.reset();
    getSettingsStore().set('network', 'ethereum');
    sendDraft.set({ tokenId: 'ethereum:ETH' });
    await apply(`ethereum:${TO}@8453?value=1000`);
    expect(sendDraft.get()).toMatchObject({ tokenId: 'base:ETH' });
    expect(sendDraft.get().switched).toBeUndefined();
  });

  it('another currency there is still said', async () => {
    sendDraft.set({ tokenId: 'ethereum:JPYC' });
    await apply(`ethereum:${TO}@8453?value=1000`);
    expect(sendDraft.get().switched).toEqual({ from: 'ethereum:JPYC', to: 'base:ETH' });
  });

  it('a token that only calls itself JPYC is another one', async () => {
    const FAKE = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
    mockInfo[FAKE.toLowerCase()] = { address: FAKE, name: 'JPY Coin', symbol: 'JPYC', decimals: 18 };
    sendDraft.set({ tokenId: 'ethereum:JPYC' });
    await apply(onPolygon(FAKE));
    expect(sendDraft.get().switched).toMatchObject({ from: 'ethereum:JPYC', to: `polygon:${FAKE.toLowerCase()}` });
    delete mockInfo[FAKE.toLowerCase()];
  });

  // Audit A4-J209: tokens the owner added from the list the app ships.
  describe('two tokens of the list the app ships (audit A4-J209)', () => {
    const listed = (network: 'ethereum' | 'polygon', symbol: string) => majorTokens(network).find((x) => x.symbol === symbol)!;
    /** As they are added: with what their contracts call themselves. */
    const add = (...list: ['ethereum' | 'polygon', string, string][]) => {
      const custom = list.map(([network, address, symbol]) => customToken(network, address as `0x${string}`, symbol, 18));
      getTokenStore().update(() => ({ ...NO_TOKEN_PREFS, custom }));
      return custom.map((x) => x.id);
    };

    it.each(['AAVE', 'WETH', 'LINK'])('%s to %s: nothing more is said', async (symbol) => {
      const [from, to] = [listed('ethereum', symbol).address, listed('polygon', symbol).address];
      const [a, b] = add(['ethereum', from, symbol], ['polygon', to, symbol]);
      sendDraft.set({ tokenId: a });
      expect((await apply(onPolygon(to))).ok).toBe(true);
      expect(sendDraft.get()).toMatchObject({ tokenId: b, amount: 1000n });
      expect(sendDraft.get().switched).toBeUndefined();
    });

    it('one whose address is not on that list is another one, whatever it calls itself', async () => {
      const real = listed('ethereum', 'AAVE').address;
      const [a, b] = add(['ethereum', real, 'AAVE'], ['polygon', TO.replace('7099', '7098').toLowerCase(), 'AAVE']);
      sendDraft.set({ tokenId: a });
      await apply(onPolygon(b.split(':')[1]));
      expect(sendDraft.get().switched).toEqual({ from: a, to: b });
    });

    it('nor one that the list calls something else (USDC.e, which calls itself USDC), nor two on one network', async () => {
      const [a, b] = add(['ethereum', listed('ethereum', 'USDC').address, 'USDC'], ['polygon', listed('polygon', 'USDC.e').address, 'USDC']);
      sendDraft.set({ tokenId: a });
      await apply(onPolygon(listed('polygon', 'USDC.e').address));
      expect(sendDraft.get().switched).toEqual({ from: a, to: b });
      // The list has two YLD on Ethereum.
      const [one, two] = majorTokens('ethereum').filter((x) => x.symbol === 'YLD');
      const [c, d] = add(['ethereum', one.address, 'YLD'], ['ethereum', two.address, 'YLD']);
      sendDraft.reset();
      getSettingsStore().set('network', 'ethereum');
      sendDraft.set({ tokenId: c });
      await apply(`ethereum:${two.address}@1/transfer?address=${TO}&uint256=1000`);
      expect(sendDraft.get().switched).toEqual({ from: c, to: d });
    });
  });
});

describe('a request for another network is asked about before anything changes (audit L29)', () => {
  const onBase = `ethereum:${TO}@8453?value=1000`;

  it('asks with the network the request wants and the one the wallet is on; やめる changes nothing', async () => {
    answer = false;
    expect(await apply(onBase)).toEqual({ ok: false });
    expect(asked.map((q) => [q.want.name, q.current.name])).toEqual([['Base', 'Ethereum']]);
    expect(getSettingsStore().get('network')).toBe('ethereum');
    expect(sendDraft.get()).toMatchObject({ to: null, tokenId: null, amount: null });
  });

  it('切り替えて支払う switches the network and fills in the payment, with nothing else to say', async () => {
    answer = true;
    expect(await apply(onBase)).toEqual({ ok: true });
    expect(getSettingsStore().get('network')).toBe('base');
    expect(sendDraft.get()).toMatchObject({ to: TO, tokenId: 'base:ETH', amount: 1000n, requested: true });
  });

  it('does not ask for the network the wallet is on, nor for a request that is refused anyway', async () => {
    expect((await apply(`ethereum:${TO}@1?value=1`)).ok).toBe(true);
    expect((await apply(`ethereum:${TO}@8453?value=1`, TO)).ok).toBe(false);
    expect((await apply(`ethereum:${TO}@99999999?value=1`)).ok).toBe(false);
    expect(asked).toEqual([]);
    expect(getSettingsStore().get('network')).toBe('ethereum');
  });
});

describe('the currency of a payment request is the one it asks for (audit M15)', () => {
  const SHOP = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
  const JPYC = findToken('ethereum:JPYC')!.address!;
  // A contract the app does not list (a public development address, no real funds).
  const OTHER = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

  beforeEach(() => {
    getTokenStore().update(() => NO_TOKEN_PREFS);
    for (const k of Object.keys(mockInfo)) delete mockInfo[k];
  });

  it('a hidden token: that token, with the amount in its own units, offered for this send without showing it again', async () => {
    setTokenShown('ethereum:JPYC', false);
    expect(await apply(`ethereum:${JPYC}@1/transfer?address=${SHOP}&uint256=1e18`)).toEqual({ ok: true });
    expect(sendDraft.get()).toMatchObject({ to: SHOP, tokenId: 'ethereum:JPYC', amount: 10n ** 18n, asked: { token: { id: 'ethereum:JPYC' }, registered: true } });
    expect(getTokenStore().get().hidden).toEqual(['ethereum:JPYC']);
  });

  it('a shown token needs nothing more', async () => {
    expect((await apply(`ethereum:${JPYC}/transfer?address=${SHOP}&uint256=1`)).ok).toBe(true);
    expect(sendDraft.get().asked).toBeUndefined();
  });

  it('a listed currency taken off the list: the app\'s own, not registered, and the list unchanged', async () => {
    removeToken('ethereum:JPYC');
    expect((await apply(`ethereum:${JPYC}/transfer?address=${SHOP}&uint256=1`)).ok).toBe(true);
    expect(sendDraft.get().asked).toMatchObject({ token: { id: 'ethereum:JPYC', symbol: 'JPYC' }, registered: false });
    expect(getTokenStore().get().removed).toEqual(['ethereum:JPYC']);
  });

  it('a token never registered: read from its contract, not added to the list, and no picture looked for', async () => {
    mockInfo[OTHER.toLowerCase()] = { address: OTHER, name: 'Shop Point', symbol: 'SPT', decimals: 6 };
    expect((await apply(`ethereum:${OTHER}/transfer?address=${SHOP}&uint256=2500000`)).ok).toBe(true);
    expect(sendDraft.get()).toMatchObject({
      tokenId: `ethereum:${OTHER.toLowerCase()}`,
      amount: 2_500_000n,
      asked: { token: { symbol: 'SPT', decimals: 6, address: OTHER, noImage: true }, registered: false },
    });
    expect(getTokenStore().get().custom).toEqual([]);
  });

  it('refused when its symbol and decimals cannot be read, or when the recipient is that token itself', async () => {
    expect(await apply(`ethereum:${OTHER}/transfer?address=${SHOP}&uint256=1`)).toEqual({ ok: false, message: 'この通貨にはまだ対応していません' });
    mockInfo[OTHER.toLowerCase()] = { address: OTHER, name: 'Shop Point', symbol: 'SPT', decimals: 6 };
    expect(await apply(`ethereum:${OTHER}/transfer?address=${OTHER}&uint256=1`)).toEqual({ ok: false, message: '通貨そのもののアドレスです。送り先ではありません' });
    expect(sendDraft.get().to).toBeNull();
  });
});
