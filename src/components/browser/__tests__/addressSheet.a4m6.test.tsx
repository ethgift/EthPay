/**
 * A4-M6 (docs/security, the review of 2026-12-23): the address sheet shows a page's address from its start, with the
 * name of its site standing out, until the owner touches it. Android draws a field that is longer than its box from
 * its end: of a long address only the end was seen, which the page writes as it likes ("…/https://app.uniswap.org/"),
 * under a name the page gives itself. And, decided the same day: no lock (it looked as if EthPay vouched for the
 * site), and an `http` page is said to be so in one small red line.
 */
import { fireEvent, screen } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';

import { tabName } from '@/core/browser/siteMeta';
import { siteWarnings } from '@/core/provider/phishing';
import { renderWithTheme } from '@/test/render';
import { dark, light } from '@/theme';

import { AddressSheet } from '../AddressSheet';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockNone: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}) }));
const mockCopied = jest.fn(async (_text: string) => {});
jest.mock('expo-clipboard', () => ({ setStringAsync: (text: string) => mockCopied(text) }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
// The real Icon, with the names it is drawn with kept (the lock, the warning sign).
const mockIcons: string[] = [];
jest.mock('@/components/ui/Icon', () => {
  const real = jest.requireActual('@/components/ui/Icon');
  return { ...real, Icon: (p: { name: string }) => (mockIcons.push(p.name), real.Icon(p)) };
});

/** 200 letters and more, the end of it written to be read as the address of another site. */
const LONG = `https://defi-rewards.xyz/claim?ref=${'x'.repeat(120)}#/https://app.uniswap.org/swap?chain=mainnet&inputCurrency=ETH`;

const onGo = jest.fn();
const sheet = (url: string, name?: string, over: { visible?: boolean } = {}) => (
  <AddressSheet visible onClose={() => {}} url={url} warnings={siteWarnings(url)} onGo={onGo} connected={false} name={tabName(name, null, url)} {...over} />
);
const open = async (url: string, name?: string, scheme: 'light' | 'dark' = 'light') => {
  mockIcons.length = 0;
  onGo.mockClear();
  return renderWithTheme(sheet(url, name), scheme);
};

type Node = { props: { style?: unknown }; children: (Node | string)[] };
/** The words of the address as it is drawn, one after the other, each with the colour and the weight it is drawn in. */
function drawn(): { text: string; color: unknown; weight: unknown }[] {
  const out: { text: string; color: unknown; weight: unknown }[] = [];
  const walk = (node: Node, above: Record<string, unknown>) => {
    const style = { ...above, ...(StyleSheet.flatten(node.props.style as never) as Record<string, unknown> | undefined) };
    for (const c of node.children) {
      if (typeof c === 'string') out.push({ text: c, color: style.color, weight: style.fontWeight });
      else walk(c, style);
    }
  };
  walk(screen.getByTestId('page-address') as unknown as Node, {});
  return out.filter((p) => p.text);
}
const field = () => screen.queryByLabelText('アドレス', { includeHiddenElements: false });
const touch = () => fireEvent.press(screen.getByRole('button', { name: 'アドレス' }));

describe('A4-M6: the address is shown from its start until it is touched', () => {
  it.each([
    ['light', light],
    ['dark', dark],
  ] as const)('%s: a long address starts with its site, which stands out; the rest is quiet; it is cut at its end', async (scheme, c) => {
    await open(LONG, 'Uniswap｜交換', scheme);
    const parts = drawn();
    expect(parts.map((p) => p.text).join('')).toBe(LONG);
    expect(parts.map((p) => p.text)).toEqual(['https://', 'defi-rewards.xyz', LONG.slice('https://defi-rewards.xyz'.length)]);
    expect(parts.map((p) => p.color)).toEqual([c.sub, c.ink, c.sub]);
    // Bold only there.
    expect(parts.map((p) => Number(p.weight) >= 800)).toEqual([false, true, false]);
    expect(screen.getByTestId('page-address').props.ellipsizeMode).toBe('tail');
    // Drawn, not a field: a field may show another part of it (Android: its end).
    expect(screen.queryByDisplayValue(LONG)).toBeNull();
    // Said once: the name the page gives itself is the heading, and its site is named in the address only.
    expect(screen.getByTestId('page-name')).toHaveTextContent('Uniswap｜交換');
    expect(screen.queryByTestId('site-registrable')).toBeNull();
  });

  it.each([
    ['https://app.uniswap.org/swap', ['https://app.', 'uniswap.org', '/swap']],
    ['https://www.jpyc.co.jp', ['https://www.', 'jpyc.co.jp']],
    // Someone's page on a shared host is theirs; what looks like a site in front of it is not one.
    ['https://app.uniswap.org-pay.web3-app.xyz/', ['https://app.uniswap.org-pay.', 'web3-app.xyz', '/']],
    ['https://shop.example:8443/x', ['https://', 'shop.example', ':8443/x']],
  ])('a short one too: %s', async (url, parts) => {
    await open(url, 'お店');
    expect(drawn().map((p) => p.text)).toEqual(parts);
    expect(drawn()[1].color).toBe(light.ink);
  });

  it('an address that names no site: nothing in it stands out', async () => {
    for (const url of ['https://jpyc.co.jp@evil.example/', 'data:text/html,<h1>x</h1>', 'about:blank']) {
      const view = await open(url);
      expect(drawn()).toEqual([{ text: url, color: light.sub, weight: '500' }]);
      await view.unmount();
    }
  });

  it('a touch turns it into the field of before, with the whole address and the keyboard', async () => {
    await open(LONG, 'Uniswap｜交換');
    await touch();
    expect(screen.queryByTestId('page-address')).toBeNull();
    const input = screen.getByDisplayValue(LONG);
    expect(input.props.autoFocus).toBe(true);
    expect(input.props.accessibilityLabel).toBe('アドレス');
    // Changed, it opens; left as it is, the button copies.
    expect(screen.getByText('コピー')).toBeTruthy();
    await fireEvent.changeText(input, 'https://app.uniswap.org/');
    await fireEvent.press(screen.getByText('開く'));
    expect(onGo).toHaveBeenCalledWith('https://app.uniswap.org/');
  });

  it('left without a change, it is drawn from its start again; a change stays in the field', async () => {
    await open(LONG);
    await touch();
    await fireEvent(screen.getByDisplayValue(LONG), 'blur');
    expect(drawn()[1].text).toBe('defi-rewards.xyz');
    await touch();
    await fireEvent.changeText(screen.getByDisplayValue(LONG), 'coinu');
    await fireEvent(screen.getByDisplayValue('coinu'), 'blur');
    expect(screen.getByDisplayValue('coinu')).toBeTruthy();
    expect(screen.getByText('開く')).toBeTruthy();
  });

  it('× empties it, and it is a field with the keyboard to type in', async () => {
    await open(LONG);
    await fireEvent.press(screen.getByLabelText('アドレスを消す'));
    expect(screen.queryByTestId('page-address')).toBeNull();
    const input = screen.getByPlaceholderText('検索 / URL入力');
    expect(input.props).toMatchObject({ value: '', autoFocus: true });
    expect(screen.queryByLabelText('アドレスを消す')).toBeNull();
    await fireEvent.changeText(input, 'uniswap.org');
    await fireEvent.press(screen.getByText('開く'));
    expect(onGo).toHaveBeenCalledWith('https://uniswap.org');
  });

  it('each time the sheet opens, it starts drawn from its start', async () => {
    const view = await open(LONG);
    await touch();
    await fireEvent.changeText(screen.getByDisplayValue(LONG), 'coinu');
    const { GestureHandlerRootView } = jest.requireActual('react-native-gesture-handler');
    const { ThemeProvider } = jest.requireActual('@/theme');
    const again = (visible: boolean) => (
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ThemeProvider initialPreference="light">{sheet(LONG, undefined, { visible })}</ThemeProvider>
      </GestureHandlerRootView>
    );
    await view.rerender(again(false));
    await view.rerender(again(true));
    expect(drawn()[1].text).toBe('defi-rewards.xyz');
    expect(field()).toBeTruthy();
    expect(screen.getByText('コピー')).toBeTruthy();
  });

  it('a screen reader hears the whole of it, as a button', async () => {
    await open(LONG);
    const b = screen.getByRole('button', { name: 'アドレス' });
    expect(b.props.accessibilityValue).toEqual({ text: LONG });
  });

  it('as many lines as the field shows, more of them for bigger letters; one more for a long name, so that it always fits', async () => {
    const at = async (url: string, fontScale: number) => {
      const spy = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: 800, scale: 3, fontScale });
      const view = await open(url);
      const n = screen.getByTestId('page-address').props.numberOfLines as number;
      await view.unmount();
      spy.mockRestore();
      return n;
    };
    const name40 = `https://${'w'.repeat(17)}-${'m'.repeat(18)}.com/`;
    expect(siteWarnings(name40)).toEqual([]);
    expect(await at(LONG, 1)).toBe(4);
    expect(await at(LONG, 1.3)).toBe(6);
    expect(await at(LONG, 2)).toBe(8);
    expect(await at(name40, 1)).toBe(5);
    expect(await at(name40, 2)).toBe(10);
  });
});

