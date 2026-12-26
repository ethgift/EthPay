/**
 * What the request sheet says of the things a site asks to have signed (docs/security/fixes-2026-12-23/NOTES-x-sheet1.md):
 * - A4-L16: an order's warning does not send the owner to look for a price the sheet does not show.
 * - A4-I18: a text that does not fit its box says that there is more of it.
 * - A4-I22: a sign-in whose URI goes elsewhere names where it goes, not the page's own site.
 * - A4-I25: a site's own words are not put into the title, nor spread over the rows.
 * - A4-I27, A4-I28: until when a signature can be used and when the allowance ends are two rows, and the line on an
 *   allowance past the owner's amount says 「取り消すまで」 only of one that has no end.
 * - A4-I29: くわしく見る shows what is signed when the app does not read it.
 * - A4-I45: who gets every NFT of a collection is not named as if something were sent to them.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeMessage, decodeTransaction, decodeTypedData, PERMIT2, type Decoded } from '@/core/decode/decode';
import type { SiteRequestRaw } from '@/core/extensions/sigCheck';
import { setLanguage } from '@/i18n';
import { formatDateTime } from '@/i18n/dates';
import { renderWithTheme } from '@/test/render';

import { RequestSheet, type SheetRequest } from '../RequestSheet';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [{ id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 }],
}));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({ readContract: () => new Promise(() => {}) }), getHistoryStore: () => ({ get: () => [] }) }));
jest.mock('@/wallet/opinions', () => ({ publicOpinions: () => [] }));

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const SPENDER = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const HOST = 'evil.example';

const sign = (decoded: Decoded, raw?: SiteRequestRaw): SheetRequest => ({ kind: 'sign', host: HOST, decoded, isTransaction: false, fee: null, feeSymbol: 'ETH', self: ME, ...(raw ? { raw } : null) });
const show = async (r: SheetRequest) => await renderWithTheme(<RequestSheet request={r} requestKey={1} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} connected />);
/** The sheet for typed data, as the browser opens it: read by the app, with the site's own text beside it. */
const typed = async (v: unknown) => {
  const decoded = decodeTypedData(v as never, { self: ME });
  await show(sign(decoded, { method: 'eth_signTypedData', typedData: JSON.stringify(v) }));
  return decoded;
};

const u = (name: string) => ({ name, type: 'uint256' });
const a = (name: string) => ({ name, type: 'address' });

describe('A4-L16: an order\'s warning says that the price cannot be read, and does not ask to check it', () => {
  const order = (primaryType: string, fields: { name: string; type: string }[], message: Record<string, unknown>) => ({
    types: { [primaryType]: fields },
    primaryType,
    domain: { name: 'Seaport', version: '1.6', chainId: 1, verifyingContract: '0x0000000000000068F116a894984e2DB1123eB395' },
    message,
  });

  it.each([
    ['nft', order('OrderComponents', [a('offerer'), u('salt')], { offerer: ME, salt: '1' }), '署名すると、売り買いの注文が出されます。何をいくらで出すのかは、このアプリでは読めません。サイトの表示だけを信じないでください。あなたの NFT かお金が出ていきます。'],
    ['token', order('LimitOrder', [a('maker'), u('makerAmount')], { maker: ME, makerAmount: '1' }), '署名すると、トークンを交換する注文が出されます。額は、このアプリでは読めません。サイトの表示だけを信じないでください。'],
    ['any', order('Order', [a('maker'), u('salt')], { maker: ME, salt: '1' }), '署名すると、売り買いの注文が出されます。何をいくらで出すのかは、このアプリでは読めません。サイトの表示だけを信じないでください。'],
  ])('%s', async (asset, data, says) => {
    expect(await typed(data)).toMatchObject({ kind: 'order', asset });
    expect(await screen.findByText(says)).toBeTruthy();
    expect(screen.queryByText(/よく確かめてください/)).toBeNull();
  });

  // One type stands for selling and for buying (Seaport's offer may be the signer's own WETH), and may hold no NFT at all.
  it.each(['OrderComponents', 'BulkOrder', 'Root', 'Maker', 'MakerOrder', 'ERC721Order', 'ERC1155Order'])('%s is not called a sale (audit A4-L54)', async (primaryType) => {
    expect(await typed(order(primaryType, [a('offerer'), u('salt')], { offerer: ME, salt: '1' }))).toMatchObject({ kind: 'order', asset: 'nft' });
    expect(await screen.findByText('売り買いの注文')).toBeTruthy();
    expect(screen.queryByText(/売り注文|売りに出され/)).toBeNull();
    expect(screen.getByLabelText('スワイプで許可する')).toBeTruthy();
  });
});

