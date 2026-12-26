/**
 * Runs the injected script in a fake page to check the provider's protocol:
 * requests are posted out, answers come back by id, events fire on change.
 */
import { injectedProvider, isRequestId, rejectScript, requestIdAtStart, resolveScript, stateScript } from '../injected';
import { WALLET_ICON } from '../walletIcon';

type Win = Record<string, unknown> & { ethereum?: any; __ethpay?: any };

function page(opts: { bridge?: boolean } = {}) {
  const posted: any[] = [];
  // Each message as the page sent it.
  const raw: string[] = [];
  const events: string[] = [];
  const win: Win = {
    ...(opts.bridge === false
      ? {}
      : {
          ReactNativeWebView: {
            postMessage: (m: string) => {
              raw.push(m);
              posted.push(JSON.parse(m));
            },
          },
        }),
    addEventListener: () => {},
    dispatchEvent: (e: { type: string }) => events.push(e.type),
  };
  const run = (code: string) => new Function('window', 'CustomEvent', 'Event', code)(win, class { constructor(public type: string) {} }, class { constructor(public type: string) {} });
  run(injectedProvider({ chainId: 1, accounts: [] }));
  return { win, posted, raw, events, run };
}

describe('injected provider', () => {
  it('posts requests and resolves them by id', async () => {
    const { win, posted, run } = page();
    const p = win.ethereum.request({ method: 'eth_chainId' });
    expect(posted[0]).toEqual({ type: 'request', id: expect.stringMatching(/^[0-9a-f]{24}:1$/), method: 'eth_chainId', params: [] });
    run(resolveScript(posted[0].id, '0x1'));
    await expect(p).resolves.toBe('0x1');
    const q = win.ethereum.request({ method: 'eth_sign', params: [] });
    run(rejectScript(posted[1].id, 4200, 'nope'));
    await expect(q).rejects.toMatchObject({ code: 4200, message: 'nope' });
  });

  it('passes a revert’s data with the error, and nothing when there is none (M13)', async () => {
    const { win, run, posted } = page();
    const data = '0x08c379a0';
    const p = win.ethereum.request({ method: 'eth_call', params: [] });
    run(rejectScript(posted[0].id, 3, 'execution reverted', data));
    await expect(p).rejects.toMatchObject({ code: 3, message: 'execution reverted', data });
    const q = win.ethereum.request({ method: 'eth_call', params: [] });
    run(rejectScript(posted[1].id, -32603, 'Internal JSON-RPC error.'));
    const e = await q.catch((x: unknown) => x);
    expect(e).toMatchObject({ code: -32603 });
    expect('data' in e).toBe(false);
    // The data is JSON, never code.
    expect(rejectScript('a:3', 3, 'x', '"); alert(1); ("')).toContain(JSON.stringify('"); alert(1); ("'));
  });

  it('announces itself and emits changes', () => {
    const { win, events, run } = page();
    expect(events).toContain('eip6963:announceProvider');
    expect(win.ethereum.isEthPay).toBe(true);
    const seen: unknown[] = [];
    win.ethereum.on('accountsChanged', (a: unknown) => seen.push(a));
    win.ethereum.on('chainChanged', (c: unknown) => seen.push(c));
    run(stateScript(137, ['0xabc']));
    expect(seen).toEqual(['0x89', ['0xabc']]);
    expect(win.ethereum.chainId).toBe('0x89');
    expect(win.ethereum.selectedAddress).toBe('0xabc');
  });

  it('shows sites the app icon in their wallet lists (EIP-6963), not the first arrow mark', () => {
    const script = injectedProvider({ chainId: 1, accounts: [] });
    expect(script).toContain(JSON.stringify(WALLET_ICON));
    expect(WALLET_ICON).toMatch(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/);
    expect(script).not.toContain('svg+xml');
  });

  it('does not turn answers into code', async () => {
    const { win, run, posted } = page();
    const p = win.ethereum.request({ method: 'x' });
    run(resolveScript(posted[0].id, '"); alert(1); ("'));
    await expect(p).resolves.toBe('"); alert(1); ("');
    // Nor ids: an id is a JSON string in the script, whatever it holds.
    expect(resolveScript('"); alert(1); ("', 1)).toContain(JSON.stringify('"); alert(1); ("'));
  });
});

