/**
 * Audit A3-I6 (docs/security/AUDIT_2026-12-13.md; PoC docs/security/poc/2026-12-13/lock/pinTriesRace.poc.test.tsx,
 * expectations reversed): the wrong-PIN count (D53) was read, raised by one and written back with no lock around it,
 * so tries at the same time all read the same count: N of them counted as one and none met the wait. Now the vault
 * runs the tries on one storage one after another, and the PIN pad does not start a second check when a key press
 * comes before it re-renders after the sixth digit.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { PinPad, type PinResult } from '@/components/wallet/PinPad';
import { parseAttempts, type Clock } from '@/core/vault/attempts';
import { memoryStorage } from '@/core/vault/storage';
import { Vault } from '@/core/vault/vault';
import { renderWithTheme } from '@/test/render';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

const FAST = { alg: 'argon2id' as const, m: 64, t: 1, p: 1 };
const PIN = '482913';

function setup() {
  const c: Clock = { wall: 1_000_000, boot: 'run-1', mono: 5_000 };
  const storage = memoryStorage();
  const vault = new Vault({ storage, clock: () => ({ ...c }), kdf: FAST });
  return { vault, storage, c };
}

describe('A3-I6: PIN tries at the same time are each counted', () => {
  it('after the 3 free mistakes, 10 tries at once: one is checked, the rest are told to wait, the right PIN does not open', async () => {
    const { vault, storage, c } = setup();
    (await vault.create(PIN)).lock();
    for (const wrong of ['111111', '222222', '333333']) expect((await vault.unlockWithPin(wrong)).ok).toBe(false);
    // The right PIN is last, so the 4th wrong try (the first of these) earns the wait before it is reached.
    const guesses = [...Array.from({ length: 9 }, (_, d) => `70000${d}`), PIN];
    const results = await Promise.all(guesses.map((g) => vault.unlockWithPin(g)));
    expect(results.filter((r) => r.ok)).toHaveLength(0);
    expect(results.filter((r) => !r.ok && r.reason === 'wrong')).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.reason === 'wait')).toHaveLength(9);
    expect(parseAttempts(await storage.get('vault.attempts'), c).failures).toBe(4);
  });

  it('two vaults on the same storage take turns too', async () => {
    const { vault, storage, c } = setup();
    (await vault.create(PIN)).lock();
    const other = new Vault({ storage, clock: () => ({ ...c }), kdf: FAST });
    const results = await Promise.all(Array.from({ length: 4 }, (_, d) => (d % 2 ? other : vault).unlockWithPin(`70000${d}`)));
    expect(results.every((r) => !r.ok && r.reason === 'wrong')).toBe(true);
    expect(parseAttempts(await storage.get('vault.attempts'), c).failures).toBe(4);
  });

  it('a try that throws does not stop the ones after it', async () => {
    const { vault, storage } = setup();
    (await vault.create(PIN)).lock();
    const set = storage.set.bind(storage);
    let fail = true;
    storage.set = async (...a: Parameters<typeof storage.set>) => {
      if (fail && a[0] === 'vault.attempts') {
        fail = false;
        throw new Error('ERR_SECURESTORE_STORAGE_FULL');
      }
      return set(...a);
    };
    const [first, second] = await Promise.allSettled([vault.unlockWithPin('700001'), vault.unlockWithPin(PIN)]);
    expect(first.status).toBe('rejected');
    expect(second.status === 'fulfilled' && second.value.ok).toBe(true);
  });
});

describe('A3-I6: the PIN pad starts one check for one sixth digit', () => {
  it('five digits, then 7 and 8 handled in one batch: one check starts', async () => {
    const tried: string[] = [];
    const onSubmit = jest.fn(async (pin: string): Promise<PinResult> => {
      tried.push(pin);
      await new Promise((r) => setTimeout(r, 200));
      return { kind: 'wrong' };
    });
    await renderWithTheme(<PinPad title="暗証番号" onSubmit={onSubmit} />);
    for (const d of '48291') {
      await act(async () => {
        fireEvent.press(screen.getByRole('button', { name: d }));
      });
    }
    // The keys' click handlers as they are after the fifth digit: both run before React renders again.
    const handler = (d: string) => {
      const host = screen.getByRole('button', { name: d });
      const onClick = (host.props as { onClick?: (e: unknown) => void }).onClick;
      if (typeof onClick !== 'function') throw new Error('no onClick on the key');
      return () => onClick({ nativeEvent: {}, persist() {}, isDefaultPrevented: () => false, currentTarget: null, target: null });
    };
    const [seven, eight] = [handler('7'), handler('8')];
    await act(async () => {
      seven();
      eight();
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(tried).toEqual(['482917']);
    // After a wrong PIN the pad takes keys again.
    for (const d of '111111') {
      await act(async () => {
        fireEvent.press(screen.getByRole('button', { name: d }));
      });
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(tried).toEqual(['482917', '111111']);
  });
});