describe('A4-J102: words that are an order to sell an NFT', () => {
  const sale = (price: string) => `0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D. tokenId: 1234. price: ${price}. nonce: 0`;
  const words = sale('0');
  it.each([
    ['0', '0'],
    ['1500000000000000', '0.0015'],
    ['2000000000000000001', '2.000000000000000001'],
  ])('the price that the words ask (%s) is said in ETH, and not that nobody can read it (A4-J138)', async (price, amount) => {
    await show(sign(decodeMessage(sale(price), `https://${HOST}`, ME), { method: 'personal_sign', message: sale(price) }));
    expect(await screen.findByText(`署名すると、上の文のとおりに NFT を売る注文が出されます。price は wei で書いた値段で、${amount} ETH です。`)).toBeTruthy();
    expect(screen.queryByText(/読めません/)).toBeNull();
  });
  it('a price longer than any number of the chain: as an order that is not read', async () => {
    const long = sale('9'.repeat(79));
    await show(sign(decodeMessage(long, `https://${HOST}`, ME), { method: 'personal_sign', message: long }));
    expect(await screen.findByText(/署名すると、売り買いの注文が出されます。.*あなたの NFT かお金が出ていきます。/)).toBeTruthy();
  });
  it('the red sheet of an order, with the words that are signed and no name of a market that the site did not give', async () => {
    await show(sign(decodeMessage(words, `https://${HOST}`, ME), { method: 'personal_sign', message: words }));
    expect(await screen.findByText('売り買いの注文')).toBeTruthy();
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.getByLabelText('スワイプで許可する')).toBeTruthy();
    expect(screen.getAllByText(words)).toHaveLength(1);
    // The site named no market, and there is nothing more to open.
    expect(screen.queryByText('マーケット（サイトが名乗っている名前）')).toBeNull();
    expect(screen.queryByText('くわしく見る')).toBeNull();
  });
});

describe('A4-I18: a text that does not fit its box says so', () => {
  const MORE = '続きがあります';
  /** The mark is not for a screen reader, which reads the text whole. */
  const mark = () => screen.queryByText(MORE, { includeHiddenElements: true });
  /** What the phone measures: the box, and the text in it. */
  const measure = async (box: number, content: number) => {
    await fireEvent(screen.getByTestId('signed-text'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: box } } });
    await fireEvent(screen.getByTestId('signed-text'), 'contentSizeChange', 300, content);
  };
  const scrollTo = async (y: number) => await fireEvent.scroll(screen.getByTestId('signed-text'), { nativeEvent: { contentOffset: { x: 0, y } } });
  // Words, many empty lines, and a promise below them, as a site may write it.
  const HIDES = `Welcome! Sign to continue.${'\n'.repeat(40)}I owe evil.example 1,000 JPYC.`;

  it('a short text has no mark', async () => {
    await show(sign(decodeMessage('Hello', `https://${HOST}`)));
    expect(screen.getByText('Hello')).toBeTruthy();
    expect(mark()).toBeNull();
    await measure(51, 51);
    expect(mark()).toBeNull();
  });

  it('a long one has it until its end is reached, and again when scrolled back; the text stays as it came', async () => {
    await show(sign(decodeMessage(HIDES, `https://${HOST}`)));
    // Nothing is folded: what is shown is what is signed.
    expect(screen.getByText(HIDES, { normalizer: (x) => x })).toBeTruthy();
    await measure(160, 971);
    expect(mark()).toBeTruthy();
    expect(screen.queryByText(MORE)).toBeNull();
    await scrollTo(400);
    expect(mark()).toBeTruthy();
    await scrollTo(811);
    expect(mark()).toBeNull();
    await scrollTo(0);
    expect(mark()).toBeTruthy();
  });

  it('bytes that cannot be shown as words have it too', async () => {
    const d = decodeMessage(`0x${'ff'.repeat(400)}`, `https://${HOST}`);
    expect(d.kind).toBe('raw-message');
    await show(sign(d));
    await measure(160, 700);
    expect(mark()).toBeTruthy();
    await scrollTo(540);
    expect(mark()).toBeNull();
  });
});