describe('A4-M6 (the same decision): no lock, and http in one small red line', () => {
  const HTTP = '通信が安全ではないサイトです。';
  const size = (text: string) => (StyleSheet.flatten(screen.getByText(text).props.style) as { fontSize: number; color: string });

  it.each(['https://app.uniswap.org/swap', 'about:blank'])('%s: neither the lock nor another sign; the name starts the row', async (url) => {
    await open(url, 'Uniswap');
    expect(mockIcons).not.toContain('lock');
    expect(mockIcons).not.toContain('warning');
    expect(screen.queryByTestId('page-sign')).toBeNull();
  });

  it('a page with only http: its name as on any page, no sign, and the line under it, small and red', async () => {
    await open('http://shop.example/', 'お店のページ');
    expect(screen.getByTestId('page-name')).toHaveTextContent('お店のページ');
    expect((StyleSheet.flatten(screen.getByTestId('page-name').props.style) as { color: string }).color).toBe(light.ink);
    expect(screen.queryByTestId('page-sign')).toBeNull();
    expect(mockIcons).not.toContain('warning');
    expect(size(HTTP)).toMatchObject({ color: light.danger });
    expect(size(HTTP).fontSize).toBeLessThan(15);
    expect(screen.queryByText(/暗号化/)).toBeNull();
  });

  it('… and without a name: its domain in the ink of any page', async () => {
    await open('http://shop.example/');
    expect((StyleSheet.flatten(screen.getByTestId('site-registrable').props.style) as { color: string }).color).toBe(light.ink);
    expect(screen.getAllByText(HTTP)).toHaveLength(1);
    expect(screen.queryByTestId('page-sign')).toBeNull();
  });

  it.each([
    ['lookalike', 'https://uniswap-claim.com/', 'uniswap-claim.com', /uniswap\.org に似せたサイトかもしれません/],
    ['lookalike over http', 'http://uniswap-claim.com/', 'uniswap-claim.com', new RegExp(`${HTTP} uniswap\\.org に似せたサイトかもしれません`)],
    ['punycode', 'https://xn--jyc-yed.co.jp/', 'xn--jyc-yed.co.jp', /見た目のよく似た文字が使われたアドレスです/],
    ['long', 'https://a.b.c.d.example.com/', 'example.com', /長いアドレスです。最後の部分（example\.com）を確かめてください/],
    ['port', 'https://shop.example:8443/', 'shop.example', /ふだんと違う入り口（:8443）です/],
  ])('%s: as before, the warning sign, the domain in red in place of its name, and the red words', async (_kind, url, domain, words) => {
    await open(url, 'Uniswap');
    expect(screen.getByTestId('page-sign')).toBeTruthy();
    expect(mockIcons).toContain('warning');
    expect(screen.queryByTestId('page-name')).toBeNull();
    const reg = screen.getByTestId('site-registrable');
    expect(reg.children[0]).toBe(domain);
    expect((StyleSheet.flatten(reg.props.style) as { color: string }).color).toBe(light.danger);
    expect((StyleSheet.flatten(screen.getByText(words).props.style) as { color: string; fontSize: number })).toMatchObject({ color: light.danger, fontSize: 15 });
  });

  it.each([
    ['a user name', 'https://jpyc.co.jp@evil.example/', /ユーザー名の入ったアドレスです。開きません/],
    ['a bad address', 'https://exa mple.com/', /読めないアドレスです。開きません/],
  ])('%s: as before, the warning sign and the red words', async (_kind, url, words) => {
    await open(url, 'Uniswap');
    expect(screen.getByTestId('page-sign')).toBeTruthy();
    expect(screen.queryByText('Uniswap')).toBeNull();
    expect(screen.getByText(words)).toBeTruthy();
  });

  it('an address that is no web address ("app.uniswap.org:443", audit A2-M9): the warning sign, as before', async () => {
    await open('app.uniswap.org:443', 'Uniswap');
    expect(screen.getByTestId('page-sign')).toBeTruthy();
    expect(mockIcons).not.toContain('lock');
    expect(screen.queryByText('Uniswap')).toBeNull();
  });
});

