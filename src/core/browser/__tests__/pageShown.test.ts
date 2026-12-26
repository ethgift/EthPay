import { isShownMessage, SHOWN_SCRIPT } from '../pageShown';

type Listener = (e?: { persisted?: boolean }) => void;

/** A page as the script sees it: frames run when the test says so. */
function page(readyState: 'loading' | 'interactive' | 'complete') {
  const sent: string[] = [];
  const frames: (() => void)[] = [];
  const onDocument: Record<string, Listener> = {};
  const onWindow: Record<string, Listener> = {};
  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage: (m: string) => sent.push(m) },
    requestAnimationFrame: (f: () => void) => frames.push(f),
    addEventListener: (name: string, f: Listener) => {
      onWindow[name] = f;
    },
  };
  const document = {
    readyState,
    addEventListener: (name: string, f: Listener) => {
      onDocument[name] = f;
    },
  };
  // The script is a string because it runs inside a page.
  const run = () => new Function('window', 'document', SHOWN_SCRIPT)(window, document);
  const draw = () => {
    while (frames.length) frames.shift()?.();
  };
  return { sent, onDocument, onWindow, run, draw, frames };
}

describe('the "shown" message of a page', () => {
  it('is sent two frames after the document has been read', () => {
    const p = page('loading');
    p.run();
    p.draw();
    expect(p.sent).toEqual([]);
    p.onDocument.DOMContentLoaded();
    // One frame is not enough.
    p.frames.shift()?.();
    expect(p.sent).toEqual([]);
    p.draw();
    expect(p.sent).toHaveLength(1);
    expect(isShownMessage(p.sent[0])).toBe(true);
  });

  it('is sent at once for a document already read', () => {
    const p = page('interactive');
    p.run();
    p.draw();
    expect(p.sent).toHaveLength(1);
  });

  it('is set up once per document', () => {
    const p = page('complete');
    p.run();
    p.run();
    p.draw();
    expect(p.sent).toHaveLength(1);
  });

  it('is sent again when the page comes back from the store of pages', () => {
    const p = page('complete');
    p.run();
    p.draw();
    p.onWindow.pageshow({ persisted: false });
    p.draw();
    expect(p.sent).toHaveLength(1);
    p.onWindow.pageshow({ persisted: true });
    p.draw();
    expect(p.sent).toHaveLength(2);
  });

  it('is told from the other messages of a page', () => {
    expect(isShownMessage('{"type":"request","id":1,"method":"eth_accounts"}')).toBe(false);
    expect(isShownMessage('')).toBe(false);
    expect(isShownMessage(undefined)).toBe(false);
  });
});