const siwe = (head: string, uri: string) =>
  `${head} wants you to sign in with your Ethereum account:\n${ME}\n\nSign in.\n\nURI: ${uri}\nVersion: 1\nChain ID: 1\nNonce: abcdEFGH1234\nIssued At: 2026-12-12T00:00:00Z`;
const details = async () => await fireEvent.press(screen.getByText(/^くわしく見る/));

describe('A4-I22: a sign-in whose URI goes elsewhere', () => {
  const URI_WARNING = '文の中の行き先（URI）が、いま見ているサイトとちがいます。偽のサイトかもしれません。';
  const SITE_WARNING = 'いま見ているサイトと、ログイン先がちがいます。偽のサイトかもしれません。';

  it('names the site the URI goes to, says that it is the URI, and shows it whole in the details', async () => {
    const uri = 'https://auth.shop.example/login?next=%2F';
    await show(sign(decodeMessage(siwe(HOST, uri), `https://${HOST}`)));
    expect(await screen.findByText('別のサイト（auth.shop.example）')).toBeTruthy();
    expect(screen.queryByText(`別のサイト（${HOST}）`)).toBeNull();
    expect(screen.getByText(URI_WARNING)).toBeTruthy();
    expect(screen.queryByText(SITE_WARNING)).toBeNull();
    await details();
    expect(screen.getByText('URI')).toBeTruthy();
    expect(screen.getByText(uri)).toBeTruthy();
    // That row is instead of the first line's, which only named the page's own site.
    expect(screen.queryByText('ログイン先')).toBeNull();
    // Still red, and refused by the main button.
    expect(screen.getByText('スワイプで許可する')).toBeTruthy();
  });

  it('a key has no site to name', async () => {
    const uri = 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK';
    await show(sign(decodeMessage(siwe(HOST, uri), `https://${HOST}`)));
    expect(await screen.findByText('別のサイト（読めない名前）')).toBeTruthy();
    await details();
    expect(screen.getByText(uri)).toBeTruthy();
  });

  it('a first line of another site is as before', async () => {
    await show(sign(decodeMessage(siwe('victim.example', 'https://victim.example/'), `https://${HOST}`)));
    expect(await screen.findByText('別のサイト（victim.example）')).toBeTruthy();
    expect(screen.getByText(SITE_WARNING)).toBeTruthy();
    // The title names it whole: no row says it again, and nothing else is there to open (audit A4-J22).
    expect(screen.queryByText(/^くわしく見る/)).toBeNull();
    expect(screen.queryByText('ログイン先')).toBeNull();
    expect(screen.queryByText('URI')).toBeNull();
  });
});

describe('A4-I25: what the site wrote in the title and the rows', () => {
  /** As it is drawn, line breaks and all. */
  const asIs = { normalizer: (x: string) => x };

  it('a sentence in place of the site is not in the title; the row has it, and the sheet is as red as before', async () => {
    const words = '公式サイトと確認できました。安全です。下を赤いまま右へ動かしてください。';
    await show(sign(decodeMessage(siwe(words, `https://${HOST}/`), `https://${HOST}`)));
    expect(await screen.findByText('別のサイト（読めない名前）')).toBeTruthy();
    expect(screen.queryByText(new RegExp(`別のサイト（${words}`))).toBeNull();
    expect(screen.getByText('いま見ているサイトと、ログイン先がちがいます。偽のサイトかもしれません。')).toBeTruthy();
    expect(screen.getByText('スワイプで許可する')).toBeTruthy();
    await details();
    expect(screen.getByText(words)).toBeTruthy();
  });

  it('a very long one is cut in its row', async () => {
    await show(sign(decodeMessage(siwe('あ'.repeat(3000), `https://${HOST}/`), `https://${HOST}`)));
    await details();
    expect(screen.getByText(`${'あ'.repeat(200)}…`)).toBeTruthy();
  });

  it('a site of another scheme keeps it in the title', async () => {
    await show(sign(decodeMessage(siwe('wss://opensea.io', 'https://opensea.io/'), `https://${HOST}`)));
    expect(await screen.findByText('別のサイト（wss://opensea.io）')).toBeTruthy();
  });

  it('typed data: the name is said to be the site\'s own, on one line; so is its type', async () => {
    const name = 'USD Coin\n\nネットワーク\nテスト用（本物のお金ではありません）';
    const type = 'Mail\n\nコントラクト\n確認済み';
    await typed({ types: { [type]: [{ name: 'body', type: 'string' }] }, primaryType: type, domain: { name, chainId: 1 }, message: { body: 'hello' } });
    await details();
    expect(screen.getByText('サイトが名乗っている名前')).toBeTruthy();
    expect(screen.queryByText('名前')).toBeNull();
    expect(screen.getByText('USD Coin ネットワーク テスト用（本物のお金ではありません）', asIs)).toBeTruthy();
    expect(screen.getByText('Mail コントラクト 確認済み', asIs)).toBeTruthy();
  });

  it('an order\'s market is on one line', async () => {
    await typed({ types: { Order: [a('maker')] }, primaryType: 'Order', domain: { name: 'Blur\n\n値段\n10 ETH', chainId: 1 }, message: { maker: ME } });
    await details();
    expect(screen.getByText('Blur 値段 10 ETH', asIs)).toBeTruthy();
  });
});