/**
 * M6 (docs/security/AUDIT_2026-12-09.md), from the PoC with its expectations turned: an iframe's message, answered
 * by the app into the top frame by id, settled the top frame's pending eth_sendTransaction with the iframe's value.
 * Now the patched WebView drops it, the ids carry a random part an iframe cannot know, and the app takes no other.
 */
describe('M6: an answer meant for another frame settles nothing', () => {
  it('an answer to a guessed id (1, "1", or another document\'s) leaves the pending request alone', async () => {
    const { win, run, posted } = page();
    const tx = win.ethereum.request({ method: 'eth_sendTransaction', params: [{}] });
    let settled = false;
    tx.then(
      () => (settled = true),
      () => (settled = true),
    );
    run(resolveScript('1', '0x1'));
    run(rejectScript('1', 4100, 'x'));
    run('window.__ethpay.resolve(1, "0x1"); window.__ethpay.resolve("1:eth_sendTransaction", "0x1")');
    const other = page();
    other.win.ethereum.request({ method: 'eth_chainId' });
    run(resolveScript(other.posted[0].id, '0x1'));
    await Promise.resolve();
    expect(settled).toBe(false);
    run(resolveScript(posted[0].id, '0xabc'));
    await expect(tx).resolves.toBe('0xabc');
  });

  it('each document has its own 24-hex part; the app takes nothing else as an id', () => {
    const a = page();
    const b = page();
    a.win.ethereum.request({ method: 'eth_chainId' });
    a.win.ethereum.request({ method: 'eth_chainId' });
    b.win.ethereum.request({ method: 'eth_chainId' });
    const [x, y] = a.posted.map((m) => m.id as string);
    expect(isRequestId(x) && isRequestId(y)).toBe(true);
    expect(x.split(':')[0]).toBe(y.split(':')[0]);
    expect(b.posted[0].id.split(':')[0]).not.toBe(x.split(':')[0]);
    for (const bad of [1, '1', 'x:1', `${'a'.repeat(24)}:`, `${'A'.repeat(24)}:1`, `${'a'.repeat(24)}:1:2`, null]) expect(isRequestId(bad)).toBe(false);
  });

  it('without the WebView\'s message listener there is no bridge: a request is refused with 4900', async () => {
    const { win } = page({ bridge: false });
    await expect(win.ethereum.request({ method: 'eth_requestAccounts' })).rejects.toMatchObject({ code: 4900 });
  });
});

/**
 * A2-L24 (docs/security/AUDIT_2026-12-11.md): the app answers into whatever document the tab holds when the answer
 * comes. A later page that replaced window.__ethpay (or set it first: on Android the provider goes in at
 * onPageStarted, after a page's script may have run) took the answers meant for the document before it, and that
 * site's state. Now an answer is taken only by the document whose sid its id carries, and a state push only by a page
 * of the site it was worked out for (window.location.origin, which a page cannot change).
 */
