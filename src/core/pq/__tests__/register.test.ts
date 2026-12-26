/**
 * Public test vectors only: BIP-39's "abandon ... art" phrase, which holds
 * no funds, and the Hardhat/Foundry development address.
 */
import { seedFromMnemonic } from '@/core/wallet/derive';

import { deriveTwiceAndProve, derivePublicKey, type CheckedKey, type RootSource } from '../derive';
import { rootFromSeed } from '../hbkd';
import { registerNewKey, REGISTER_STEPS, type RegisterDeps, type RegisterInput, type RegisterStep, type StepState } from '../register';
import { memoryKeyRegistry, type KeyRegistry } from '../registry';
import { proveKeyPair } from '../selfTest';
import { slhDsaKeyPair } from '../slhDsa';

const ABANDON_ART = `${'abandon '.repeat(23)}art`;
const LEGAL = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
// The fast parameter set keeps these tests short; the wallet's own key type is covered in hbkd.test.ts.
const FAST = 'SLH-DSA-SHAKE-128f';
const A0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';

/** A RootSource as derive.ts asks for: a fresh root for every call, wiped afterwards. */
function rootSource(...phrases: string[]): RootSource & { calls: () => number; wiped: () => boolean } {
  let calls = 0;
  let allWiped = true;
  const source = (async (fn) => {
    const root = rootFromSeed(seedFromMnemonic(phrases[Math.min(calls, phrases.length - 1)]));
    calls++;
    try {
      return await fn(root);
    } finally {
      root.fill(0);
      allWiped = allWiped && root.every((b) => b === 0);
    }
  }) as RootSource & { calls: () => number; wiped: () => boolean };
  source.calls = () => calls;
  source.wiped = () => allWiped;
  return source;
}

describe('the checks on a key before it is registered', () => {
  it('derives twice from the vault, separately, and proves the pair with a signature', async () => {
    const withRoot = rootSource(ABANDON_ART);
    const r = await deriveTwiceAndProve(withRoot, FAST, 0);
    // ERC-8499 test value for this phrase, key type and account 0.
    expect(r.publicKey).toBe('0xb5deb0a4a71c25b9dbaf6f870b09470e6a193927b7519f45abde3cc062c9751b');
    expect(r).toMatchObject({ agree: true, signed: true, how: 'js' });
    expect(withRoot.calls()).toBe(2);
    expect(withRoot.wiped()).toBe(true);
    expect(await derivePublicKey(rootSource(ABANDON_ART), FAST, 0)).toBe(r.publicKey);
  });

  it('notices when the second derivation does not give the same key', async () => {
    const r = await deriveTwiceAndProve(rootSource(ABANDON_ART, LEGAL), FAST, 0);
    expect(r.agree).toBe(false);
    expect(r.signed).toBe(false);
  });

  it('refuses a public key that is not the secret key’s own', async () => {
    const root = rootFromSeed(seedFromMnemonic(ABANDON_ART));
    const mine = slhDsaKeyPair(root, FAST, 0);
    const other = slhDsaKeyPair(root, FAST, 1);
    expect(await proveKeyPair(FAST, mine.secretKey, mine.publicKey)).toEqual({ pair: true, signature: true, how: 'js' });
    expect(await proveKeyPair(FAST, mine.secretKey, other.publicKey)).toMatchObject({ pair: false, signature: false });
    // The public half was swapped inside the secret key as well: only making the key again shows it.
    const forged = new Uint8Array(mine.secretKey);
    forged.set(other.publicKey.subarray(16), 48);
    const claimed = new Uint8Array(mine.publicKey);
    claimed.set(other.publicKey.subarray(16), 16);
    expect(await proveKeyPair(FAST, forged, claimed)).toMatchObject({ pair: false, signature: false });
    expect(await proveKeyPair('xmss', mine.secretKey, mine.publicKey)).toMatchObject({ pair: false });
    expect(await proveKeyPair(FAST, mine.secretKey.subarray(1), mine.publicKey)).toMatchObject({ pair: false });
  });
});