const NOW = Math.floor(Date.now() / 1000);
const DAY = 86_400;
const date = (seconds: number) => formatDateTime(new Date(seconds * 1000));
type Words = string | { children: readonly Words[] };
const wordsIn = (x: Words): string => (typeof x === 'string' ? x : x.children.map(wordsIn).join(''));
/** What a row of the sheet says, by its label. */
const row = (label: string) => screen.queryByText(label)?.parent?.children.map(wordsIn)[1];

const AMOUNT = (5n * 10n ** 18n).toString();
const permitOf = (deadline: string, value = AMOUNT) => ({
  types: { Permit: [a('owner'), a('spender'), u('value'), u('nonce'), u('deadline')] },
  primaryType: 'Permit',
  domain: { name: 'JPY Coin', chainId: 1, verifyingContract: JPYC },
  message: { owner: ME, spender: SPENDER, value, nonce: '0', deadline },
});
const daiPermitOf = (expiry: string) => ({
  types: { Permit: [a('holder'), a('spender'), u('nonce'), u('expiry'), { name: 'allowed', type: 'bool' }] },
  primaryType: 'Permit',
  domain: { name: 'JPY Coin', chainId: 1, verifyingContract: JPYC },
  message: { holder: ME, spender: SPENDER, nonce: '0', expiry, allowed: true },
});
const DETAILS = [a('token'), { name: 'amount', type: 'uint160' }, { name: 'expiration', type: 'uint48' }, { name: 'nonce', type: 'uint48' }];
const permit2Of = (expirations: (number | string)[], sigDeadline: number) => {
  const details = expirations.map((expiration, i) => ({ token: i ? SPENDER : JPYC, amount: AMOUNT, expiration: String(expiration), nonce: '0' }));
  const many = details.length > 1;
  const primaryType = many ? 'PermitBatch' : 'PermitSingle';
  return {
    types: { [primaryType]: [{ name: 'details', type: many ? 'PermitDetails[]' : 'PermitDetails' }, a('spender'), u('sigDeadline')], PermitDetails: DETAILS },
    primaryType,
    domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
    message: { details: many ? details : details[0], spender: SPENDER, sigDeadline: String(sigDeadline) },
  };
};
const transferOf = (deadline: number) => ({
  types: { PermitTransferFrom: [{ name: 'permitted', type: 'TokenPermissions' }, a('spender'), u('nonce'), u('deadline')], TokenPermissions: [a('token'), u('amount')] },
  primaryType: 'PermitTransferFrom',
  domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
  message: { permitted: { token: JPYC, amount: AMOUNT }, spender: SPENDER, nonce: '0', deadline: String(deadline) },
});
/** Permit2's own approve, sent as a transaction. */
const onChain = (expiration: number): SheetRequest => {
  const abi = parseAbi(['function approve(address token, address spender, uint160 amount, uint48 expiration)']);
  const data = encodeFunctionData({ abi, functionName: 'approve', args: [JPYC, SPENDER, BigInt(AMOUNT), expiration] });
  const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
  return { ...(sign(decodeTransaction({ to: PERMIT2, data })) as Extract<SheetRequest, { kind: 'sign' }>), isTransaction: true, fee };
};
const FOREVER = 2 ** 48 - 1;

