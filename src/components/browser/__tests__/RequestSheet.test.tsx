import { fireEvent, screen } from '@testing-library/react-native';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, decodeTypedData } from '@/core/decode/decode';
import type { SimulationView, StepView } from '@/core/extensions/describe';
import { renderWithTheme } from '@/test/render';
import { typesOf } from '@/test/signatures';

import { RequestSheet, sheetRisk, type SheetRequest } from '../RequestSheet';

// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }),
}));
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [{ id: 'local:JPYC', address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', symbol: 'JPYC', decimals: 18 }],
}));
// What the chain answers about a contract that is not in the wallet's list (a site's NFT collection, say).
let mockRead: (x: { functionName: string }) => Promise<unknown> = () => Promise.reject(new Error('not read'));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({ readContract: (x: { functionName: string }) => mockRead(x) }) }));
// No public RPC is asked alongside (audit A2-L33): nothing here reaches the network.
jest.mock('@/wallet/opinions', () => ({ publicOpinions: () => [] }));

const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const VAULT = '0x700b6A60ce7EaaEA56F065753d8dcB9653dbAD35';
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const word = (v: string | bigint) => (typeof v === 'bigint' ? v.toString(16) : v.slice(2).toLowerCase()).padStart(64, '0');

const depositView: StepView = {
  step: [2, 2],
  label: '預ける',
  contract: { address: VAULT, name: 'MockVault', standing: 'exact' },
  functionName: 'deposit',
  signature: 'deposit(uint256,uint256,uint256)',
  args: [
    { name: 'assets', text: '100 JPYC', origin: 'typed', addresses: [] },
    { name: 'minShares', text: '97,510,000,000,000,000,000', origin: 'worked-out', addresses: [] },
    { name: 'deadline', text: '14:05 まで', origin: 'worked-out', addresses: [] },
  ],
  raw: [{ name: 'assets', text: '100000000000000000000' }],
  fixed: [],
  allowanceTo: null,
  value: null,
  values: [{ label: '持ち分の見積もり', text: '98,000,000,000,000,000,000' }],
};

function request(view: StepView, simulation: SimulationView | null, data = '0x12345678', to: string = VAULT): Extract<SheetRequest, { kind: 'sign' }> {
  return {
    kind: 'sign',
    host: '',
    decoded: decodeTransaction({ to, data }),
    isTransaction: true,
    fee,
    feeSymbol: 'ETH',
    extension: { name: '金庫に預ける', view, simulation },
  };
}

const show = async (r: SheetRequest) => await renderWithTheme(<RequestSheet request={r} network={NETWORKS.local} onApprove={() => {}} onReject={() => {}} />);

