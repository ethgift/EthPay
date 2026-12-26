import { route } from '../router';
import { connectSite, connectedAddress, disconnectSite, hostOf, originOf, parseSites } from '../sites';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const OTHER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const off = { chainId: 1, connected: null };
const on = { chainId: 1, connected: ME } as const;

describe('provider routing', () => {
  it('answers chain and account questions', () => {
    expect(route('eth_chainId', [], off)).toEqual({ type: 'result', value: '0x1' });
    expect(route('eth_accounts', [], off)).toEqual({ type: 'result', value: [] });
    expect(route('eth_accounts', [], on)).toEqual({ type: 'result', value: [ME] });
    expect(route('eth_requestAccounts', [], off)).toEqual({ type: 'connect' });
    expect(route('eth_requestAccounts', [], on)).toEqual({ type: 'result', value: [ME] });
  });

  it('passes reads to the node and refuses unknown and eth_sign', () => {
    expect(route('eth_call', [{}], off)).toEqual({ type: 'rpc' });
    expect(route('eth_sign', [ME, '0x00'], on)).toMatchObject({ type: 'error', error: { code: 4200 } });
    expect(route('wallet_addEthereumChain', [], on)).toMatchObject({ type: 'error', error: { code: 4200 } });
  });

  it("refuses MetaMask's own methods with the standard 4200 (sites that take EthPay for MetaMask, 2026-12-18)", () => {
    for (const method of ['wallet_requestSnaps', 'wallet_getSnaps', 'wallet_invokeSnap', 'wallet_snap', 'metamask_getProviderState', 'wallet_watchAsset']) {
      for (const ctx of [off, on]) expect(route(method, [{ 'npm:x': {} }], ctx)).toEqual({ type: 'error', error: { code: 4200, message: 'This method is not supported by EthPay.' } });
    }
    // The network questions keep their own handling.
    expect(route('wallet_switchEthereumChain', [{ chainId: '0x89' }], on)).toEqual({ type: 'switch-chain', chainId: 137 });
  });

  it('needs a connection and the right address to sign', () => {
    expect(route('personal_sign', ['0x68656c6c6f', ME], off)).toMatchObject({ type: 'error', error: { code: 4100 } });
    expect(route('personal_sign', ['0x68656c6c6f', OTHER], on)).toMatchObject({ type: 'error', error: { code: 4100 } });
    expect(route('personal_sign', ['0x68656c6c6f', ME.toLowerCase()], on)).toEqual({ type: 'sign', request: { method: 'personal_sign', data: '0x68656c6c6f' } });
    expect(route('personal_sign', [ME, '0x68656c6c6f'], on)).toEqual({ type: 'sign', request: { method: 'personal_sign', data: '0x68656c6c6f' } });
    expect(route('eth_signTypedData_v4', [ME, { primaryType: 'Mail' }], on)).toEqual({
      type: 'sign',
      request: { method: 'eth_signTypedData_v4', data: '{"primaryType":"Mail"}' },
    });
    expect(route('eth_sendTransaction', [{ from: OTHER, to: ME }], on)).toMatchObject({ type: 'error', error: { code: 4100 } });
    expect(route('eth_sendTransaction', [{ from: ME, to: OTHER, value: '0x1' }], on)).toEqual({
      type: 'sign',
      request: { method: 'eth_sendTransaction', tx: { to: OTHER, value: 1n, data: undefined } },
    });
  });

  it('asks before switching network', () => {
    expect(route('wallet_switchEthereumChain', [{ chainId: '0x89' }], on)).toEqual({ type: 'switch-chain', chainId: 137 });
    expect(route('wallet_switchEthereumChain', [{ chainId: '0x1' }], on)).toEqual({ type: 'result', value: null });
    expect(route('wallet_switchEthereumChain', [{}], on)).toMatchObject({ type: 'error' });
  });

  it("hands EthPay's own calls about notifying on, with their one parameter", () => {
    const off = { chainId: 1, connected: null };
    expect(route('ethpay_notifications', [], off)).toEqual({ type: 'site-notify', call: 'state', param: undefined });
    expect(route('ethpay_requestNotifications', undefined, off)).toEqual({ type: 'site-notify', call: 'ask', param: undefined });
    expect(route('ethpay_setTimers', [{ tag: 'return', timers: [] }], off)).toEqual({ type: 'site-notify', call: 'set-timers', param: { tag: 'return', timers: [] } });
    expect(route('ethpay_clearTimers', [{ tag: 'return' }], off)).toMatchObject({ call: 'clear-timers' });
    expect(route('ethpay_getTimers', [], off)).toMatchObject({ call: 'get-timers' });
    expect(route('ethpay_notify', [{ title: 'x' }], off)).toMatchObject({ call: 'notice', param: { title: 'x' } });
    expect(route('ethpay_somethingElse', [], off)).toMatchObject({ type: 'error', error: { code: 4200 } });
    expect(route('constructor', [], off)).toMatchObject({ type: 'error', error: { code: 4200 } });
  });

  it('keeps connected sites per origin', () => {
    expect(originOf('https://App.Example.org/path?x=1')).toBe('https://app.example.org');
    // A port other than the default one is part of how the site is named (browser-links.md 0-2, M5).
    expect(hostOf('https://app.example.org:8443/x')).toBe('app.example.org:8443');
    expect(hostOf('https://app.example.org:443/x')).toBe('app.example.org');
    // An address with a user name, or a "\\", is no site: no origin to connect, no name to show (M4).
    expect(originOf('https://jpyc.co.jp@evil.example/')).toBeNull();
    expect(originOf('https://evil.example\\@jpyc.co.jp/')).toBeNull();
    expect(hostOf('https://jpyc.co.jp@evil.example/')).toBe('');
    expect(originOf('https://example.com:443/')).toBe('https://example.com');
    let s = connectSite([], 'https://a.example', ME, 1);
    s = connectSite(s, 'https://b.example', OTHER, 2);
    expect(connectedAddress(s, 'https://a.example')).toBe(ME);
    s = disconnectSite(s, 'https://a.example');
    expect(connectedAddress(s, 'https://a.example')).toBeNull();
    expect(parseSites(JSON.stringify([...s, { origin: 'javascript:x', address: ME }]))).toEqual(s);
    // One that cannot be read does not take the others with it (audit A4-J249).
    for (const address of [[ME], { toString: 1, valueOf: 1 }, 5, null]) expect(parseSites(JSON.stringify([{ origin: 'https://b.example', address, at: 1 }, null, ...s]))).toEqual(s);
  });
});