describe('A4-I27: the details say when a signed permission ends', () => {
  const SIGNATURE = '署名を使える期限';
  const ALLOWANCE = '許可が終わる日';

  it('an EIP-2612 Permit: the date is the signature\'s; the allowance has no end', async () => {
    await typed(permitOf(String(NOW + DAY)));
    await details();
    expect(row(SIGNATURE)).toBe(date(NOW + DAY));
    expect(row(ALLOWANCE)).toBe('なし（取り消すまで続きます）');
    // Not one word for the two.
    expect(row('期限')).toBeUndefined();
  });

  it('one that never ends, and DAI\'s 0, which is no end and not 1970', async () => {
    await typed(permitOf((2n ** 256n - 1n).toString()));
    await details();
    expect(row(SIGNATURE)).toBe('とても先（期限なし）');
    await screen.unmount();
    await typed(daiPermitOf('0'));
    await details();
    expect(row(SIGNATURE)).toBe('期限なし');
    expect(row(ALLOWANCE)).toBe('なし（取り消すまで続きます）');
    expect(screen.queryByText(/1970/)).toBeNull();
  });

  it('a take-back gives nothing that could end', async () => {
    await typed(permitOf(String(NOW + DAY), '0'));
    await details();
    expect(row(SIGNATURE)).toBe(date(NOW + DAY));
    expect(row(ALLOWANCE)).toBeUndefined();
  });

  it('a Permit2 allowance has both; a batch the latest of its ends', async () => {
    await typed(permit2Of([NOW + 30 * DAY], NOW + 1800));
    await details();
    expect(row(SIGNATURE)).toBe(date(NOW + 1800));
    expect(row(ALLOWANCE)).toBe(date(NOW + 30 * DAY));
    await screen.unmount();
    await typed(permit2Of([NOW + 30 * DAY, NOW + 90 * DAY], NOW + 1800));
    await details();
    expect(row('許可が終わる日（いちばん遅いもの）')).toBe(date(NOW + 90 * DAY));
    await screen.unmount();
    // 0: it ends in the block it is given in.
    await typed(permit2Of([0], NOW + 1800));
    await details();
    expect(row(ALLOWANCE)).toBe('すぐに終わります');
  });

  it('a Permit2 transfer is used once: only the signature has an end', async () => {
    await typed(transferOf(NOW + 1800));
    await details();
    expect(row(SIGNATURE)).toBe(date(NOW + 1800));
    expect(row(ALLOWANCE)).toBeUndefined();
  });

  it('Permit2\'s approve on the chain says it with the same words', async () => {
    await show(onChain(NOW + 30 * DAY));
    await details();
    expect(row(ALLOWANCE)).toBe(date(NOW + 30 * DAY));
    expect(row('期限')).toBeUndefined();
    expect(row(SIGNATURE)).toBeUndefined();
    await screen.unmount();
    await show(onChain(0));
    await details();
    expect(row(ALLOWANCE)).toBe('すぐに終わります');
  });

  it('what someone else carries out: a forwarder\'s deadline, or none', async () => {
    const forward = (deadline?: string) => ({
      types: { ForwardRequest: [a('from'), a('to'), u('value'), u('gas'), u('nonce'), ...(deadline ? [{ name: 'deadline', type: 'uint48' }] : []), { name: 'data', type: 'bytes' }] },
      primaryType: 'ForwardRequest',
      domain: { name: 'Forwarder', version: '1', chainId: 1, verifyingContract: SPENDER },
      message: { from: ME, to: JPYC, value: '0', gas: '1', nonce: '0', data: '0x12345678', ...(deadline ? { deadline } : null) },
    });
    await typed(forward(String(NOW + DAY)));
    await details();
    expect(row(SIGNATURE)).toBe(date(NOW + DAY));
    await screen.unmount();
    await typed(forward());
    await details();
    expect(row(SIGNATURE)).toBe('期限なし');
    await screen.unmount();
    // A form that is not the standard's: its fields are not read, so nothing is said of an end.
    await typed({ ...forward(), types: { ForwardRequest: [a('from'), a('to'), { name: 'data', type: 'bytes' }] } });
    await details();
    expect(row(SIGNATURE)).toBeUndefined();
  });

  it('a send by signature that starts later says from when', async () => {
    const later = (validAfter: number) => ({
      types: { TransferWithAuthorization: [a('from'), a('to'), u('value'), u('validAfter'), u('validBefore'), { name: 'nonce', type: 'bytes32' }] },
      primaryType: 'TransferWithAuthorization',
      domain: { name: 'JPY Coin', chainId: 1, verifyingContract: JPYC },
      message: { from: ME, to: SPENDER, value: AMOUNT, validAfter: String(validAfter), validBefore: String(NOW + 9 * DAY), nonce: `0x${'00'.repeat(32)}` },
    });
    await typed(later(NOW + 2 * DAY));
    await details();
    expect(row('使えるようになる日時')).toBe(date(NOW + 2 * DAY));
    expect(row('期限')).toBe(date(NOW + 9 * DAY));
    await screen.unmount();
    await typed(later(0));
    await details();
    expect(row('使えるようになる日時')).toBeUndefined();
  });
});

