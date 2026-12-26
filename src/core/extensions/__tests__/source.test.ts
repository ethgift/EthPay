import { fakeSourcify, IMPL, PLAIN, PROXY, UNKNOWN } from '../__fixtures__/sourcify';
import { DEV_VAULT } from '../devFixture';
import { signatureOf } from '../recipe';
import { canonicalSignature, createSourceBook, fetchSourceFiles, lookUpSource } from '../source';

describe('published source of a contract', () => {
  it('reads name, match and usable functions of a verified contract', async () => {
    const { fetcher, calls } = fakeSourcify();
    const r = await lookUpSource(fetcher, 1, PLAIN.toLowerCase());
    expect(calls[0]).toBe(`https://sourcify.dev/server/v2/contract/1/${PLAIN}?fields=abi,compilation.name,proxyResolution`);
    expect(r.status).toBe('verified');
    if (r.status !== 'verified') return;
    expect(r.source).toMatchObject({ address: PLAIN, name: 'Vault', match: 'exact' });
    // Events, the constructor and a function with a type no recipe can fill are left out; legacy ABI fields are dropped.
    expect(r.source.functions.map(signatureOf)).toEqual(['deposit(uint256,address)', 'deposit(uint256)', 'previewDeposit(uint256)', 'vote(uint256,bool)', 'approve(address,uint256)']);
    expect(r.source.functions[0].inputs[0]).toEqual({ name: 'assets', type: 'uint256' });
  });

  it('tells a proxy and where its code really is', async () => {
    const r = await lookUpSource(fakeSourcify().fetcher, 1, PROXY);
    expect(r).toMatchObject({ status: 'verified', source: { match: 'partial', name: 'TransparentProxy', implementation: { address: IMPL, name: 'Vault' } } });
  });

  it('says so when a contract is not published, the chain is not covered, or nobody answers', async () => {
    const { fetcher } = fakeSourcify();
    expect(await lookUpSource(fetcher, 1, UNKNOWN)).toEqual({ status: 'unverified' });
    expect(await lookUpSource(fetcher, 31337, PLAIN)).toEqual({ status: 'unsupported-chain' });
    expect(await lookUpSource(fetcher, 1, 'not an address')).toEqual({ status: 'unverified' });
    expect(await lookUpSource(async () => Promise.reject(new Error('offline')), 1, PLAIN)).toEqual({ status: 'failed' });
    expect(await lookUpSource(async () => ({ status: 200, json: async () => 'nonsense' }), 1, PLAIN)).toEqual({ status: 'failed' });
    expect(await lookUpSource(async () => ({ status: 429, json: async () => ({}) }), 1, PLAIN)).toEqual({ status: 'failed' });
  });

  it('fetches the source files only when asked', async () => {
    const files = await fetchSourceFiles(fakeSourcify().fetcher, 1, PLAIN);
    expect(files).toEqual([
      { path: 'src/Vault.sol', content: 'contract Vault { /* … */ }' },
      { path: 'src/lib/Math.sol', content: 'library Math {}' },
    ]);
    expect(await fetchSourceFiles(fakeSourcify().fetcher, 1, UNKNOWN)).toBeNull();
  });
});

describe('what a conversation knows about contracts', () => {
  it('asks for each contract once', async () => {
    const { fetcher, calls } = fakeSourcify();
    const book = createSourceBook({ fetcher, chainId: 1 });
    await book.get(PLAIN);
    await book.get(PLAIN.toLowerCase());
    await book.functionOf(PLAIN, 'vote(uint256,bool)');
    expect(calls).toHaveLength(1);
  });

  it('finds a function by signature, however it is written, or by a name only one function has', async () => {
    const book = createSourceBook({ fetcher: fakeSourcify().fetcher, chainId: 1 });
    for (const written of ['vote(uint256,bool)', 'function vote(uint256 proposal, bool support)', ' vote( uint , bool ) ', 'vote']) {
      const r = await book.functionOf(PLAIN, written);
      expect('fn' in r && signatureOf(r.fn)).toBe('vote(uint256,bool)');
    }
    const two = await book.functionOf(PLAIN, 'deposit');
    expect('problem' in two && two.problem).toContain('names several functions');
    const none = await book.functionOf(PLAIN, 'withdraw(uint256)');
    expect('problem' in none && none.problem).toContain('has no function "withdraw(uint256)"');
  });

  it('looks behind a proxy for the function, and refuses what has no published source', async () => {
    const book = createSourceBook({ fetcher: fakeSourcify().fetcher, chainId: 1 });
    const r = await book.functionOf(PROXY, 'deposit(uint256,address)');
    // The function comes from the implementation; the contract called stays the proxy.
    expect('fn' in r && r.source.address).toBe(PROXY);
    const unknown = await book.functionOf(UNKNOWN, 'deposit(uint256)');
    expect('problem' in unknown && unknown.problem).toContain('no published, verified source');
    const offline = createSourceBook({ fetcher: async () => Promise.reject(new Error('x')), chainId: 1 });
    expect('problem' in (await offline.functionOf(PLAIN, 'vote'))).toBe(true);
  });

  it('lets the fixture answer for the development chain only when told to', async () => {
    const { fetcher, calls } = fakeSourcify();
    const dev = createSourceBook({ fetcher, chainId: 31337, fixture: true });
    expect(await dev.get(DEV_VAULT)).toMatchObject({ status: 'verified', source: { name: 'MockVault', match: 'fixture' } });
    expect(calls).toHaveLength(0);
    // Without the switch (a release build), the development chain has no source at all.
    const release = createSourceBook({ fetcher, chainId: 31337 });
    expect(await release.get(DEV_VAULT)).toEqual({ status: 'unsupported-chain' });
    // And the fixture never answers for another chain.
    const mainnet = createSourceBook({ fetcher, chainId: 1, fixture: true });
    expect(await mainnet.get(DEV_VAULT)).toEqual({ status: 'unverified' });
  });

  it('writes signatures one way', () => {
    expect(canonicalSignature('f((uint256 a, address b)[] xs, uint y)')).toBe('f((uint256,address)[],uint256)');
    expect(canonicalSignature('poke()')).toBe('poke()');
    expect(canonicalSignature('poke')).toBe('poke');
  });
});