describe('the confirmation sheet for a step of an extension', () => {
  it('names the function, lists its values, and shows what goes out and comes in', async () => {
    await show(request(depositView, { kind: 'moves', out: [{ text: '100 JPYC', known: true }], in: [{ text: '98 vJPYC', known: true }] }));
    expect(await screen.findByText('レシピ「金庫に預ける」　手順 2 / 2')).toBeTruthy();
    // In the heading and in the list of what is called.
    expect(screen.getAllByText('deposit')).toHaveLength(2);
    expect(screen.getByText('MockVault')).toBeTruthy();
    // The name alone is not what identifies a contract: its address is shown with it.
    expect(screen.getByText('0x700b ・・ AD35')).toBeTruthy();
    expect(screen.getByText('ソース公開済み')).toBeTruthy();
    expect(screen.getByText('minShares')).toBeTruthy();
    expect(screen.getByText('14:05 まで')).toBeTruthy();
    expect(screen.getByText('− 100 JPYC')).toBeTruthy();
    expect(screen.getByText('+ 98 vJPYC')).toBeTruthy();
    expect(screen.getByLabelText('スワイプで実行する')).toBeTruthy();
    // Nothing here is unread, so the site's "cannot read all of it" warning is not shown.
    expect(screen.queryByText(/読み解けない/)).toBeNull();
  });

  it('when the trial found nothing moving, says that and no more: not that nothing can happen', async () => {
    await show(request(depositView, { kind: 'moves', out: [], in: [] }));
    expect(await screen.findByText('あなたのトークンの残高に、変化は見つかりませんでした')).toBeTruthy();
    expect(screen.getByText(/ためしで分かるのは、あなたのアドレスのトークン残高の変化だけです/)).toBeTruthy();
    expect(screen.queryByText(/お金は動きません/)).toBeNull();
  });

  it('tells what the extension wrote in apart from what the owner entered, and warns about a written-in address every time', async () => {
    const FRIEND = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';
    const view: StepView = {
      ...depositView,
      functionName: 'allow',
      signature: 'allow(address,bool)',
      args: [
        { name: 'manager', text: '0x90F7 ・・ b906', origin: 'fixed', addresses: [FRIEND], full: FRIEND },
        { name: 'isAllowed', text: 'はい', origin: 'fixed', addresses: [] },
      ],
      raw: [],
      fixed: [{ as: 'value', name: 'manager', chosen: { kind: 'address', address: FRIEND } }],
    };
    await show(request(view, { kind: 'moves', out: [], in: [] }));
    expect(await screen.findByText(/あなたが入れていないアドレスや値（「書きこまれた値」「読み取ったアドレス」などの札の付いたもの）が、この手順で使われます/)).toBeTruthy();
    // The address in full, under the value.
    expect(screen.getByText(FRIEND)).toBeTruthy();
    expect(screen.getAllByText('書きこまれた値')).toHaveLength(2);
    expect(screen.queryByText('あなたの入力')).toBeNull();
  });

  it('does not show a token sent to a written-in address as plainly safe', async () => {
    const FRIEND = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
    const view: StepView = {
      ...depositView,
      contract: { address: TOKEN, name: 'MockToken', standing: 'exact' },
      functionName: 'transfer',
      signature: 'transfer(address,uint256)',
      args: [
        { name: 'to', text: '0x3C44 ・・ 93BC', origin: 'fixed', addresses: [FRIEND], full: FRIEND },
        { name: 'value', text: '1 JPYC', origin: 'typed', addresses: [] },
      ],
      raw: [],
      fixed: [{ as: 'value', name: 'to', chosen: { kind: 'address', address: FRIEND } }],
    };
    const send = request(view, { kind: 'moves', out: [], in: [] }, `0xa9059cbb${word(FRIEND)}${word(10n ** 18n)}`, TOKEN);
    expect(send.decoded.kind).toBe('send-token');
    expect(sheetRisk(send)).toBe('caution');
    await show(send);
    expect(await screen.findByText(/あなたが入れていないアドレスや値（「書きこまれた値」「読み取ったアドレス」などの札の付いたもの）が、この手順で使われます/)).toBeTruthy();
    // The same send with a receiver the owner typed is the plain send it always was.
    const typed: StepView = { ...view, args: [{ ...view.args[0], origin: 'typed', addresses: [] }, view.args[1]], fixed: [] };
    expect(sheetRisk(request(typed, { kind: 'moves', out: [], in: [] }, `0xa9059cbb${word(FRIEND)}${word(10n ** 18n)}`, TOKEN))).toBe('safe');
  });

  it('says the bare number and the token\'s address in the heading when the token could not be read, rather than guess', async () => {
    const FRIEND = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
    const view: StepView = { ...depositView, contract: { address: TOKEN, name: null, standing: 'exact' }, functionName: 'transfer', signature: 'transfer(address,uint256)', args: [], raw: [], fixed: [] };
    const r = request(view, { kind: 'moves', out: [], in: [] }, `0xa9059cbb${word(FRIEND)}${word(1234567n)}`, TOKEN);
    await show({ ...r, extension: { ...r.extension!, token: undefined } });
    expect(await screen.findByText('1,234,567 （0x5FbD ・・ 0aa3 のトークン。送る数のまま）')).toBeTruthy();
  });

  it('marks what the owner entered and what was read as that', async () => {
    await show(request(depositView, { kind: 'moves', out: [], in: [] }));
    expect(await screen.findByText('あなたの入力')).toBeTruthy();
    expect(screen.getAllByText('読み取り・計算')).toHaveLength(2);
    expect(screen.queryByText(/あなたが入れていないアドレスや値/)).toBeNull();
  });

  it('says plainly when it could not be tried', async () => {
    await show(request(depositView, { kind: 'untried' }));
    expect(await screen.findByText(/前もってためせませんでした/)).toBeTruthy();
    expect(screen.getByText(/確かめられていません/)).toBeTruthy();
  });

  it('waits while the step is being tried', async () => {
    await show(request(depositView, null));
    expect(await screen.findByText('ためしています…')).toBeTruthy();
  });

  it('turns red and offers no swipe for a step that would fail', async () => {
    const r = request(depositView, { kind: 'fails', reason: 'too few shares', said: true, code: '0x08c379a0' });
    expect(sheetRisk(r)).toBe('danger');
    await show(r);
    // The red box holds the app's words; the contract's are under it, named as not the app's (decision D149).
    expect(await screen.findByText('ためしたところ、このままでは失敗します。')).toBeTruthy();
    expect(screen.getByText('コントラクトが返した文（アプリの言葉ではありません）：too few shares')).toBeTruthy();
    expect(screen.queryByLabelText('スワイプで実行する')).toBeNull();
    expect(screen.getByLabelText('やめる')).toBeTruthy();
  });

  it('warns in red about a contract whose source is not published', async () => {
    const view: StepView = { ...depositView, contract: { address: VAULT, name: null, standing: 'unknown' } };
    const r = request(view, { kind: 'moves', out: [], in: [] });
    expect(sheetRisk(r)).toBe('danger');
    await show(r);
    expect(await screen.findByText('ソース未公開')).toBeTruthy();
    expect(screen.getByText(/ソースが公開されていません/)).toBeTruthy();
  });

  it('names who gets an allowance and how much', async () => {
    const view: StepView = {
      step: [1, 2],
      label: null,
      contract: { address: TOKEN, name: 'MockToken', standing: 'exact' },
      functionName: 'approve',
      signature: 'approve(address,uint256)',
      args: [
        { name: 'spender', text: 'MockVault（0x700b ・・ AD35）', origin: 'fixed', addresses: [VAULT], full: VAULT },
        { name: 'amount', text: '100 JPYC', origin: 'typed', addresses: [] },
      ],
      raw: [{ name: 'amount', text: '100000000000000000000' }],
      fixed: [{ as: 'spender', name: 'spender', chosen: { kind: 'address', address: VAULT } }],
      allowanceTo: 'MockVault',
      value: null,
      values: [],
    };
    const plain = request(view, { kind: 'moves', out: [], in: [] }, `0x095ea7b3${word(VAULT)}${word(100n * 10n ** 18n)}`, TOKEN);
    // What the run knows of the token comes with the step.
    const r = { ...plain, extension: { ...plain.extension!, token: { symbol: 'JPYC', decimals: 18 } } };
    expect(sheetRisk(r)).toBe('caution');
    await show(r);
    expect(await screen.findByText('100 JPYC まで')).toBeTruthy();
    expect(screen.getByText(/MockVault に/)).toBeTruthy();
    expect(screen.getByText(/この相手があなたの許可なく動かせます/)).toBeTruthy();
    // The amount is the one typed on the extension's own screen: no cap to edit here.
    expect(screen.queryByText(/上限を決める/)).toBeNull();
  });
});

