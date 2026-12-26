/**
 * A4-I62 (docs/security/AUDIT_2026-12-23.md; development builds only): the sheet's warning of a signature that lets
 * someone else carry out a call names the call's payee in short ("0x90F7 ・・ b906"). It went to the AI with the warning,
 * also when the payee was another account of the owner's: whole addresses are taken out before sending, a short one is
 * not looked for. The AI is told the kind of the warning now. The sheet itself says what it said.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { encodeFunctionData, erc20Abi } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeMessage, decodeTransaction, decodeTypedData, type Decoded } from '@/core/decode/decode';
import { APP_WARNINGS, sigCheckPrompt, warningKind, type SigCheckInput } from '@/core/extensions/sigCheck';
import { unlimited } from '@/test/aiCheckFixtures';
import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';

import { RequestSheet, type SheetRequest } from '../RequestSheet';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockNone: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'never' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));
jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: () => [{ id: 'ethereum:USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', decimals: 6 }] }));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({ get: () => mockNone, subscribe: () => () => {} }),
}));
const mockAccounts = { wallets: [], accounts: [], activeId: null };
jest.mock('@/wallet/WalletProvider', () => ({ getAccountsStore: () => ({ get: () => mockAccounts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [], opinions: () => [] }));
jest.mock('@/wallet/features', () => ({ ...jest.requireActual('@/wallet/features'), AI_EXTENSIONS: true }));
const mockSettings = { provider: 'claude', models: {}, consent: {}, devTab: false, sigCheck: 1 };
jest.mock('@/wallet/aiState', () => ({ useAiSettings: () => mockSettings }));
const mockKeys = { claude: 'sk-ant-…abcd' };
jest.mock('@/wallet/aiKeys', () => ({ useMaskedAiKeys: () => mockKeys }));
const mockRun: { inputs: SigCheckInput[] } = { inputs: [] };
jest.mock('@/wallet/sigCheck', () => ({
  sigCheckProvider: () => 'claude',
  runSigCheck: (input: SigCheckInput) => (mockRun.inputs.push(input), new Promise(() => {})),
}));

const clock = testClock();

const SELF = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as const;
/** Another account of the same wallet. */
const SAVINGS = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as const;
const STRANGER = '0x2222222222222222222222222222222222222222' as const;
const TOKEN = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as const;

async function checked(r: SheetRequest): Promise<string> {
  mockRun.inputs = [];
  await renderWithTheme(<RequestSheet request={r} requestKey={1} network={NETWORKS.ethereum} onApprove={jest.fn()} onReject={() => {}} />);
  await act(async () => {});
  clock.later();
  await act(async () => fireEvent.press(screen.getByText('Claude に確かめてもらう')));
  expect(mockRun.inputs).toHaveLength(1);
  // As wallet/sigCheck.ts sends it: the wallet's other accounts are given, to be taken out.
  return sigCheckPrompt({ ...mockRun.inputs[0], others: [SAVINGS] }).text;
}

const metaTx = (inner: `0x${string}`): SheetRequest => {
  const typedData = JSON.stringify({
    types: {
      EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'verifyingContract', type: 'address' }, { name: 'salt', type: 'bytes32' }],
      MetaTransaction: [{ name: 'nonce', type: 'uint256' }, { name: 'from', type: 'address' }, { name: 'functionSignature', type: 'bytes' }],
    },
    primaryType: 'MetaTransaction',
    domain: { name: 'Token', version: '1', verifyingContract: TOKEN },
    message: { nonce: 0, from: SELF, functionSignature: inner },
  });
  return { kind: 'sign', host: 'app.example', decoded: decodeTypedData(typedData, { self: SELF }), isTransaction: false, fee: null, feeSymbol: '', self: SELF, raw: { method: 'eth_signTypedData', typedData } } as SheetRequest;
};

it.each([
  // (Whom a send goes to is whole on the sheet, by fours, and not a second time in the warning: the owner's decision D3 of 2026-12-24.)
  ['sent to it', encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [SAVINGS, 5_000_000n] }), [/ほかの人があなたの名前で.*上の送り先/, '0x90F7 9bf6 EB2c 4f87 0365']],
  ['allowed to it', encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [SAVINGS, 5_000_000n] }), [/ほかの人があなたの名前で.*0x90F7 ・・ b906/]],
])('no part of another account’s address goes to the AI with the warning: %s', async (_what, inner, whose) => {
  const text = await checked(metaTx(inner));
  // The owner still reads whose it is on the sheet.
  for (const said of whose) expect(screen.getByText(said)).toBeTruthy();
  expect(text).toContain(APP_WARNINGS['meta-tx']);
  expect(text.toLowerCase()).not.toContain('0x90f7');
  expect(text.toLowerCase()).not.toContain('b906');
});

it('the AI is told which warning it is, in the app’s fixed words', async () => {
  const text = await checked(unlimited());
  expect(text).toContain(`"appWarning": "${APP_WARNINGS['approve-unlimited']}"`);
  expect(text).not.toContain('このサイトが、あなたの許可なく');
});

it('has a kind for every reading the sheet warns of, and no address in any', () => {
  const data = (functionName: 'approve' | 'transfer', amount: bigint) => encodeFunctionData({ abi: erc20Abi, functionName, args: [STRANGER, amount] });
  const tx = (d: `0x${string}`, value = 0n): Decoded => decodeTransaction({ to: TOKEN, value, data: d });
  const kinds = [
    warningKind(tx(data('approve', 5n))),
    warningKind(tx(data('approve', 2n ** 256n - 1n))),
    warningKind(tx(data('approve', 5n)), 'nft'),
    warningKind(tx(data('transfer', 5n)), 'unknown'),
    warningKind(tx('0x12345678')),
    warningKind(tx(data('transfer', 5n), 1n)),
    warningKind(decodeMessage('こんにちは', 'app.example')),
    warningKind({ kind: 'raw-message' }),
    warningKind({ kind: 'contract-call', to: TOKEN, value: 0n, selector: '0x12345678', redFlag: 'payout' }),
    warningKind({ kind: 'batch', to: TOKEN, value: 0n, selector: '0x12345678', calls: [] }),
  ];
  expect(kinds).toEqual(['approve', 'approve-unlimited', 'token-nft', 'token-unread', 'call-unread', 'call-token-shaped', 'message', 'raw-message', 'call-payout', 'batch']);
  for (const said of Object.values(APP_WARNINGS)) expect(said).not.toMatch(/0x/i);
});
