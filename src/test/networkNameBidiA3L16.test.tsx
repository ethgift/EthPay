/**
 * The proofs of concept GAP1-1 and GAP1-2 (docs/security/poc/2026-12-13/gap1/networkNameBidi.poc.test.tsx), turned
 * round (audit A3-L16 part 1, A3-L17): an added network's name and fee currency are compared, asked for and kept
 * without the characters drawn as nothing, the direction overrides among them, so "muerehtE" wrapped in U+202E…U+202C
 * is kept and drawn as "muerehtE", not as "Ethereum", and its ETH card is not dressed as a known name. A name of a
 * built-in network with a word after it ("Ethereum Mainnet") is held for the owner (A3-L16 part 2): not tested here.
 * Real networkAdd / networks / networkState / registry; the storage driver is memory.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { addedNetworkName, addedNetworkSymbol, knownTokenSymbol, nameOfBuiltinNetwork } from '@/core/chain/networkAdd';
import { customNetwork, getNetwork } from '@/core/chain/networks';
import { tokensFor } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';
import { grant } from '@/wallet/authGate';
import { authPrompts } from '@/wallet/authPrompts';
import { addCustomNetwork, getNetworkStore, removeCustomNetwork } from '@/wallet/networkState';

const RLO = '‮';
const PDF = '‬';
const RLI = '⁧';
const PDI = '⁩';

const mockDriver = jest.requireActual('@/store/settings/drivers').memoryDriver({
  // A row kept before the fix, with the name and the currency wrapped in direction overrides.
  'networks.v1': JSON.stringify([{ chainId: 7_777_779, name: '‮muerehtE‬', symbol: '‮CYPJ‬', rpc: 'https://rpc.example.invalid', explorer: null }]),
});
jest.mock('@/wallet/appDriver', () => ({ driverPersists: () => false, appDriver: () => mockDriver }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }), usePreventRemove: () => {} }));
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => '' }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
const mockAuthorize = jest.fn(async (_p: string, _a?: unknown) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/core/chain/rpcUrl', () => ({ ...jest.requireActual('@/core/chain/rpcUrl'), probeChainId: async () => 7_777_777 }));

// eslint-disable-next-line import/first
import NetworkAddScreen from '@/app/settings/network-add';

const HIDDEN_ANY = /[​-‏‪-‮⁦-⁩]/;
const FAKE_ETHEREUM = `${RLO}muerehtE${PDF}`;
const FAKE_JPYC = `${RLO}CYPJ${PDF}`;

describe('A3-L16 (part 1) and A3-L17: direction overrides are taken out of an added network’s name and currency', () => {
  it('a row kept before is read without them', () => {
    const [kept] = getNetworkStore().get();
    expect(kept).toMatchObject({ chainId: 7_777_779, name: 'muerehtE', symbol: 'CYPJ' });
    expect(getNetwork('custom:7777779').name).toBe('muerehtE');
    expect(tokensFor('custom:7777779')[0].symbol).toBe('CYPJ');
    grant('network.remove');
    removeCustomNetwork(7_777_779);
  });

  it('the name and the currency are kept and compared without them', () => {
    expect(addedNetworkName(` ${FAKE_ETHEREUM} `)).toBe('muerehtE');
    expect(addedNetworkName(`${RLI}muerehtE${PDI}`)).toBe('muerehtE');
    expect(addedNetworkSymbol(FAKE_JPYC)).toBe('CYPJ');
    // Wrapped around the name itself, it is that name, refused as before.
    expect(nameOfBuiltinNetwork(`${RLO}Ethereum${PDF}`)).toBe(true);
    expect(knownTokenSymbol(`${RLO}JPYC${PDF}`)).toBe(true);
    // An ordinary name is kept as typed: full-width letters, kana and spaces inside too.
    expect(addedNetworkName('Ａｒｂ チェーン 1')).toBe('Ａｒｂ チェーン 1');
    expect(customNetwork({ chainId: 9, name: `${RLO}niahC${PDF}`, rpc: 'https://rpc.example.invalid', symbol: `${RLO}HTE${PDF}` })).toMatchObject({ name: 'niahC', mark: 'N' });
    expect(customNetwork({ chainId: 9, name: `${RLO}${PDF}`, rpc: 'https://rpc.example.invalid', symbol: `${RLO}${PDF}` }).chain.nativeCurrency.symbol).toBe('ETH');
  });

  it('the add screen asks for the PIN, adds and shows the name without them', async () => {
    await renderWithTheme(<NetworkAddScreen />);
    await act(async () => fireEvent.changeText(screen.getByLabelText('https:// で始まる URL'), 'https://rpc.example.invalid'));
    await act(async () => {});
    await act(async () => fireEvent.press(screen.getByText('つぎへ')));
    await act(async () => fireEvent.changeText(screen.getByLabelText('名前（たとえば Arbitrum）'), FAKE_ETHEREUM));
    await act(async () => fireEvent.press(screen.getByText('つぎへ')));
    await act(async () => fireEvent.changeText(screen.getByLabelText('通貨の記号（たとえば ETH）'), FAKE_JPYC));
    expect(screen.getByText('muerehtE')).toBeTruthy();
    mockAuthorize.mockImplementationOnce(async (_p, a) => {
      grant(a as 'network.add');
      return true;
    });
    await act(async () => fireEvent.press(screen.getByText('追加する')));
    expect(mockAuthorize).toHaveBeenCalledWith(authPrompts.networkAdd({ name: 'muerehtE', chainId: 7_777_777, rpc: 'https://rpc.example.invalid' }), 'network.add', expect.anything());
    const added = getNetwork('custom:7777777');
    expect(added.name).toBe('muerehtE');
    expect(added.name).not.toMatch(HIDDEN_ANY);
    const [cur] = tokensFor('custom:7777777');
    expect(cur.symbol).toBe('CYPJ');
    expect(getNetworkStore().get().find((n) => n.chainId === 7_777_777)).toMatchObject({ name: 'muerehtE', symbol: 'CYPJ' });
  });

  it('addCustomNetwork keeps them out too, when called with them', async () => {
    grant('network.add');
    await addCustomNetwork({ chainId: 7_777_778, name: `${RLI}niahC CYPJ${PDI}`, rpc: 'https://rpc.example.invalid', symbol: `​${FAKE_JPYC}` });
    expect(getNetwork('custom:7777778').name).toBe('niahC CYPJ');
    expect(tokensFor('custom:7777778')[0].symbol).toBe('CYPJ');
  });
});