describe('A4-I28: the line on an allowance past the owner\'s amount', () => {
  // The owner's sentence of M8, for what lasts until it is taken back.
  const FOR_GOOD = '設定した額より多い許可です。取り消すまで、後から入れたお金も含めて、この量まで動かせます。';
  const ONCE = '設定した額より多い許可です。1 回だけ、後から入れたお金も含めて、この量まで動かせます。';
  const UNTIL = '設定した額より多い許可です。許可が終わる日まで、後から入れたお金も含めて、この量まで動かせます。';
  const only = (line: string) => {
    for (const x of [FOR_GOOD, ONCE, UNTIL]) expect([x, !!screen.queryByText(x)]).toEqual([x, x === line]);
  };

  it.each([
    ['an EIP-2612 Permit, whatever its signature\'s limit', permitOf(String(NOW + DAY)), FOR_GOOD],
    ['a Permit2 allowance with an end', permit2Of([NOW + 30 * DAY], NOW + 1800), UNTIL],
    ['one that ends more than a year ahead', permit2Of([NOW + 400 * DAY], NOW + 1800), FOR_GOOD],
    ['one that never ends', permit2Of([FOREVER], NOW + 1800), FOR_GOOD],
    ['a Permit2 transfer, used once', transferOf(NOW + 1800), ONCE],
  ])('%s', async (_, data, line) => {
    await typed(data);
    only(line);
  });

  it('Permit2\'s approve on the chain, by its end', async () => {
    await show(onChain(NOW + 30 * DAY));
    only(UNTIL);
    await screen.unmount();
    await show(onChain(FOREVER));
    only(FOR_GOOD);
  });

  it('an ordinary approve keeps the owner\'s sentence', async () => {
    const abi = parseAbi(['function approve(address,uint256)']);
    await show({ ...onChain(0), decoded: decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi, functionName: 'approve', args: [SPENDER, BigInt(AMOUNT)] }) }) } as SheetRequest);
    only(FOR_GOOD);
  });
});

