/**
 * D165 (audit A3-L16, docs/security/AUDIT_2026-12-13.md): D138 refused an added network's name only when the whole of
 * it read as a built-in network's, so 「Ethereum Mainnet」 passed and its fake ETH looked like Ethereum's. Now a name
 * that STARTS as Ethereum, Polygon, Base or Sepolia does is refused too, with 「同じ名前のネットワークがあります」, after
 * the invisible-character cleanup and with the same readings (case, width, spaces, punctuation, look-alike letters).
 * 「Arbitrum Sepolia」 still passes. The local chain's name (a plain word) is refused only whole, as before.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { addedNetworkName, nameOfBuiltinNetwork } from '@/core/chain/networkAdd';
import { NETWORKS } from '@/core/chain/networks';
import { LANGUAGES, setLanguage } from '@/i18n';
import { renderWithTheme } from '@/test/render';

const mockRouter = { back: jest.fn(), push: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, usePreventRemove: () => {} }));
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => '' }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
const mockAuthorize = jest.fn(async (_p: string, _a?: unknown) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/core/chain/rpcUrl', () => ({ ...jest.requireActual('@/core/chain/rpcUrl'), probeChainId: async () => 7_777_777 }));
const mockAdd = jest.fn();
jest.mock('@/wallet/networkState', () => ({ addCustomNetwork: (n: unknown) => mockAdd(n) }));

// eslint-disable-next-line import/first
import NetworkAddScreen from '@/app/settings/network-add';

const RLO = '‮';
const PDF = '‬';
const ZWSP = '​';

afterEach(() => setLanguage('ja'));

describe('nameOfBuiltinNetwork (D165)', () => {
  it.each([
    'Ethereum Mainnet',
    'Ethereum（メイン）',
    'Ethereum2',
    'Base Sepolia',
    'Polygon zkEVM',
    'Sepolia Testnet',
    // Case, width, spaces, punctuation and look-alike letters, as the whole-name check reads them.
    'ethereum mainnet',
    'ＥＴＨＥＲＥＵＭ ＰＯＷ',
    'E t h e r e u m-X',
    'Е' + 'thereum One', // a Cyrillic Е
    'P0lygon PoS', // a zero for the O
    'Po1ygon', // a one for the l
    // Hidden characters, before and inside.
    `${ZWSP}Ethereum Mainnet`,
    `Eth${ZWSP}ereum Mainnet`,
    // Wrapped in direction marks, as typed and as kept.
    `${RLO}Ethereum Mainnet${PDF}`,
    addedNetworkName(`${RLO}Ethereum Mainnet${PDF}`),
    // Signs or emoji first.
    '🔷 Ethereum Mainnet',
    '★Base',
    '(Polygon) 2',
  ])('「%s」 is refused', (name) => {
    expect(nameOfBuiltinNetwork(name)).toBe(true);
  });

  // Review of D165: look-alike letters the table did not have, the tatweel, digits right before the name; Base still as a word.
  it.each([
    'Ethereυm', // Greek small upsilon
    'Etheгeum', // Cyrillic small ghe
    'Ethereʋm', // U+028B
    'Etheɾeum', // U+027E
    'Ethereuɱ', // U+0271
    'Eꞇhereum', // U+A787
    'Ξthereum', // Greek capital Xi
    'ـEthereum', // the tatweel before
    'Etheـreum', // and inside
    '0Ethereum',
    '12Polygon',
    'Base',
    'BASE',
    'Base Sepolia',
    'Base2',
    'Base-Mainnet',
    'Base|Mainnet',
    'Base丨Mainnet',
    'Ethereum Classic',
    'Polygon zkEVM',
    'Ethereumpow',
  ])('「%s」 is refused (review of D165)', (name) => {
    expect(nameOfBuiltinNetwork(name)).toBe(true);
  });

  it.each(['Baseline', 'Basecamp Testnet', 'Basel Chain', 'Based Chain', 'Basechain', '1 Ethereum', '3Pool', 'Zero Chain'])(
    '「%s」 passes (review of D165)',
    (name) => {
      expect(nameOfBuiltinNetwork(name)).toBe(false);
    },
  );

  it.each(['Arbitrum Sepolia', 'Arbitrum', 'Optimism', 'My Ethereum', 'Linea', 'Celo', 'Gnosis', 'zkSync Era', 'Localnet', 'Local Testnet', 'Abase'])(
    '「%s」 passes',
    (name) => {
      expect(nameOfBuiltinNetwork(name)).toBe(false);
    },
  );

  it('the whole name of every built-in network (the local chain too) is still refused, in every language', () => {
    for (const lang of LANGUAGES) {
      setLanguage(lang);
      for (const n of Object.values(NETWORKS)) expect([lang, n.name, nameOfBuiltinNetwork(n.name)]).toEqual([lang, n.name, true]);
      // Sepolia's name in this language, with something after it.
      expect(nameOfBuiltinNetwork(`${NETWORKS.sepolia.name} 2`)).toBe(true);
    }
  });

  it('one built-in name starting another (Sepolia, Sepolia（テスト）) breaks neither: both are refused, nothing throws', () => {
    expect(nameOfBuiltinNetwork('Sepolia')).toBe(true);
    expect(nameOfBuiltinNetwork('Sepolia（テスト）')).toBe(true);
    expect(nameOfBuiltinNetwork('Sepolia（テスト）（テスト）')).toBe(true);
    // The built-in networks themselves are never checked: they are what they are.
    expect(NETWORKS.base.name).toBe('Base');
    expect(NETWORKS.ethereum.name).toBe('Ethereum');
  });
});

describe('7-7 ネットワークの追加', () => {
  const type = async (label: string, text: string) => {
    await act(async () => {
      fireEvent.changeText(screen.getByLabelText(label), text);
    });
  };

  it('「Ethereum Mainnet」 and 「Base Sepolia」: 「同じ名前のネットワークがあります」; 「Arbitrum Sepolia」: no line', async () => {
    await renderWithTheme(<NetworkAddScreen />);
    await type('https:// で始まる URL', 'https://rpc.example.invalid');
    await act(async () => {});
    await act(async () => {
      fireEvent.press(screen.getByText('つぎへ'));
    });
    await type('名前（たとえば Arbitrum）', 'Ethereum Mainnet');
    expect(screen.getByText('同じ名前のネットワークがあります')).toBeTruthy();
    await type('名前（たとえば Arbitrum）', 'Base Sepolia');
    expect(screen.getByText('同じ名前のネットワークがあります')).toBeTruthy();
    await type('名前（たとえば Arbitrum）', 'Arbitrum Sepolia');
    expect(screen.queryByText('同じ名前のネットワークがあります')).toBeNull();
  });
});