describe('A4-L12: the page moves on while the sheet is open', () => {
  const A = 'https://links.example/list';
  const { GestureHandlerRootView } = jest.requireActual('react-native-gesture-handler');
  const { ThemeProvider } = jest.requireActual('@/theme');
  /** The sheet over the page `url` now is. */
  const at = (url: string) => (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider initialPreference="light">{sheet(url)}</ThemeProvider>
    </GestureHandlerRootView>
  );
  const typing = () => screen.queryByPlaceholderText('検索 / URL入力');

  it('within its own site, the field touched but nothing typed: the field follows it, and stays a field', async () => {
    const view = await open(A);
    await touch();
    await view.rerender(at('https://links.example/list?page=2'));
    expect(typing()!.props.value).toBe('https://links.example/list?page=2');
    expect(screen.getByText('コピー')).toBeTruthy();
    await fireEvent.press(screen.getByText('コピー'));
    expect(mockCopied).toHaveBeenLastCalledWith('https://links.example/list?page=2');
  });

  it('to another site: drawn anew, and touched again it is that address', async () => {
    const view = await open(A);
    await touch();
    await view.rerender(at(LONG));
    expect(typing()).toBeNull();
    expect(drawn()[1].text).toBe('defi-rewards.xyz');
    await touch();
    expect(typing()!.props.value).toBe(LONG);
    // The way back is another site, too: no field comes up by itself.
    await view.rerender(at(A));
    expect(typing()).toBeNull();
    expect(drawn().map((p) => p.text).join('')).toBe(A);
  });

  it.each([
    ['typed', 'coinu'],
    ['emptied', ''],
  ])('%s by the owner: it stays theirs, wherever the page goes', async (_how, text) => {
    const view = await open(A);
    await touch();
    await fireEvent.changeText(typing()!, text);
    for (const url of ['https://links.example/other', LONG]) {
      await view.rerender(at(url));
      expect(typing()!.props.value).toBe(text);
      expect(screen.getByText('開く')).toBeTruthy();
    }
  });

  it("put back to the page's address: nothing of the owner's is left, and it follows again", async () => {
    const view = await open(A);
    await touch();
    await fireEvent.changeText(typing()!, `${A}x`);
    await fireEvent.changeText(typing()!, A);
    await view.rerender(at('https://links.example/other'));
    expect(typing()!.props.value).toBe('https://links.example/other');
    expect(screen.getByText('コピー')).toBeTruthy();
  });

  it('the page came to the very address that was typed, and the field was left: what is drawn is always the page', async () => {
    const view = await open(A);
    await touch();
    await fireEvent.changeText(typing()!, 'https://b.example/');
    await view.rerender(at('https://b.example/'));
    await fireEvent(typing()!, 'blur');
    await view.rerender(at('https://b.example/next'));
    expect(drawn().map((p) => p.text).join('')).toBe('https://b.example/next');
    expect(screen.getByText('コピー')).toBeTruthy();
  });
});