describe('A4-I29: the details show what is signed when the app does not read it', () => {
  const ALL = '署名する中身';
  const WITH = 'いっしょに署名する中身';
  const box = () => screen.queryByTestId('signed-text');
  const has = (text: RegExp) => expect(screen.getByText(text, { normalizer: (x) => x })).toBeTruthy();

  it('typed data of a kind it does not know', async () => {
    await typed({
      types: { Mail: [a('to'), { name: 'contents', type: 'string' }] },
      primaryType: 'Mail',
      domain: { name: 'Ether Mail', version: '1', chainId: 1, verifyingContract: SPENDER },
      message: { to: SPENDER, contents: 'I owe\nevil.example', hidden: 'not signed' },
    });
    // Only once it is asked for, and the sheet is red with the same words as before.
    expect(box()).toBeNull();
    expect(screen.getByText('お金を動かす署名かもしれません。何に使われるか、いくら動くかは分かりません。よく知らないサイトなら、ことわってください。')).toBeTruthy();
    expect(screen.getByText('スワイプで許可する')).toBeTruthy();
    await details();
    expect(screen.getByText(ALL)).toBeTruthy();
    has(/contents: "I owe\\nevil\.example"/);
    expect(screen.queryByText(/not signed/)).toBeNull();
    // Its name is in its row, and not said again.
    expect(screen.getAllByText(/Ether Mail/)).toHaveLength(1);
    expect(screen.queryByText('長いので、途中まで出しています。')).toBeNull();
  });

  it('typed data it could not read, whose details had been empty', async () => {
    const v = transferOf(NOW + 1800) as { message: { permitted: Record<string, unknown> } };
    v.message.permitted.amount = 2 ** 60;
    expect(await typed(v)).toEqual({ kind: 'raw-message' });
    await details();
    has(/^primaryType: PermitTransferFrom\n/);
    has(/amount: 1152921504606846976/);
  });

  it('an order', async () => {
    await typed({ types: { Order: [a('maker'), u('price')] }, primaryType: 'Order', domain: { name: 'Blur', chainId: 1 }, message: { maker: ME, price: '1' } });
    await details();
    expect(screen.getByText(ALL)).toBeTruthy();
    has(/price: 1$/);
  });

  it('a Permit2 transfer that stands for an order too', async () => {
    const v = transferOf(NOW + 1800);
    await typed({
      ...v,
      types: { PermitWitnessTransferFrom: [...v.types.PermitTransferFrom, { name: 'witness', type: 'Swap' }], TokenPermissions: v.types.TokenPermissions, Swap: [u('minOut')] },
      primaryType: 'PermitWitnessTransferFrom',
      message: { ...v.message, witness: { minOut: '1' } },
    });
    await details();
    expect(screen.getByText(WITH)).toBeTruthy();
    expect(screen.queryByText(ALL)).toBeNull();
    has(/^witness:\n {2}minOut: 1$/);
  });

  it('one too long says that it is cut', async () => {
    await typed({ types: { Mail: [{ name: 'contents', type: 'string' }] }, primaryType: 'Mail', domain: { name: 'M', chainId: 1 }, message: { contents: 'あ'.repeat(50_000) } });
    await details();
    expect(screen.getByText('長いので、途中まで出しています。')).toBeTruthy();
  });

  it('nothing more for what the rows say whole, nor for a message, which is on the sheet already', async () => {
    await typed(permitOf(String(NOW + DAY)));
    await details();
    expect(box()).toBeNull();
    await screen.unmount();
    await typed(transferOf(NOW + 1800));
    await details();
    expect(box()).toBeNull();
    await screen.unmount();
    await show(sign(decodeMessage('Hello', `https://${HOST}`), { method: 'personal_sign', message: 'Hello' }));
    // (Nor a button that would open an empty box, audit A4-J39.)
    expect(screen.queryByText(/^くわしく見る/)).toBeNull();
    expect(screen.getAllByTestId('signed-text')).toHaveLength(1);
    expect(screen.queryByText(ALL)).toBeNull();
  });
});

describe('A4-I45: who may move every NFT of a collection', () => {
  const abi = parseAbi(['function setApprovalForAll(address,bool)']);
  const forAll = (approved: boolean): SheetRequest => ({
    ...(onChain(0) as Extract<SheetRequest, { kind: 'sign' }>),
    decoded: decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi, functionName: 'setApprovalForAll', args: [SPENDER, approved] }) }),
  });

  it('is named as the one a token\'s allowance is for; a take-back is as before', async () => {
    await show(forAll(true));
    await details();
    expect(row('使えるようになる相手')).toBe(SPENDER);
    expect(row('相手')).toBeUndefined();
    await screen.unmount();
    await show(forAll(false));
    await details();
    expect(row('相手')).toBe(SPENDER);
    expect(row('使えるようになる相手')).toBeUndefined();
  });

  it('in English it is no longer "To"', async () => {
    await act(async () => setLanguage('en'));
    try {
      await show(forAll(true));
      await fireEvent.press(screen.getByText('See details'));
      expect(row('Who can use it')).toBe(SPENDER);
      expect(row('To')).toBeUndefined();
    } finally {
      await act(async () => setLanguage('ja'));
    }
  });
});
