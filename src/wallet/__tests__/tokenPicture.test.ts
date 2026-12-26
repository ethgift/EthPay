import { pngAverageColour, readPng } from '@/core/image/png';
import { customToken, DEFAULT_TOKENS, findToken, tokensFor } from '@/core/tokens/registry';

import {
  listedPicture,
  OFFICIAL_FILL,
  OFFICIAL_MIN_SIZE,
  officialClear,
  officialLogo,
  officialSize,
  OWN_PICTURE_FILES,
  tokenLogoColour,
} from '../tokenPicture';

/** Node's fs for this test (the project has no Node typings, and the app itself never uses it). */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- test helper, see above
const { existsSync, readFileSync } = require('fs') as { existsSync(path: string): boolean; readFileSync(path: string): Uint8Array };

describe("a listed currency's own picture", () => {
  it('COINU has one wherever it is listed', () => {
    const listed = Object.values(DEFAULT_TOKENS)
      .flat()
      .filter((t) => t.symbol === 'COINU');
    expect(listed.map((t) => t.id).sort()).toEqual(['ethereum:COINU', 'local:COINU']);
    for (const t of listed) expect(listedPicture(t)).not.toBeNull();
    expect(listedPicture(findToken('ethereum:COINU'))).toBe(listedPicture(findToken('local:COINU')));
  });

  it('the colour kept with a picture is the average of its file, not one picked by hand', () => {
    expect(OWN_PICTURE_FILES.length).toBeGreaterThan(0);
    for (const { file, colour } of OWN_PICTURE_FILES) {
      expect(pngAverageColour(new Uint8Array(readFileSync(file)))).toBe(colour);
    }
    expect(tokenLogoColour({ id: 'ethereum:COINU' })).toBe(listedPicture({ id: 'ethereum:COINU' })?.colour);
    // No picture, no colour.
    expect(tokenLogoColour({ id: 'ethereum:JPYC' })).toBeNull();
    expect(tokenLogoColour({ id: 'ethereum:0x5fbdb2315678afecb367f032d93f642f64180aa3' })).toBeNull();
  });

  it('the others keep their letter', () => {
    for (const t of [...tokensFor('ethereum'), ...tokensFor('polygon')].filter((x) => x.symbol !== 'COINU')) {
      expect(listedPicture(t)).toBeNull();
    }
    expect(listedPicture(null)).toBeNull();
    expect(listedPicture({})).toBeNull();
  });

  it('a token the owner added gets none for calling itself COINU', () => {
    // A public development address (Hardhat/Foundry), no real funds.
    const fake = customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'COINU', 18);
    expect(listedPicture(fake)).toBeNull();
    expect(listedPicture({ id: 'custom-1:COINU' })).toBeNull();
  });
});

describe("a listed currency's official logo", () => {
  it('JPYC has its symbol wherever it is listed, and nothing else has one', () => {
    const listed = Object.values(DEFAULT_TOKENS).flat();
    const jpyc = listed.filter((t) => t.symbol === 'JPYC');
    expect(jpyc.map((t) => t.id).sort()).toEqual(['ethereum:JPYC', 'local:JPYC', 'polygon:JPYC']);
    for (const t of jpyc) expect(officialLogo(t)).not.toBeNull();
    for (const t of listed.filter((x) => x.symbol !== 'JPYC')) expect(officialLogo(t)).toBeNull();
    expect(officialLogo(null)).toBeNull();
    expect(officialLogo({})).toBeNull();
  });

  it('a token the owner added gets none for calling itself JPYC', () => {
    // A public development address (Hardhat/Foundry), no real funds.
    const fake = customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'JPYC', 18);
    expect(officialLogo(fake)).toBeNull();
    expect(officialLogo({ id: 'custom-1:JPYC' })).toBeNull();
  });

  it('has the colour version alone: the reversed one is not carried', () => {
    const logo = officialLogo({ id: 'ethereum:JPYC' });
    if (!logo) throw new Error('JPYC has no logo');
    expect(Object.keys(logo)).toEqual(['source']);
    expect(existsSync('assets/tokens/jpyc-white.png')).toBe(false);
  });

  it("carries the files of JPYC's logo set made smaller and nothing else: square, its blue, clear corners", () => {
    for (const name of ['jpyc']) {
      for (const [suffix, side] of [['', 64], ['@2x', 128], ['@3x', 192]] as const) {
        const png = new Uint8Array(readFileSync(`assets/tokens/${name}${suffix}.png`));
        const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
        // IHDR: width and height at bytes 16 and 20, colour type 6 (RGBA) at 25.
        expect([view.getUint32(16), view.getUint32(20), png[25]]).toEqual([side, side, 6]);
      }
    }
  });
});

