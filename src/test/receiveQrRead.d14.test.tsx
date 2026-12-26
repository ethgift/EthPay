/**
 * 2-2 受け取る: the QR can be read at every width it may have. It gives way to the whole address (the owner's decision D14 of
 * 2026-12-24) from 268 to 216, and to 208 with an amount, while the mark in its middle stays 60 wide. The code of an
 * address alone has the fewest squares of all: at 216 the mark hid more of it than error correction "Q" can mend, and with
 * JPYC's mark no reader could read about every second address (found 2026-12-24).
 *
 * The real screen draws the code; its squares, their size and the mark's tile are taken from what it drew, and a real
 * reader (zxing, which expo-camera brings) reads the picture, sharp, straight and three pixels to a px.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import ReceiveScreen from '@/app/receive';
import { PHONES, type Phone } from '@/test/heights';
import { renderWithTheme } from '@/test/render';

type Picture = { data: Uint8ClampedArray; width: number; height: number };
type Reader = {
  prepareZXingModule(o: { overrides: { wasmBinary: unknown } }): void;
  readBarcodes(p: Picture, o: object): Promise<{ isValid: boolean; text: string }[]>;
};
const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string): { buffer: unknown } };
const zxing = jest.requireActual('zxing-wasm/reader') as Reader;

// The first ten accounts of the test phrase every local chain starts with: known to all, never used for money.
const ADDRESSES = [
  '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
  '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65',
  '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc',
  '0x976EA74026E726554dB657fA54763abd0C3a0aa9',
  '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
  '0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f',
  '0xa0Ee7A142d267C1f36714E4a8F75612F20a79720',
];
const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';

let mockAddress = ADDRESSES[0];
let mockPhone: Phone;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => ({ ...mockPhone, scale: 2 }) }));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context/jest/mock').default,
  useSafeAreaInsets: () => ({ top: mockPhone.top, bottom: mockPhone.bottom, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }), useLocalSearchParams: () => ({}) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({
    accounts: {
      wallets: [{ id: 'w1', kind: 'mnemonic', backup: 'paper', createdAt: 1 }],
      accounts: [{ id: 'a1', walletId: 'w1', index: 0, address: mockAddress, name: 'わたし', icon: 'user', color: 'blue' }],
      activeId: 'a1',
    },
    activeStatus: 'ok',
  }),
}));
jest.mock('@/wallet/chainState', () => ({
  useNetwork: () => [{ id: 'ethereum', name: 'Ethereum', chain: { id: 1 } }, jest.fn()],
  useTokens: () => [{ id: 'ethereum:JPYC', network: 'ethereum', symbol: 'JPYC', note: '', decimals: 18, address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', mark: '¥' }],
}));

type Node = { props: Record<string, unknown>; children: (Node | string)[]; parent: Node | null };
const find = (node: Node, ok: (n: Node) => boolean): Node | null => {
  if (ok(node)) return node;
  for (const c of node.children) {
    const hit = typeof c === 'string' ? null : find(c, ok);
    if (hit) return hit;
  }
  return null;
};

/** What stands on the screen: the white square with the code's squares, and over them the mark's tile. */
function drawn(): Picture & { size: number } {
  const mark = screen.getByTestId('qr-mark', { includeHiddenElements: true }) as unknown as Node;
  const tile = StyleSheet.flatten(mark.props.style as object) as { width: number; borderRadius: number };
  const white = mark.parent!;
  const { width: size } = StyleSheet.flatten(white.props.style as object) as { width: number };
  const box = find(white, (n) => n.props.vbWidth !== undefined)!;
  const inner = Number(box.props.bbWidth ?? box.props.width);
  const square = inner / Number(box.props.vbWidth);
  const quiet = -Number(box.props.minX);
  const dark = new Set([...String(find(white, (n) => typeof n.props.d === 'string')!.props.d).matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map((m) => `${m[1]},${m[2]}`));
  const scale = 3;
  const width = Math.round(size * scale);
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  const half = tile.width / 2;
  const flat = half - tile.borderRadius;
  const from = (size - inner) / 2;
  for (let j = 0; j < width; j++) {
    for (let i = 0; i < width; i++) {
      const [x, y] = [(i + 0.5) / scale, (j + 0.5) / scale];
      const [ax, ay] = [Math.abs(x - size / 2), Math.abs(y - size / 2)];
      const under = ax <= half && ay <= half && (ax <= flat || ay <= flat || (ax - flat) ** 2 + (ay - flat) ** 2 <= tile.borderRadius ** 2);
      // Under the tile nothing of the code is seen. JPYC's tile is white, its symbol a blue disc of 28 in the middle.
      const black = under ? Math.hypot(ax, ay) <= 14 : dark.has(`${Math.floor((x - from) / square) - quiet},${Math.floor((y - from) / square) - quiet}`);
      if (black) data.fill(0, (j * width + i) * 4, (j * width + i) * 4 + 3);
    }
  }
  return { data, width, height: width, size };
}

/** Its width on this phone, and what another phone reads. */
async function read(phone: Phone, address: string, asking = false) {
  mockPhone = phone;
  mockAddress = address;
  const { unmount } = await renderWithTheme(<ReceiveScreen />);
  if (asking) {
    await act(async () => fireEvent.press(screen.getByText('金額を決めて請求する')));
    await act(async () => fireEvent.press(await screen.findByText('5')));
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'この金額で請求する' })));
  }
  const picture = drawn();
  await unmount();
  const [hit] = await zxing.readBarcodes(picture, { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 1 });
  return { size: picture.size, text: hit?.isValid ? hit.text : null };
}

beforeAll(() => {
  zxing.prepareZXingModule({ overrides: { wasmBinary: readFileSync('node_modules/zxing-wasm/dist/reader/zxing_reader.wasm').buffer } });
});

const TALL = PHONES['iPhone 17 (402 x 874)'];
/** The lowest on which the buttons are still pinned: here the QR of the address alone is at its smallest. */
const LOWEST = { ...PHONES['Android, 360 x 780 with the three buttons'], height: 778 };

it.each([
  [268, TALL],
  [216, LOWEST],
])('%i wide, the address alone: every one can be read', async (size, phone) => {
  const seen = [];
  for (const address of ADDRESSES) seen.push(await read(phone, address));
  expect(seen).toEqual(ADDRESSES.map((text) => ({ size, text })));
}, 60_000);

it.each([
  [227, TALL],
  [208, PHONES['iPhone SE (375 x 667)']],
])("%i wide, a token's request: it can be read", async (size, phone) => {
  for (const address of ADDRESSES.slice(0, 3)) {
    expect(await read(phone, address, true)).toEqual({ size, text: `ethereum:${JPYC}@1/transfer?address=${address}&uint256=5000000000000000000` });
  }
}, 60_000);
