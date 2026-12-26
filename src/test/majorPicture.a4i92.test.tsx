/**
 * The picture of a token on the bundled list (audit A4-I92): the app carries it, so tapping its row, looking at it on
 * トークンの追加 ① and ②, and showing it once added ask nobody outside. A token the list does not have is looked for as
 * before.
 */
import { act, screen } from '@testing-library/react-native';

import TokenAddScreen from '@/app/manage/token-add';
import { TokenLookEditor } from '@/components/wallet/TokenLookEditor';
import { TokenMark } from '@/components/wallet/TokenMark';
import { MAJOR_ICONS } from '@/core/tokens/majorIcons';
import { majorTokens } from '@/core/tokens/majorList';
import { majorColour, majorPicture } from '@/core/tokens/majorPicture';
import { customToken } from '@/core/tokens/registry';
import { memoryDriver } from '@/store/settings/drivers';
import { renderWithTheme } from '@/test/render';
import { downloadImage } from '@/wallet/downloadImage';
import { provideTokenIconStorage } from '@/wallet/tokenIconState';
import { tokenLogoColour } from '@/wallet/tokenPicture';

jest.mock('@/wallet/downloadImage', () => ({ downloadImage: jest.fn(async () => null) }));
const download = downloadImage as jest.MockedFunction<typeof downloadImage>;
let mockAddress = '';
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true }),
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({ address: mockAddress }),
  Redirect: () => null,
}));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: () => {} }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver: memory } = jest.requireActual('@/store/settings/drivers');
  const driver = memory();
  return { driverPersists: () => false, appDriver: () => driver };
});
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [{ id: 'ethereum', name: 'Ethereum' }, jest.fn()], getClient: () => ({}) }));
jest.mock('@/wallet/opinions', () => ({ publicOpinions: () => [] }));
jest.mock('@/core/tokens/info', () => ({
  readTokenInfo: async (_client: unknown, address: string) => ({ address, name: 'ChainLink Token', symbol: 'LINK', decimals: 18 }),
}));

const LINK = majorTokens('ethereum').find((t) => t.symbol === 'LINK')!;
// A public development address (Hardhat/Foundry): no token there, and none of the list's.
const OTHER = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const CARRIED = MAJOR_ICONS[`ethereum:${LINK.address.toLowerCase()}`];

type Node = { type: unknown; props: Record<string, unknown>; children?: unknown };
/** The sources of the token pictures drawn, in order (the app's own gem on a button is none). */
function pictures(): unknown[] {
  const out: unknown[] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== 'object') return;
    const node = n as Node;
    if (node.type === 'Image' && !JSON.stringify(node.props.source).includes('brand-gem')) out.push(node.props.source);
    walk(node.children);
  };
  walk(screen.toJSON());
  return out;
}

beforeEach(() => {
  download.mockClear();
  provideTokenIconStorage(() => memoryDriver());
});

describe('a token on the bundled list', () => {
  it('is drawn with the picture the app carries when its row was tapped, and nobody is asked', async () => {
    mockAddress = LINK.address;
    await renderWithTheme(<TokenAddScreen />);
    await act(async () => {});
    expect(screen.getByText('ChainLink Token')).toBeTruthy();
    expect(pictures()).toEqual([CARRIED]);
    expect(download).not.toHaveBeenCalled();
  });

  it('has the same picture in the editor of its look, with the switch to the letter', async () => {
    const token = customToken('ethereum', LINK.address, 'LINK', 18);
    await renderWithTheme(<TokenLookEditor token={token} look={{ mark: '' }} onChange={() => {}} />);
    await act(async () => {});
    // The card in small (its sign behind and its circle) and the row of the switch.
    expect(pictures()).toEqual([CARRIED, CARRIED, CARRIED]);
    expect(screen.getByLabelText('見つかった画像を使う')).toBeTruthy();
    expect(download).not.toHaveBeenCalled();
  });

  it('keeps it once added, on the local copy of Ethereum and on an Arbitrum One the owner added too', async () => {
    const arb = majorTokens('custom:42161').find((t) => t.symbol === 'ARB')!;
    for (const [network, address, key] of [
      ['ethereum', LINK.address, `ethereum:${LINK.address.toLowerCase()}`],
      ['local', LINK.address, `ethereum:${LINK.address.toLowerCase()}`],
      ['custom:42161', arb.address, `arbitrum:${arb.address.toLowerCase()}`],
    ] as const) {
      expect(majorPicture(network, address)).toBe(MAJOR_ICONS[key]);
      expect(majorPicture(network, address)).toBeTruthy();
    }
    await renderWithTheme(<TokenMark token={customToken('ethereum', LINK.address, 'LINK', 18)} />);
    await act(async () => {});
    expect(pictures()).toEqual([CARRIED]);
    expect(download).not.toHaveBeenCalled();
  });

  it('keeps the colour its logo gives to black: worked out from the picture carried, one for each', () => {
    // Chainlink's blue.
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(tokenLogoColour(customToken('ethereum', LINK.address, 'LINK', 18))!.slice(i, i + 2), 16));
    expect(b).toBeGreaterThan(180);
    expect(b).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(r);
    for (const key of Object.keys(MAJOR_ICONS)) {
      const [list, address] = key.split(':');
      const network = list === 'arbitrum' ? 'custom:42161' : list === 'robinhood' ? 'custom:4663' : list;
      expect([key, majorColour(`${network}:${address}`)]).toEqual([key, expect.stringMatching(/^#[0-9A-F]{6}$/)]);
    }
  });
});

describe('a token the list does not have', () => {
  it('is looked for on the public list, as before; it never gets another token’s picture for its ticker', async () => {
    mockAddress = OTHER;
    await renderWithTheme(<TokenAddScreen />);
    await act(async () => {});
    expect(screen.getByText('ChainLink Token')).toBeTruthy();
    expect(pictures()).toEqual([]);
    expect(download.mock.calls.map((c) => c[0])).toEqual([
      `https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/${OTHER}/logo.png`,
    ]);
  });

  it('has no picture and no colour of its own, nor has a token on a network with no list', () => {
    expect(majorPicture('ethereum', OTHER)).toBeNull();
    expect(majorPicture('custom:999', LINK.address)).toBeNull();
    expect(majorPicture('sepolia', LINK.address)).toBeNull();
    expect(majorColour(`ethereum:${OTHER.toLowerCase()}`)).toBeNull();
    expect(majorColour('ethereum:LINK')).toBeNull();
    expect(majorColour(`custom:999:${LINK.address.toLowerCase()}`)).toBeNull();
  });
});
