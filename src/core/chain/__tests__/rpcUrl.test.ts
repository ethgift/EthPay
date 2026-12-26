import { isNetworkId } from '../networks';
import { maskRpcUrl, normalizeRpcInput, probeChainId } from '../rpcUrl';

describe('own RPC endpoint', () => {
  it('accepts URLs and bare keys', () => {
    expect(normalizeRpcInput(' https://eth-mainnet.g.alchemy.com/v2/abc ', 'ethereum')).toBe('https://eth-mainnet.g.alchemy.com/v2/abc');
    expect(normalizeRpcInput('0123456789abcdef0123456789abcdef', 'polygon')).toBe('https://polygon-mainnet.infura.io/v3/0123456789abcdef0123456789abcdef');
    expect(normalizeRpcInput('AbCdEfGhIjKlMnOpQrStUvWxYz012_-9', 'ethereum')).toBe('https://eth-mainnet.g.alchemy.com/v2/AbCdEfGhIjKlMnOpQrStUvWxYz012_-9');
    // Alchemy's newer keys: their length is not told anywhere.
    for (const n of [20, 27, 32, 64]) {
      const key = `alch_${'aB3_-xYz'.repeat(16).slice(0, n)}`;
      expect(normalizeRpcInput(` ${key}\n`, 'ethereum')).toBe(`https://eth-mainnet.g.alchemy.com/v2/${key}`);
      expect(normalizeRpcInput(key, 'base')).toBe(`https://base-mainnet.g.alchemy.com/v2/${key}`);
      expect(normalizeRpcInput(key, 'custom-1')).toBeNull();
    }
    for (const s of ['alch_', 'alch_short', `alch_${'a'.repeat(129)}`, `alch_${'a'.repeat(20)}/../x`, `alch_${'a'.repeat(20)} b`, `alch_${'•'.repeat(20)}`]) expect(normalizeRpcInput(s, 'ethereum')).toBeNull();
    expect(normalizeRpcInput('http://insecure.example/rpc', 'ethereum')).toBeNull();
    expect(normalizeRpcInput('hello', 'ethereum')).toBeNull();
  });

  it('masks the key', () => {
    expect(maskRpcUrl('https://eth-mainnet.g.alchemy.com/v2/abcdefghijkl')).toBe('eth-mainnet.g.alchemy.com ••••ijkl');
  });

  it.each([
    ['https://rpc.example.com?apikey=SECRETSECRET1234', 'rpc.example.com ••••1234'],
    ['https://rpc.example.com#SECRETSECRET1234', 'rpc.example.com ••••1234'],
    ['https://rpc.example.com:443?k=SECRET/x?y=1234', 'rpc.example.com:443 ••••1234'],
    ['https://rpc.example.com/?apikey=SECRETSECRET1234', 'rpc.example.com ••••1234'],
    ['https://rpc.example.com/', 'rpc.example.com'],
    ['https://rpc.example.com', 'rpc.example.com'],
  ])('A4-I36: the key is masked wherever it begins: %s', (url, shown) => {
    expect(maskRpcUrl(url)).toBe(shown);
  });

  it('reads the chain id', async () => {
    const ok = (async () => ({ json: async () => ({ result: '0x89' }) })) as unknown as typeof fetch;
    const bad = (async () => {
      throw new Error('down');
    }) as unknown as typeof fetch;
    await expect(probeChainId('https://x.example', ok)).resolves.toBe(137);
    await expect(probeChainId('https://x.example', bad)).resolves.toBe('unreached');
  });

  it('no answer is told from an answer that is no chain id (C301)', async () => {
    const says = (status: number, body: string) => probeChainId('https://x.example', async () => new Response(body, { status }));
    await expect(says(429, '{}')).resolves.toBe('unreached');
    await expect(says(503, '')).resolves.toBe('unreached');
    // A wrong key: turned away, in words or in JSON.
    await expect(says(401, 'Must be authenticated!')).resolves.toBeNull();
    await expect(says(403, '{"error":{"code":-32000}}')).resolves.toBeNull();
    await expect(says(200, '{"result":"x"}')).resolves.toBeNull();
  });

  // A4-I38: what is taken here can be added, so it must be a number the app can then choose.
  it.each<[string, number | null]>([
    ['-5', null],
    ['0x0', null],
    ['0', null],
    ['0x1', 1],
    ['0x9a697f88076c8', 2716446429837000],
    ['0x1fffffffffffff', Number.MAX_SAFE_INTEGER],
    ['0x20000000000000', null],
  ])('the chain id %s is read as %s, and what is taken is a network id', async (result, id) => {
    const answers = (async () => ({ json: async () => ({ result }) })) as unknown as typeof fetch;
    await expect(probeChainId('https://x.example', answers)).resolves.toBe(id);
    if (id !== null) expect(isNetworkId(`custom:${id}`)).toBe(true);
  });
});