describe('the confirmation sheet for a site, as before', () => {
  it('still says what it cannot read, and whose request it is', async () => {
    await show({ kind: 'sign', host: 'example.com', decoded: decodeTransaction({ to: VAULT, data: '0x12345678' }), isTransaction: true, fee, feeSymbol: 'ETH' });
    expect(await screen.findByText('example.com からの依頼')).toBeTruthy();
    expect(screen.getByText(/読み解けない操作です/)).toBeTruthy();
    expect(screen.getByLabelText('ことわる')).toBeTruthy();
  });

  it('says what a token-shaped call is when it carries coin besides, in red', async () => {
    const r = { kind: 'sign' as const, host: 'example.com', decoded: decodeTransaction({ to: TOKEN, value: 1n, data: `0x095ea7b3${word(VAULT)}${word(2n ** 128n - 2n)}` }), isTransaction: true, fee, feeSymbol: 'ETH' };
    expect(sheetRisk(r)).toBe('danger');
    await show(r);
    expect(await screen.findByText(/トークンの送金か使う許可の形をした呼び出しに、ネットワークの通貨まで付けて送ろうとしています/)).toBeTruthy();
  });

  const COLLECTION = '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D';
  const nftApprove = { kind: 'sign' as const, host: 'example.com', decoded: decodeTransaction({ to: COLLECTION, data: `0x095ea7b3${word(VAULT)}${word(1234n)}` }), isTransaction: true, fee, feeSymbol: 'ETH' };

  it('does not show an NFT approval as a tiny token allowance', async () => {
    // An ERC-721 collection: no symbol or decimals that mean a token, and it says it is an NFT one.
    mockRead = (x) => (x.functionName === 'supportsInterface' ? Promise.resolve(true) : Promise.reject(new Error('no such function')));
    await show(nftApprove);
    expect(await screen.findByText('NFT（1234 番）')).toBeTruthy();
    expect(screen.getByText(/この NFT を、このサイトがあなたの許可なく動かせるようになります/)).toBeTruthy();
    // Red, and no cap to type (a number typed there would be another NFT's number).
    expect(screen.getByLabelText('ことわる')).toBeTruthy();
    expect(screen.queryByText(/上限を決める/)).toBeNull();
    expect(screen.queryByText(/0\.000001/)).toBeNull();
  });

  it('calls a contract that answers nothing readable a token or an NFT it cannot read, in red', async () => {
    mockRead = () => Promise.reject(new Error('not read'));
    await show(nftApprove);
    expect(await screen.findByText('読めないトークンか NFT')).toBeTruthy();
    expect(screen.getByText(/トークンの名前や桁が読めないので、いくらかは分かりません。NFT そのものかもしれません/)).toBeTruthy();
    expect(screen.getByLabelText('ことわる')).toBeTruthy();
  });

  it('names every token of a Permit2 batch', async () => {
    const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
    mockRead = (x) => (x.functionName === 'symbol' ? Promise.resolve('USDC') : x.functionName === 'decimals' ? Promise.resolve(6) : Promise.resolve(false));
    const decoded = decodeTypedData({
      types: typesOf('PermitBatch'),
      domain: { name: 'Permit2', verifyingContract: '0x000000000022D473030F116dDEE9F6B43aC78BA3' },
      primaryType: 'PermitBatch',
      message: { details: [{ token: USDC, amount: '1', expiration: '1', nonce: '0' }, { token: TOKEN, amount: (2n ** 160n - 1n).toString(), expiration: '1', nonce: '0' }], spender: VAULT, sigDeadline: '1' },
    });
    await show({ kind: 'sign', host: 'example.com', decoded, isTransaction: false, fee: null, feeSymbol: 'ETH' });
    expect(await screen.findByText('2 種類のトークン')).toBeTruthy();
    expect(screen.getByText(/^相手は、この署名を使ってそれぞれを引き出すことができるようになります/)).toBeTruthy();
    fireEvent.press(screen.getByText('くわしく見る'));
    // (How much of each is in the warning: the owner's decision D24 of 2026-12-25.)
    expect(await screen.findByText(USDC)).toBeTruthy();
    expect(screen.getByText(TOKEN)).toBeTruthy();
    expect(screen.getByText(/^引き出せるようになる量：.*USDC/)).toBeTruthy();
    expect(screen.queryByText(/\n量：/)).toBeNull();
  });
});
