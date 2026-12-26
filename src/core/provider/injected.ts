/**
 * The script put into every page of the in-app browser before it loads
 * (main frame only): window.ethereum (EIP-1193) and the EIP-6963
 * announcement, both talking to the app through postMessage. It holds no
 * secrets; every decision is made in the app.
 *
 * Only the top document speaks to the wallet (audit M6): the patched WebView drops an iframe's message, and the
 * ids of this document's requests carry a random part (`sid`), so a message that got through anyway could not
 * answer one. Without the WebView's message listener (an old Android System WebView) there is no bridge at all,
 * and a request is refused with 4900.
 *
 * window.__ethpay.sid names the document: an answer is taken only by the document whose sid its id carries, so a
 * later page in the same tab gets none of an earlier one's answers (audit A2-L24).
 *
 * MetaMask compatibility (the owner, 2026-12-18): window.ethereum also says `isMetaMask: true`, the flag many wallets
 * set so that sites which look only for it (wagmi's `injected({ target: 'metaMask' })`, JPYC EX's 「MetaMask」 button
 * among them) find the wallet at all. Nothing else of MetaMask's is taken: the provider is still `isEthPay`, and the
 * EIP-6963 announcement keeps EthPay's own name, icon and rdns (never MetaMask's name, fox or `io.metamask`). Every
 * request goes through the app as before, with EthPay's own sheets; MetaMask's own methods (snaps and the like) are
 * refused there with 4200 (core/provider/router). `_metamask.isUnlocked()` is answered here, without the app: a page
 * is only used while the app is unlocked (the lock screen covers the browser, and a request waits behind it), so it
 * is true, and it grants nothing.
 */

import { WALLET_ICON } from './walletIcon';

/** What sites show for EthPay in their wallet lists (EIP-6963): the app icon (owner, 2026-12-17: the first arrow mark was out of date). */
const ICON = WALLET_ICON;

export function injectedProvider(state: { chainId: number; accounts: string[] }): string {
  const init = JSON.stringify({ chainId: `0x${state.chainId.toString(16)}`, accounts: state.accounts });
  return `(function () {
  if (window.__ethpay) return;
  var state = ${init};
  var pending = {};
  var nextId = 1;
  var sid = (function () {
    var a = new Uint8Array(12);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(a);
    else for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  })();
  var listeners = {};
  function post(msg) { window.ReactNativeWebView.postMessage(JSON.stringify(msg)); }
  function emit(ev, data) {
    (listeners[ev] || []).slice().forEach(function (f) { try { f(data); } catch (e) {} });
  }
  function providerError(code, message, data) { var e = new Error(message); e.code = code; if (data !== undefined) e.data = data; return e; }
  var provider = {
    isEthPay: true,
    isMetaMask: true,
    _metamask: Object.freeze({ isUnlocked: function () { return Promise.resolve(true); } }),
    request: function (args) {
      if (!args || typeof args.method !== 'string') return Promise.reject(providerError(-32600, 'Invalid request.'));
      if (!window.ReactNativeWebView || typeof window.ReactNativeWebView.postMessage !== 'function')
        return Promise.reject(providerError(4900, 'EthPay cannot talk to this page on this phone. Update Android System WebView.'));
      return new Promise(function (resolve, reject) {
        var id = sid + ':' + (nextId++);
        pending[id] = { resolve: resolve, reject: reject };
        post({ type: 'request', id: id, method: args.method, params: args.params || [] });
      });
    },
    on: function (ev, f) { (listeners[ev] = listeners[ev] || []).push(f); return provider; },
    removeListener: function (ev, f) {
      listeners[ev] = (listeners[ev] || []).filter(function (g) { return g !== f; });
      return provider;
    },
    isConnected: function () { return true; },
    enable: function () { return provider.request({ method: 'eth_requestAccounts' }); },
    sendAsync: function (payload, cb) {
      provider.request(payload).then(
        function (r) { cb(null, { id: payload.id, jsonrpc: '2.0', result: r }); },
        function (e) { cb(e, { id: payload.id, jsonrpc: '2.0', error: { code: e.code, message: e.message, data: e.data } }); }
      );
    },
    send: function (a, b) {
      if (typeof a === 'string') return provider.request({ method: a, params: b });
      if (typeof b === 'function') return provider.sendAsync(a, b);
      return provider.request(a);
    }
  };
  provider.off = provider.removeListener;
  Object.defineProperty(provider, 'chainId', { get: function () { return state.chainId; } });
  Object.defineProperty(provider, 'selectedAddress', { get: function () { return state.accounts[0] || null; } });
  window.__ethpay = {
    sid: sid,
    resolve: function (id, result) { var p = pending[id]; if (p) { delete pending[id]; p.resolve(result); } },
    reject: function (id, code, message, data) { var p = pending[id]; if (p) { delete pending[id]; p.reject(providerError(code, message, data)); } },
    setState: function (chainId, accounts) {
      var chainChanged = chainId !== state.chainId;
      var accountsChanged = JSON.stringify(accounts) !== JSON.stringify(state.accounts);
      state = { chainId: chainId, accounts: accounts };
      if (chainChanged) emit('chainChanged', chainId);
      if (accountsChanged) emit('accountsChanged', accounts);
    }
  };
  try { window.ethereum = provider; } catch (e) {}
  var info = Object.freeze({ uuid: '8b3f0c2e-2b6a-4f7e-9c1d-ethpay000001', name: 'EthPay', icon: ${JSON.stringify(ICON)}, rdns: 'dev.ethpay' });
  function announce() {
    window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info: info, provider: provider }) }));
  }
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
  window.dispatchEvent(new Event('ethereum#initialized'));
  emit('connect', { chainId: state.chainId });
})();
true;`;
}