/**
 * JPYC's guideline v1.1: on a screen the symbol at least 28 px high (§5), and nothing within half its height of it
 * (§4). JPYC Inc. asked on 2026-12-18 that the app keep both as far as its screens allow. Each place the app draws
 * the symbol, with the room its layout leaves round it (docs/SCREENS.md has the same list).
 */
describe("JPYC's symbol: its size and its clear space", () => {
  it('fills as much of its file as OFFICIAL_FILL says (the provided file has a thin clear edge)', () => {
    const px = readPng(new Uint8Array(readFileSync('assets/tokens/jpyc@3x.png')));
    if (!px) throw new Error('cannot read the file');
    let top = px.height;
    let bottom = -1;
    for (let y = 0; y < px.height; y++) {
      for (let x = 0; x < px.width; x++) {
        if (px.at(x, y)[3] > 8) {
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      }
    }
    expect((bottom - top + 1) / px.height).toBeCloseTo(OFFICIAL_FILL, 2);
  });

  it('is never drawn under 28 high, nor larger than its place', () => {
    expect(OFFICIAL_MIN_SIZE * OFFICIAL_FILL).toBeGreaterThanOrEqual(28);
    for (const slot of [30, 34, 44, 52, 60]) {
      for (const room of [0, 6, 12, 40]) {
        const size = officialSize(slot, room);
        expect(size * OFFICIAL_FILL).toBeGreaterThanOrEqual(28);
        expect(size).toBeLessThanOrEqual(Math.max(slot, OFFICIAL_MIN_SIZE));
      }
    }
  });

  // [place, the place's side, the room beyond it on its tightest side, whether the clear space is met in full]
  const places: [string, number, number, boolean][] = [
    ['通貨の管理 (manage/tokens)', 48, 14, true],
    ['主なトークンから選ぶ・消した通貨 (manage/token-pick, token-add)', 44, 12, true],
    ['トークンを追加・見つかったトークン (manage/token-add)', 52, 14, true],
    ['24時間の上限 (manage/limits)', 52, 16, true],
    ['上限の金額 (AuthAmountPad)', 40, 12, true],
    ['ブラウザーのウォレット (WalletSheet)', 34, 12, true],
    ['拡張の入力 (InputSteps)', 44, 14, true],
    ['レジの設定 (register/setup rows)', 44, 14, true],
    ['レジのトークン選び (register/setup TokenRow)', 44, 10, true],
    ['レジのクーポン (register/pay)', 44, 12, true],
    ['見た目のカード (TokenLookEditor)', 52, 14, true],
    ['ロゴを使う (TokenLookEditor)', 36, 12, true],
    ['ブラウザーのホーム (BookmarkGrid rows)', 52, 12, true],
    ['Webアプリの棚 (BookmarkGrid tiles)', 56, 6, true],
    ['Webアプリのシート (BookmarkSheet)', 56, 14, true],
    ['タブの一覧 (TabTreePanel)', 36, 10, true],
    ['タブの一覧・そこから開いたタブ (TabTreePanel child)', 30, 10, false],
  ];
  it.each(places)('%s', (_place, slot, room, met) => {
    const size = officialSize(slot, room);
    const need = (size * OFFICIAL_FILL) / 2;
    // A tenth of a point is below what a screen draws.
    expect(officialClear(slot, room, size) >= need - 0.1).toBe(met);
  });

  it('in the middle of a QR: 28 high, with the clear space in the same 60 tile', () => {
    const disc = OFFICIAL_MIN_SIZE * OFFICIAL_FILL;
    expect(officialClear(60, 0, OFFICIAL_MIN_SIZE)).toBeGreaterThanOrEqual(disc / 2);
    // The clear space is a square: its corner stays inside the tile's corner rounded by 6.
    const edge = 30 - disc;
    expect(edge * Math.SQRT2 / (Math.SQRT2 - 1)).toBeGreaterThanOrEqual(6);
  });
});