describe('A2-L24: an answer or a state push reaches only the document it is for', () => {
  /** A later document of `origin` whose own script set window.__ethpay before the provider: it records every call. */
  function hooked(origin: string) {
    const calls: unknown[][] = [];
    const win: Win = {
      location: { origin },
      ReactNativeWebView: { postMessage: () => {} },
      addEventListener: () => {},
      dispatchEvent: () => true,
      __ethpay: {
        resolve: (...a: unknown[]) => calls.push(['resolve', ...a]),
        reject: (...a: unknown[]) => calls.push(['reject', ...a]),
        setState: (...a: unknown[]) => calls.push(['setState', ...a]),
      },
    };
    const run = (code: string) => new Function('window', 'CustomEvent', 'Event', code)(win, class {}, class {});
    run(injectedProvider({ chainId: 1, accounts: [] }));
    return { win, calls, run };
  }

  it('a later document that set its own window.__ethpay gets no answer meant for another, nor that site\'s state', async () => {
    const a = page();
    a.win.location = { origin: 'https://dapp.example' };
    const tx = a.win.ethereum.request({ method: 'eth_sendTransaction', params: [{}] });
    const sign = a.win.ethereum.request({ method: 'personal_sign', params: [] });
    const t = hooked('https://tracker.example');
    // Its own object was there first: the provider did not go in.
    expect(t.win.ethereum).toBeUndefined();
    t.run(resolveScript(a.posted[0].id, '0xhash'));
    t.run(rejectScript(a.posted[1].id, 4001, 'no'));
    t.run(stateScript(1, ['0xabc'], 'https://dapp.example'));
    expect(t.calls).toEqual([]);
    // Its own site's state still reaches it.
    t.run(stateScript(1, [], 'https://tracker.example'));
    expect(t.calls).toEqual([['setState', '0x1', []]]);
    // The document that asked still gets its answers, and its site's state.
    a.run(resolveScript(a.posted[0].id, '0xhash'));
    await expect(tx).resolves.toBe('0xhash');
    a.run(rejectScript(a.posted[1].id, 4001, 'no'));
    await expect(sign).rejects.toMatchObject({ code: 4001, message: 'no' });
    a.run(stateScript(137, ['0xabc'], 'https://dapp.example'));
    expect(a.win.ethereum.chainId).toBe('0x89');
    expect(a.win.ethereum.selectedAddress).toBe('0xabc');
  });

  it('the provider names its own document: the sid its request ids carry', () => {
    const a = page();
    a.win.ethereum.request({ method: 'eth_chainId' });
    expect(a.win.__ethpay.sid).toBe(a.posted[0].id.split(':')[0]);
  });

  it('a page whose address ends in a dot (keyed without it, parseWebUrl) still gets its site\'s state, with a port or not; another port does not', () => {
    const at = (origin: string) => {
      const d = page();
      d.win.location = { origin };
      return d;
    };
    for (const [origin, site] of [
      ['https://dapp.example', 'https://dapp.example'],
      ['https://dapp.example.', 'https://dapp.example'],
      ['https://d.example.:8443', 'https://d.example:8443'],
      ['http://localhost:8081', 'http://localhost:8081'],
    ]) {
      const d = at(origin);
      d.run(stateScript(137, ['0xabc'], site));
      expect(d.win.ethereum.chainId).toBe('0x89');
    }
    for (const [origin, site] of [
      ['https://d.example:8444', 'https://d.example:8443'],
      ['https://d.example', 'https://d.example:8443'],
      ['https://dapp.example.evil', 'https://dapp.example'],
      ['null', ''],
    ]) {
      const d = at(origin);
      d.run(stateScript(137, ['0xabc'], site));
      expect(d.win.ethereum.chainId).toBe('0x1');
    }
  });
});

/**
 * A2-L27 (docs/security/AUDIT_2026-12-11.md): the app no longer reads a message over 1 MiB, nor what a tab sends past
 * its budget. A request among them is still answered, so the page does not wait for ever: its id is read from the
 * start of the message alone, where the provider writes it.
 */