describe('registering a new key', () => {
  const PICKED = `0x${'ab'.repeat(32)}`;
  const input: RegisterInput = { address: A0, keyType: FAST, number: 3, picked: PICKED, before: null };
  const good: CheckedKey = { publicKey: PICKED, agree: true, signed: true, how: 'js' };

  function setup(over: Partial<RegisterDeps> = {}) {
    const registry = memoryKeyRegistry();
    const log: string[] = [];
    const steps: [RegisterStep, StepState][] = [];
    const deps: RegisterDeps = {
      registry,
      backedUp: () => true,
      deriveTwiceAndProve: async () => good,
      isUsed: async () => false,
      markStarted: () => void log.push('mark'),
      unmarkStarted: () => void log.push('unmark'),
      finish: () => void log.push('finish'),
      onStep: (s, state) => void steps.push([s, state]),
      ...over,
    };
    return { registry, log, steps, deps };
  }

  it('runs every check in order, registers, reads back, and only then notes it on the address', async () => {
    const { registry, log, steps, deps } = setup();
    expect(await registerNewKey(input, deps)).toEqual({ ok: true });
    expect(await registry.readRegisteredKey(A0)).toEqual({ keyType: FAST, publicKey: PICKED });
    expect(log).toEqual(['mark', 'finish']);
    expect(steps.filter(([, s]) => s === 'ok').map(([s]) => s)).toEqual([...REGISTER_STEPS]);
    expect(steps.filter(([, s]) => s === 'running').map(([s]) => s)).toEqual([...REGISTER_STEPS]);
  });

  it('marks the number as used before the key is sent', async () => {
    const order: string[] = [];
    const registry = memoryKeyRegistry();
    const spy: KeyRegistry = { ...registry, registerKey: async (a, k) => (order.push('send'), registry.registerKey(a, k)) };
    const { deps } = setup({ registry: spy, markStarted: () => void order.push('mark') });
    await registerNewKey(input, deps);
    expect(order).toEqual(['mark', 'send']);
  });

  const stops = async (over: Partial<RegisterDeps>, at: RegisterStep, failure: string, before?: (s: ReturnType<typeof setup>) => void) => {
    const s = setup(over);
    before?.(s);
    const r = await registerNewKey(input, s.deps);
    expect(r).toEqual({ ok: false, step: at, failure });
    expect(s.steps.at(-1)).toEqual([at, 'failed']);
    return s;
  };

  it('stops without a backup of the phrase', async () => {
    const s = await stops({ backedUp: () => false }, 'backup', 'no-backup');
    expect(s.log).toEqual([]);
    expect(await s.registry.readRegisteredKey(A0)).toBeNull();
  });

  it('stops when the two derivations disagree, or differ from the key that was picked', async () => {
    await stops({ deriveTwiceAndProve: async () => ({ ...good, agree: false }) }, 'derive', 'derivation-mismatch');
    await stops({ deriveTwiceAndProve: async () => ({ ...good, publicKey: `0x${'cd'.repeat(32)}` }) }, 'derive', 'derivation-mismatch');
    const s = await stops({ deriveTwiceAndProve: async () => Promise.reject(new Error('locked')) }, 'derive', 'derivation-mismatch');
    expect(s.log).toEqual([]);
  });

  it('accepts the picked key in another letter case', async () => {
    const { deps } = setup({ deriveTwiceAndProve: async () => ({ ...good, publicKey: PICKED.toUpperCase().replace('0X', '0x') }) });
    expect(await registerNewKey(input, deps)).toEqual({ ok: true });
  });

  it('stops when the trial signature does not verify', async () => {
    const s = await stops({ deriveTwiceAndProve: async () => ({ ...good, signed: false }) }, 'self-test', 'self-test-failed');
    expect(s.log).toEqual([]);
  });

  it('stops when the number turns out to be used, or cannot be looked up', async () => {
    await stops({ isUsed: async () => true }, 'unused', 'already-used');
    const s = await stops({ isUsed: async () => Promise.reject(new Error('offline')) }, 'unused', 'already-used');
    expect(s.log).toEqual([]);
    expect(await s.registry.readRegisteredKey(A0)).toBeNull();
  });

  it('stops when the address got another key since the list was shown', async () => {
    const s = await stops({}, 'unused', 'address-changed', (x) => x.registry.plant(A0, { keyType: FAST, publicKey: `0x${'ee'.repeat(32)}` }));
    expect(s.log).toEqual([]);
    expect(await s.registry.readRegisteredKey(A0)).toEqual({ keyType: FAST, publicKey: `0x${'ee'.repeat(32)}` });
  });

  it('replaces a key the address already had, when that is what was shown', async () => {
    const old = { keyType: FAST, publicKey: `0x${'ee'.repeat(32)}` };
    const { registry, deps } = setup();
    registry.plant(A0, old);
    expect(await registerNewKey({ ...input, before: old }, deps)).toEqual({ ok: true });
    expect(await registry.readRegisteredKey(A0)).toEqual({ keyType: FAST, publicKey: PICKED });
  });

  it('gives the number back when the registry refuses and the address is unchanged', async () => {
    const registry = memoryKeyRegistry();
    const refusing: KeyRegistry = { ...registry, registerKey: async () => Promise.reject(new Error('no')) };
    const s = await stops({ registry: refusing }, 'register', 'refused');
    expect(s.log).toEqual(['mark', 'unmark']);
  });

  it('keeps the number marked when the registry failed but the key landed anyway, or cannot be read', async () => {
    const landed = memoryKeyRegistry();
    const half: KeyRegistry = {
      ...landed,
      registerKey: async (a, k) => {
        await landed.registerKey(a, k);
        throw new Error('timeout');
      },
    };
    expect((await stops({ registry: half }, 'register', 'refused')).log).toEqual(['mark']);

    const dark = memoryKeyRegistry();
    let reads = 0;
    const blind: KeyRegistry = {
      ...dark,
      readRegisteredKey: async (a) => (reads++ === 0 ? dark.readRegisteredKey(a) : Promise.reject(new Error('offline'))),
      registerKey: async () => Promise.reject(new Error('no')),
    };
    expect((await stops({ registry: blind }, 'register', 'refused')).log).toEqual(['mark']);
  });

  it('does not note the key on the address when the read-back shows something else', async () => {
    const registry = memoryKeyRegistry();
    const lying: KeyRegistry = { ...registry, registerKey: async (a) => registry.registerKey(a, { keyType: FAST, publicKey: `0x${'00'.repeat(32)}` }) };
    const s = await stops({ registry: lying }, 'read-back', 'read-back-mismatch');
    expect(s.log).toEqual(['mark']);

    const silent: KeyRegistry = { ...registry, registerKey: async () => {} };
    registry.plant(A0, null);
    expect((await stops({ registry: silent }, 'read-back', 'read-back-mismatch')).log).toEqual(['mark']);
  });
});
