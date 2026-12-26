import { checkRpcHost, knownProvider, rpcCompany } from '../rpcHosts';

// Audit H3 / R2-L2 (auth-gates-rpc.md §5, D80): any https host with a dot was taken, a look-alike included.
describe('checkRpcHost', () => {
  it('names the five providers EthPay knows', () => {
    expect(checkRpcHost('https://eth-mainnet.g.alchemy.com/v2/xxxx')).toEqual({ ok: true, known: 'Alchemy', host: 'eth-mainnet.g.alchemy.com' });
    expect(checkRpcHost('https://mainnet.infura.io/v3/xxxx')).toMatchObject({ ok: true, known: 'Infura' });
    expect(checkRpcHost('https://wild-dawn.quiknode.pro/abc/')).toMatchObject({ ok: true, known: 'QuickNode' });
    expect(checkRpcHost('https://wild-dawn.eth-mainnet.quiknode.pro/abc/')).toMatchObject({ ok: true, known: 'QuickNode' });
    expect(checkRpcHost('https://rpc.ankr.com/eth/xxxx')).toMatchObject({ ok: true, known: 'Ankr' });
    expect(checkRpcHost('https://lb.drpc.org/ogrpc?network=ethereum&dkey=xxxx')).toMatchObject({ ok: true, known: 'dRPC' });
    expect(checkRpcHost('https://ETH-MAINNET.G.ALCHEMY.COM:443/v2/x')).toMatchObject({ ok: true, known: 'Alchemy', host: 'eth-mainnet.g.alchemy.com' });
  });

  it('takes a well-formed host it does not know, without a name (the R2-L2 look-alike among them)', () => {
    expect(checkRpcHost('https://eth-mainnet.g-alchemy.app/v2/xxxx')).toEqual({ ok: true, known: null, host: 'eth-mainnet.g-alchemy.app' });
    expect(checkRpcHost('https://rpc.example.org')).toEqual({ ok: true, known: null, host: 'rpc.example.org' });
    expect(knownProvider('eth-mainnet.g.alchemy.com.evil.app')).toBeNull();
    expect(knownProvider('alchemy.com')).toBeNull();
    expect(knownProvider('a.b.g.alchemy.com')).toBeNull();
    expect(knownProvider('a.b.c.quiknode.pro')).toBeNull();
  });

  it('refuses what is not a plain https host on the internet', () => {
    expect(checkRpcHost('http://mainnet.infura.io/v3/x')).toEqual({ ok: false, reason: 'not-https' });
    expect(checkRpcHost('https://user:pw@mainnet.infura.io/v3/x')).toEqual({ ok: false, reason: 'userinfo' });
    expect(checkRpcHost('https://mainnet.infura.io@evil.app/v3/x')).toEqual({ ok: false, reason: 'userinfo' });
    expect(checkRpcHost('https://1.2.3.4/')).toEqual({ ok: false, reason: 'ip' });
    expect(checkRpcHost('https://[::1]/')).toEqual({ ok: false, reason: 'ip' });
    expect(checkRpcHost('https://2130706433/')).toEqual({ ok: false, reason: 'ip' });
    // Short and hex forms Android's resolver reads as an address (127.0.0.1, 10.0.0.1).
    expect(checkRpcHost('https://127.1/')).toEqual({ ok: false, reason: 'ip' });
    expect(checkRpcHost('https://10.1/')).toEqual({ ok: false, reason: 'ip' });
    expect(checkRpcHost('https://0177.0.0.1/')).toEqual({ ok: false, reason: 'ip' });
    expect(checkRpcHost('https://0x7f.0x1/')).toEqual({ ok: false, reason: 'ip' });
    expect(checkRpcHost('https://rpc.example.c0m/')).toEqual({ ok: false, reason: 'bad' });
    expect(checkRpcHost('https://localhost/')).toEqual({ ok: false, reason: 'local' });
    expect(checkRpcHost('https://node.local/')).toEqual({ ok: false, reason: 'local' });
    expect(checkRpcHost('https://router/')).toEqual({ ok: false, reason: 'local' });
    expect(checkRpcHost('https://mainnet.infura.io:8545/')).toEqual({ ok: false, reason: 'port' });
    expect(checkRpcHost('https://xn--lchemy-6db.com/')).toEqual({ ok: false, reason: 'idn' });
    expect(checkRpcHost('https://аlchemy.com/')).toEqual({ ok: false, reason: 'idn' });
    expect(checkRpcHost('https://mainnet.infura.io /v3')).toEqual({ ok: false, reason: 'bad' });
    expect(checkRpcHost('https:///v3')).toEqual({ ok: false, reason: 'bad' });
    expect(checkRpcHost('https://-bad-.example.org/')).toEqual({ ok: false, reason: 'bad' });
    expect(checkRpcHost('not a url')).toEqual({ ok: false, reason: 'bad' });
  });
});

it('rpcCompany: the last two parts of the host say who runs it (audit A4-L77)', () => {
  expect(rpcCompany('https://LB.drpc.org./ogrpc?network=ethereum&dkey=x')).toBe('drpc.org');
  expect(rpcCompany('https://eth.drpc.org')).toBe('drpc.org');
  expect(rpcCompany('https://ethereum-rpc.publicnode.com:443/')).toBe('publicnode.com');
  expect(rpcCompany('https://drpc.org.example.net/v1')).toBe('example.net');
});