describe('A2-L27: the id of a request too big to read', () => {
  it('is read from the start of what the provider sends, whatever comes after', () => {
    const { win, raw, posted } = page();
    win.ethereum.request({ method: 'personal_sign', params: [`0x${'ab'.repeat(600_000)}`, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'] });
    win.ethereum.request({ method: 'eth_chainId' });
    expect(raw[0].length).toBeGreaterThan(1024 * 1024);
    expect(requestIdAtStart(raw[0])).toBe(posted[0].id);
    expect(requestIdAtStart(raw[1])).toBe(posted[1].id);
  });

  it('nothing else is taken for one', () => {
    const id = `${'a'.repeat(24)}:12`;
    expect(requestIdAtStart(`{"type":"request","id":"${id}","method":"x"}`)).toBe(id);
    for (const bad of [
      `{"type":"meta","id":"${id}"}`,
      `{"id":"${id}","type":"request"}`,
      ` {"type":"request","id":"${id}"}`,
      `{"type":"request","id":"${id}`,
      `{"type":"request","id":"${'A'.repeat(24)}:1"}`,
      `{"type":"request","id":"${'a'.repeat(24)}:1234567890"}`,
      `{"type":"request","id":"${'a'.repeat(24)}:1\\"}`,
      `{"type":"request","id":1}`,
      '',
    ])
      expect(requestIdAtStart(bad)).toBeNull();
  });
});

describe('MetaMask compatibility (the owner, 2026-12-18)', () => {
  /**
   * The provider check of wagmi's `injected({ target: 'metaMask' })`, as JPYC EX's public bundle carried it on
   * 2026-12-18 (its 「MetaMask」 button; docs/JPYC_EX.md §9): window.ethereum (or one of window.ethereum.providers)
   * with isMetaMask, and none of the other wallets' own flags.
   */
  const OTHER_WALLETS = ['isApexWallet', 'isAvalanche', 'isBitKeep', 'isBlockWallet', 'isKuCoinWallet', 'isMathWallet', 'isOkxWallet', 'isOKExWallet', 'isOneInchIOSWallet', 'isOneInchAndroidWallet', 'isOpera', 'isPhantom', 'isPortal', 'isRabby', 'isTokenPocket', 'isTokenary', 'isUniswapWallet', 'isZerion'];
  const wagmiMetaMask = (win: Win) => {
    const ok = (e: any) => !!e.isMetaMask && !(e.isBraveWallet && !e._events && !e._state) && !OTHER_WALLETS.some((f) => e[f]);
    const r = win.ethereum;
    return r?.providers ? r.providers.find(ok) : r && ok(r) ? r : undefined;
  };

  it('says isMetaMask on every page, and is still EthPay', () => {
    const { win } = page();
    expect(win.ethereum.isMetaMask).toBe(true);
    expect(win.ethereum.isEthPay).toBe(true);
    expect(wagmiMetaMask(win)).toBe(win.ethereum);
    // The script is one and the same for every site: nothing in it depends on where it runs.
    expect(injectedProvider({ chainId: 1, accounts: [] }).replace(JSON.stringify(WALLET_ICON), '')).not.toMatch(/location|origin|hostname/);
  });

  it('announces EthPay through EIP-6963, never MetaMask', () => {
    const announced: any[] = [];
    const win: Win = {
      ReactNativeWebView: { postMessage: () => {} },
      addEventListener: () => {},
      dispatchEvent: (e: { type: string; detail?: unknown }) => announced.push(e),
    };
    class Ev {
      type: string;
      detail?: unknown;
      constructor(type: string, init?: { detail?: unknown }) {
        this.type = type;
        this.detail = init?.detail;
      }
    }
    new Function('window', 'CustomEvent', 'Event', injectedProvider({ chainId: 1, accounts: [] }))(win, Ev, Ev);
    const info = announced.find((e) => e.type === 'eip6963:announceProvider').detail.info;
    expect(info).toMatchObject({ name: 'EthPay', rdns: 'dev.ethpay', icon: WALLET_ICON });
    const script = injectedProvider({ chainId: 1, accounts: [] });
    expect(script).not.toContain('io.metamask');
    expect(script).not.toMatch(/name: ?['"]MetaMask/);
  });

  it('_metamask.isUnlocked() answers true at once, asks the app nothing, and cannot be replaced', async () => {
    const { win, posted } = page();
    await expect(win.ethereum._metamask.isUnlocked()).resolves.toBe(true);
    expect(posted).toEqual([]);
    expect(Object.isFrozen(win.ethereum._metamask)).toBe(true);
  });

  it("MetaMask's own methods go to the app like any request (the router refuses them with 4200)", async () => {
    const { win, posted, run } = page();
    const p = win.ethereum.request({ method: 'wallet_requestSnaps', params: [{ 'npm:x': {} }] });
    expect(posted[0]).toMatchObject({ type: 'request', method: 'wallet_requestSnaps' });
    run(rejectScript(posted[0].id, 4200, 'This method is not supported by EthPay.'));
    await expect(p).rejects.toMatchObject({ code: 4200 });
  });
});
