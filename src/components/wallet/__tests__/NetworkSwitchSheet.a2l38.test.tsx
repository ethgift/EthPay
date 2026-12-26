/**
 * A2-L38 (docs/security/AUDIT_2026-12-11.md): the question asked before a payment request moves the wallet to another
 * network (audit L29) was never answered when its screen went away while it was open, so the request waited for good.
 * It is now answered no as the screen goes: nothing changes, as with やめる. An answer already given stays as it was.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { NETWORKS } from '@/core/chain/networks';
import { renderWithTheme } from '@/test/render';

import { useSwitchQuestion } from '../NetworkSwitchSheet';

// For the sheet, which reaches the router through the parts it is made of.
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }), router: { back: jest.fn(), push: jest.fn() } }));

const QUESTION = /ネットワークを切り替えて支払いますか/;

/** The answer the question gave, once it gave one. */
const said: { answer?: boolean } = {};

/** A screen that asks, as the scanner and 送り先 do for a request for another network. */
function Probe() {
  const q = useSwitchQuestion();
  const ask = () => {
    void q.ask({ want: NETWORKS.base, current: NETWORKS.ethereum }).then((yes) => {
      said.answer = yes;
    });
  };
  return (
    <>
      <Text accessibilityRole="button" onPress={ask}>
        ask
      </Text>
      {q.sheet}
    </>
  );
}

const press = async (text: string | RegExp) => {
  await act(async () => {
    fireEvent.press(screen.getByText(text));
  });
};

beforeEach(() => {
  delete said.answer;
});

describe('the network question and its screen going away (audit A2-L38)', () => {
  it('a question still open when its screen goes away is answered no', async () => {
    await renderWithTheme(<Probe />);
    await press('ask');
    expect(screen.getByText(QUESTION)).toBeTruthy();
    expect(said).toEqual({});
    await screen.unmount();
    await act(async () => {});
    expect(said).toEqual({ answer: false });
  });

  it('切り替えて支払う before the screen goes: the answer stays yes', async () => {
    await renderWithTheme(<Probe />);
    await press('ask');
    await press('切り替えて支払う');
    expect(said).toEqual({ answer: true });
    await screen.unmount();
    await act(async () => {});
    expect(said).toEqual({ answer: true });
  });
});
