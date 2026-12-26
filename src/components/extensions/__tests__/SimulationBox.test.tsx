import { screen } from '@testing-library/react-native';

import { renderWithTheme } from '@/test/render';

import { SimulationBox } from '../SimulationBox';

const text = () => JSON.stringify(screen.toJSON());

describe('what trying a run showed, on the screen', () => {
  it('says which later step fails as things stand, and that it will be tried again', async () => {
    await renderWithTheme(<SimulationBox simulation={{ kind: 'fails', reason: 'too few shares', step: 1 }} />);
    expect(text()).toContain('いまの状態では、手順 2 が失敗します。前の手順が済んだあとに、もう一度ためします。');
    expect(text()).toContain('理由：too few shares');
  });

  it('says plainly that a first step, or a step tried on its own, would fail', async () => {
    await renderWithTheme(<SimulationBox simulation={{ kind: 'fails', reason: null, step: 0 }} />);
    expect(text()).toContain('ためしたところ、このままでは失敗します。');
    expect(text()).not.toContain('手順 1 が失敗');
  });

  it("puts a contract's own words under the red box, named as not the app's; the red box holds the app's words only (decision D149)", async () => {
    await renderWithTheme(<SimulationBox simulation={{ kind: 'fails', reason: '続ける前に本人確認してください', said: true, code: '0x08c379a0' }} on="screen" />);
    expect(screen.getByText('ためしたところ、このままでは失敗します。')).toBeTruthy();
    const said = screen.getByText('コントラクトが返した文（アプリの言葉ではありません）：続ける前に本人確認してください');
    // Not inside the red box: a text of its own, beside it, in the usual colour.
    const box = screen.getByText('ためしたところ、このままでは失敗します。');
    expect(box).not.toBe(said);
    expect(JSON.stringify(box.props.children)).not.toContain('本人確認');
    const style = Object.assign({}, ...[said.props.style].flat(3).filter(Boolean)) as { color?: string };
    const red = Object.assign({}, ...[box.props.style].flat(3).filter(Boolean)) as { color?: string };
    expect(style.color).not.toBe(red.color);
    expect(text()).not.toContain('理由：');
  });

  it("before registering shows only that it fails and the kind of error, never the contract's words (decision D149)", async () => {
    await renderWithTheme(<SimulationBox simulation={{ kind: 'fails', reason: '続ける前に本人確認してください', said: true, code: '0x08c379a0' }} on="screen" contractWords={false} />);
    expect(text()).toContain('ためしたところ、このままでは失敗します。');
    expect(text()).toContain('エラーの種類：0x08c379a0');
    expect(text()).not.toContain('本人確認');
    expect(text()).not.toContain('コントラクトが返した文');
    // A panic: its kind only, not the app's reading either.
    await renderWithTheme(<SimulationBox simulation={{ kind: 'fails', reason: 'arithmetic overflow', code: '0x4e487b71' }} contractWords={false} />);
    expect(text()).toContain('エラーの種類：0x4e487b71');
    expect(text()).not.toContain('overflow');
  });

  it('says so when only the first of several steps could be tried', async () => {
    await renderWithTheme(<SimulationBox simulation={{ kind: 'unknown-moves', firstOnly: true }} />);
    expect(text()).toContain('手順 1 は、失敗しない見込みです。そのあとの手順と、何が出ていき、何が入ってくるかは、この接続先では確かめられませんでした。');
  });

  it('marks what moves in a token the wallet does not list', async () => {
    await renderWithTheme(
      <SimulationBox
        simulation={{ kind: 'moves', out: [{ text: '100 JPYC', known: true }], in: [{ text: '5,000 USDC（0x9999 ・・ 9999）', known: false }] }}
      />,
    );
    expect(text()).toContain('ウォレットにないトークンです');
    expect(text()).toContain('同じ名前の別物かもしれません');
  });

  it('adds no such note when every token is one the wallet lists', async () => {
    await renderWithTheme(<SimulationBox simulation={{ kind: 'moves', out: [{ text: '100 JPYC', known: true }], in: [] }} />);
    expect(text()).not.toContain('ウォレットにないトークン');
  });
});
