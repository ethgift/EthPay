/**
 * When a page has something to show. While a page loads, a WebView shows
 * the empty page first, which is white: the browser lays a calm cover of
 * its own over that (app/web.tsx) and takes it off when the page says it
 * has drawn. That is all this message is used for: a page that sends it
 * early, or never, only changes when its own cover goes (the cover also
 * goes when the load ends, and after a while by itself).
 */
const SHOWN = '{"type":"shown"}';

/**
 * Run in the page before its content. Says "shown" two frames after the
 * document has been read (its styles are in by then), and again when the
 * page comes back from the browser's own store of pages ("back"), where
 * nothing is read anew. Once per document.
 */
export const SHOWN_SCRIPT = `(function () {
  try {
    if (window.__ethpayShown) return;
    window.__ethpayShown = true;
    var say = function () { try { window.ReactNativeWebView.postMessage('${SHOWN}'); } catch (e) {} };
    var frame = window.requestAnimationFrame ? function (f) { window.requestAnimationFrame(f); } : function (f) { setTimeout(f, 16); };
    var soon = function () { frame(function () { frame(say); }); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', soon);
    else soon();
    window.addEventListener('pageshow', function (e) { if (e && e.persisted) soon(); });
  } catch (e) {}
})();
true;`;

/** Is this message from a page the one SHOWN_SCRIPT sends? */
export function isShownMessage(data: unknown): boolean {
  return data === SHOWN;
}

/** The cover does not stay longer than this over a page that never says it has drawn (ms). */
export const COVER_LIMIT = 8000;