/** A request id as the injected provider makes them: the document's random part, then a count (audit M6). */
export function isRequestId(x: unknown): x is string {
  return typeof x === 'string' && /^[0-9a-f]{24}:\d{1,9}$/.test(x);
}

/**
 * The id of a request read from the start of the message alone, where the provider above writes it
 * (`{"type":"request","id":"…",…}`); null for anything else. For a message the app does not read whole (audit
 * A2-L27): the page is still told no, and does not wait for ever.
 */
export function requestIdAtStart(data: string): string | null {
  return /^\{"type":"request","id":"([0-9a-f]{24}:\d{1,9})"/.exec(data.slice(0, 64))?.[1] ?? null;
}

/**
 * The start of an answer to request `id`: it runs in whatever document the tab holds when the answer comes, so only
 * the document that asked takes it, by its sid (the part of the id before ':'). A later page in the tab gets nothing,
 * even one that set window.__ethpay itself: it cannot know the sid (audit A2-L24).
 */
function forDocumentOf(id: string): string {
  const sid = String(id).split(':')[0];
  return `window.__ethpay && window.__ethpay.sid === ${JSON.stringify(sid)} && `;
}

/** JS run in the page to answer request `id`. `id` and `value` are JSON-encoded, never spliced as code. */
export function resolveScript(id: string, value: unknown): string {
  return `${forDocumentOf(id)}window.__ethpay.resolve(${JSON.stringify(String(id))}, ${JSON.stringify(value ?? null)}); true;`;
}

/** JS run in the page to fail request `id`. `id`, `message` and `data` (a revert's data) are JSON-encoded, never spliced as code. */
export function rejectScript(id: string, code: number, message: string, data?: string): string {
  const extra = data === undefined ? '' : `, ${JSON.stringify(data)}`;
  return `${forDocumentOf(id)}window.__ethpay.reject(${JSON.stringify(String(id))}, ${Number(code)}, ${JSON.stringify(message)}${extra}); true;`;
}

/**
 * JS run in the page to tell it the chain and its site's accounts. With `origin`, the site they were worked out for,
 * only a page of that site takes them: the tab may hold the next site's page already (audit A2-L24). The page's own
 * window.location.origin decides, which it cannot change; it keeps a host's trailing dot, which parseWebUrl drops.
 */
export function stateScript(chainId: number, accounts: string[], origin?: string): string {
  const site =
    origin === undefined
      ? ''
      : `(window.location.origin === ${JSON.stringify(origin)} || window.location.origin === ${JSON.stringify(origin.replace(/(:\d+)?$/, '.$1'))}) && `;
  return `${site}window.__ethpay && window.__ethpay.setState(${JSON.stringify(`0x${chainId.toString(16)}`)}, ${JSON.stringify(accounts)}); true;`;
}
