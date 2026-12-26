import { fireEvent, screen } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import { inProgress, type TxRecord } from '@/core/activity/activity';
import { renderWithTheme } from '@/test/render';

import { InProgressCard, ShopPaymentCard } from '../InProgressCard';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }));

const ME = '0x00000000000000000000000000000000000000Aa' as Address;
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
let seq = 0;
const tx = (p: Partial<TxRecord>): TxRecord => ({ id: `t${++seq}`, network: 'ethereum', from: ME, fn: '送金', site: null, at: seq, state: 'waiting', hashes: [], ...p });

describe('InProgressCard (Home)', () => {
  it('says how many of the account\'s transactions are on their way or waiting, and opens the history', async () => {
    const onPress = jest.fn();
    await renderWithTheme(<InProgressCard count={3} onPress={onPress} />);
    expect(screen.getByText('進行中の取引があります（3 件）')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: '進行中の取引があります（3 件）' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('is not there when there are none', async () => {
    await renderWithTheme(<InProgressCard count={0} onPress={() => {}} />);
    expect(screen.queryByTestId('in-progress-card')).toBeNull();
  });

  it('counts what is out and what waits, of this account on this network, whatever asked for it', () => {
    const list = [
      tx({ state: 'sent', nonce: 7, hashes: [hash(1)], kind: 'send' }),
      tx({ state: 'sent', nonce: 8, hashes: [hash(2)], kind: 'coupon', delivery: 'unknown' }),
      tx({ state: 'waiting', site: 'example.org' }),
      tx({ state: 'done', nonce: 6, hashes: [hash(3)] }),
      tx({ state: 'sent', nonce: 1, hashes: [hash(4)], network: 'base' }),
      tx({ state: 'sent', nonce: 1, hashes: [hash(5)], from: '0x00000000000000000000000000000000000000bB' }),
    ];
    expect(inProgress(list, ME, 'ethereum')).toHaveLength(3);
  });
});

describe('ShopPaymentCard (Home, 2026-12-16)', () => {
  it('says a payment to a shop is under way with its amount, and opens its payment QR again when there is one', async () => {
    const onPress = jest.fn();
    await renderWithTheme(<ShopPaymentCard amount="7 EPT" until="12:34" onPress={onPress} />);
    expect(screen.getByText('お店への支払いが進行中です')).toBeTruthy();
    expect(screen.getByText('7 EPT')).toBeTruthy();
    expect(screen.getByText('タップすると、支払いQRコードをもう一度出せます')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'お店への支払いが進行中です 7 EPT 12:34 まで、払い直さないでください' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('without one (the app was started again): says it turns to paid by itself, and is not a button', async () => {
    await renderWithTheme(<ShopPaymentCard amount="7 EPT" until="12:34" from="アドレス 2・Ethereum" />);
    expect(screen.getByText('お店が送ると、自動で支払い済みになります')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    // A4-L72: until when not to pay again, and which address paid when it is not the one in use.
    expect(screen.getByText('12:34 まで、払い直さないでください')).toBeTruthy();
    expect(screen.getByText('アドレス 2・Ethereum')).toBeTruthy();
  });
});
