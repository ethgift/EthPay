/**
 * L6 (docs/security/AUDIT_2026-12-09.md), from the PoC with its expectations turned: with the app's
 * originWhitelist, the library handed ethpay://, wc:, intent: and the like to Linking.openURL on its own, without
 * a tap and without asking the app. Now every navigation comes to decideNav, and nothing is opened by the library.
 */
import { Linking } from 'react-native';

import { approved, MAX_PAUSE, mayAsk, refused, type Gate } from '../askThrottle';
import { decideNav, isOpenable, refusalText } from '../navPolicy';

// The library's own handler, from its source (as the PoC used it); typed here so tsc does not read the library's TS.
const { createOnShouldStartLoadWithRequest } = jest.requireActual('react-native-webview/src/WebViewShared') as {
  createOnShouldStartLoadWithRequest: (
    load: (ok: boolean, url: string) => void,
    whitelist: readonly string[],
    decide?: (r: { url: string }) => boolean,
  ) => (e: { nativeEvent: { url: string; lockIdentifier: number } }) => void;
};

const why = (url: string, isTopFrame?: boolean) => {
  const d = decideNav({ url, isTopFrame });
  return d.load ? 'load' : d.why;
};

describe('decideNav (L6)', () => {
  it('never opens EthPay itself from a page', () => {
    for (const u of ['ethpay://manage/limits', 'ethpay://send/confirm', 'ethpay://web?url=https%3A%2F%2Fevil.example%2F', 'EthPay://x', 'exp+ethpay://expo-development-client/?url=x', 'exp://1.2.3.4:8081'])
      expect(why(u)).toBe('own-app');
  });

  it('refuses the schemes that are never safe, and other apps (to be asked about, or not)', () => {
    for (const u of ['intent://scan/#Intent;scheme=ethpay;end', 'javascript:alert(1)', 'file:///sdcard/x', 'content://x/y', 'android-app://x']) expect(why(u)).toBe('bad-url');
    for (const u of ['wc:abc@2?relay-protocol=irn&symKey=00', 'metamask://dapp/evil.example', 'mailto:a@example.com', 'tel:0120000000']) expect(why(u)).toBe('other-app');
  });

  it('loads plain web addresses; refuses a user name or a backslash', () => {
    expect(why('https://evil.example/')).toBe('load');
    expect(why('http://localhost:8090/')).toBe('load');
    expect(why('https://a@b.example/')).toBe('userinfo');
    expect(why('https://evil.example\\@jpyc.co.jp/')).toBe('bad-url');
  });

  it('data: and blob: only inside frames; about:blank and srcdoc anywhere', () => {
    expect(why('data:text/html,hi')).toBe('data-top');
    expect(why('data:text/html,hi', true)).toBe('data-top');
    expect(why('data:text/html,hi', false)).toBe('load');
    expect(why('blob:https://evil.example/1')).toBe('blob-top');
    expect(why('blob:https://evil.example/1', false)).toBe('load');
    expect(why('about:blank')).toBe('load');
    expect(why('about:srcdoc')).toBe('load');
  });

  it("with the library's own handler and originWhitelist ['*'], Linking.openURL is never called", async () => {
    const opened: string[] = [];
    jest.spyOn(Linking, 'canOpenURL').mockImplementation(async () => true);
    jest.spyOn(Linking, 'openURL').mockImplementation(async (u: string) => void opened.push(u));
    const urls = ['ethpay://manage/limits', 'ethpay://send/confirm', 'wc:abc@2', 'metamask://dapp/x', 'intent://scan/#Intent;scheme=ethpay;end', 'tel:0120000000', 'mailto:a@example.com', 'javascript:alert(1)', 'https://a@b.example/'];
    const loads: [boolean, string][] = [];
    const handler = createOnShouldStartLoadWithRequest((ok, u) => loads.push([ok, u]), ['*'], (r) => decideNav(r).load);
    for (const url of urls) handler({ nativeEvent: { url, lockIdentifier: 1 } });
    await new Promise((r) => setTimeout(r, 0));
    expect(opened).toEqual([]);
    expect(loads.every(([ok]) => !ok)).toBe(true);
  });
});

describe('isOpenable and what is said of the rest (A4-I3)', () => {
  it('only a plain web address opens in a tab', () => {
    for (const u of ['https://jpyc.co.jp', 'http://shop.example/x?y#z', 'HTTPS://A.EXAMPLE', 'https://xn--lhr645fjve.jp/']) expect(isOpenable(u)).toBe(true);
    for (const u of ['', 'about:blank', 'data:text/html,x', 'ethpay://web?url=x', 'mailto:a@b.example', 'javascript:alert(1)', 'https://', 'https://総務省.jp', 'https://my_shop.example/', 'https://a.example:99999/', 'https://a@b.example/', 'https://a.example\\@b.example/']) expect(isOpenable(u)).toBe(false);
  });

  it('something is always said: of a user name by its name, of the rest that it does not open', () => {
    expect(refusalText('https://jpyc.co.jp@evil.example/')).toBe('ユーザー名の入ったアドレスは開けません');
    for (const u of ['https://総務省.jp', 'https://my_shop.example/', 'https://a.example:99999/', 'https://', 'mailto:a@b.example']) expect(refusalText(u)).toBe('このアドレスは開けません');
  });
});

describe('askThrottle (D72)', () => {
  it('three refusals in a minute stop a site for a minute, then 2, 4 … up to 10; a yes clears the count', () => {
    let g: Gate | undefined;
    g = refused(g, 0);
    g = refused(g, 1_000);
    expect(mayAsk(g, 2_000)).toBe(true);
    g = refused(g, 2_000);
    expect(mayAsk(g, 2_000 + 59_999)).toBe(false);
    expect(mayAsk(g, 2_000 + 60_000)).toBe(true);
    const pauses: number[] = [];
    let now = 100_000;
    for (let i = 0; i < 5; i++) {
      for (let k = 0; k < 3; k++) g = refused(g, now);
      pauses.push((g!.until - now) / 60_000);
      now = g!.until;
    }
    expect(pauses).toEqual([2, 4, 8, 10, 10]);
    expect(g!.until - now).toBeLessThanOrEqual(MAX_PAUSE);
    // Refusals spread over more than a minute do not add up.
    let h: Gate | undefined = refused(undefined, 0);
    h = refused(h, 30_000);
    h = refused(h, 61_000);
    expect(mayAsk(h, 61_000)).toBe(true);
    h = approved(refused(h, 62_000));
    expect(h!.refusals).toEqual([]);
  });
});
