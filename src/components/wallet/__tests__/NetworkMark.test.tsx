import { act, fireEvent, screen } from '@testing-library/react-native';

import { NETWORK_ICONS } from '@/core/chain/networkIcons';
import { customNetwork, NETWORKS } from '@/core/chain/networks';
import { renderWithTheme } from '@/test/render';

import { NetworkButton, NetworkMark, networkIcon } from '../NetworkMark';

/**
 * The owner's request of 2026-12-18: Home's network button shows only the network's picture (its name when it has
 * none), and the networks sheet shows every network's picture. The pictures are carried in the app.
 */
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }));

/** How many pictures are drawn. */
const { readdirSync } = jest.requireActual('fs') as { readdirSync(path: string): string[] };

const pictures = () => {
  let n = 0;
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    const el = node as { type?: string; children?: unknown };
    if (el.type === 'Image') n += 1;
    walk(el.children);
  };
  walk(screen.toJSON());
  return n;
};

const added = (chainId: number, name: string) => customNetwork({ chainId, name, rpc: 'https://rpc.example.org', symbol: 'ETH' });

describe('the pictures of the networks', () => {
  it('every built-in network but the local one has its picture; Arbitrum and Robinhood Chain have theirs once added', () => {
    for (const id of ['ethereum', 'polygon', 'base', 'sepolia'] as const) expect(networkIcon(NETWORKS[id])).toBeTruthy();
    expect(networkIcon(added(42161, 'Arbitrum'))).toBe(NETWORK_ICONS[42161]);
    expect(networkIcon(added(4663, 'Robinhood Chain'))).toBe(NETWORK_ICONS[4663]);
    // The developer's own chain and a chain the app does not know: the letter.
    expect(networkIcon(NETWORKS.local)).toBeNull();
    expect(networkIcon(added(12345, 'My chain'))).toBeNull();
  });

  it('are files in the app, one for each listed chain: nothing is fetched', () => {
    const files = readdirSync('assets/networks').sort();
    expect(files).toEqual(Object.keys(NETWORK_ICONS).map((id) => `${id}.webp`).sort());
  });

  it("a mark is the network's picture", async () => {
    await renderWithTheme(<NetworkMark network={NETWORKS.base} size={44} ground="#EEE" ink="#000" />);
    expect(pictures()).toBe(1);
    expect(screen.queryByText('B')).toBeNull();
  });

  it("a network with no picture: its letter", async () => {
    await renderWithTheme(<NetworkMark network={added(12345, 'my chain')} size={44} ground="#EEE" ink="#000" />);
    expect(pictures()).toBe(0);
    expect(screen.getByText('M')).toBeTruthy();
  });
});

describe("Home's network button", () => {
  it('shows only the picture, is read out as the name, is at least 44 pt and opens the networks', async () => {
    const onPress = jest.fn();
    await renderWithTheme(<NetworkButton network={NETWORKS.ethereum} live onPress={onPress} />);
    const button = screen.getByRole('button', { name: 'Ethereum' });
    expect(screen.queryByText('Ethereum')).toBeNull();
    expect(pictures()).toBe(1);
    const style = Object.assign({}, ...[button.props.style].flat(Infinity).filter(Boolean));
    expect(style.width).toBeGreaterThanOrEqual(44);
    expect(style.height).toBeGreaterThanOrEqual(44);
    await act(async () => {
      fireEvent.press(button);
    });
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('a network with no picture shows its name, as before', async () => {
    await renderWithTheme(<NetworkButton network={added(12345, 'My chain')} live={false} onPress={jest.fn()} />);
    expect(screen.getByText('My chain')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'My chain' })).toBeTruthy();
  });
});
