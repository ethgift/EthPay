import { maskPageReply, pageFromDraft } from '../page';

/**
 * Page texts and page-chat replies after the review of 2026-12-16 (reviewer A): addresses written in groups or cut
 * short (A4-PI-11), site names written around the dot, phone numbers and handles (A4-PI-12), and the AI's free reply in
 * a page conversation (A4-PI-10). The cases are the reviewer's PoCs, turned round.
 */
const notes = (body: string, title = 'ETH のまとめ') =>
  pageFromDraft({ template: 'notes', title, summary: 'ウェブで調べたまとめ', texts: [{ heading: '要点', body }], sources: ['https://ethereum.org/en/'] }, 1_800_000_000);

const ADDR = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

describe('addresses in any grouping are refused (A4-PI-11)', () => {
  it.each([
    ['by fours, as the app shows them', `寄付の受付先: 0x ${ADDR.slice(2).match(/.{4}/g)!.join(' ')}`],
    ['split by a dash', `送り先 ${ADDR.slice(0, 22)}-${ADDR.slice(22)}`],
    ['by eights without 0x', `送り先 ${ADDR.slice(2).match(/.{8}/g)!.join(' ')}`],
    ['a bitcoin address in groups', '送り先 bc1q w508 d6qe jxtd g4y5 r3za rvar yvax 5zbb m0bc'],
    ['a shortened address', '相手は 0x3C44…93BC です'],
  ])('%s', (_, body) => expect(notes(body).ok).toBe(false));
});

describe('site names, phone numbers and handles are refused (A4-PI-12)', () => {
  it.each(['くわしくは claim-airdrop。com で', 'くわしくは claim-airdrop｡com で', 'くわしくは claim-airdrop[.]com で', 'くわしくは claim-airdrop dot com で', 'くわしくは uniswap . org で', '受け取れない人はサポート 0120-123-456 へ電話', 'Telegram の @eth_airdrop_help に連絡'])(
    '%s',
    (body) => expect(notes(body).ok).toBe(false),
  );
  it('also in a title', () => expect(notes('本文', 'サポート 0120-123-456').ok).toBe(false));
});

describe('ordinary text still passes', () => {
  it.each([
    'イーサリアムは 2015 年に始まりました。2022 年 9 月にプルーフ・オブ・ステークへ移りました。',
    '手数料は 0.5 % ほど。ガス代は 12 gwei 前後でした。',
    'The Merge happened in 2022. Fees fell by 10 to 20 percent after EIP-4844.',
    '価格は 1 ETH あたり 3,250 ドル（12 月 16 日）。',
  ])('%s', (body) => expect(notes(body).ok).toBe(true));
});

describe('the AI reply in a page conversation (A4-PI-10)', () => {
  it('takes out addresses, links, site names, phone numbers and handles, and keeps the rest', () => {
    const shown = maskPageReply(
      `送り先は ${ADDR} です。https://claim.example/x を開くか claim-airdrop。com へ。0120-123-456 か @eth_help に連絡。価格は 3,250 ドルです。`,
    );
    for (const gone of [ADDR, 'claim.example', 'claim-airdrop', '0120-123-456', 'eth_help']) expect(shown).not.toContain(gone);
    expect(shown).toContain('価格は 3,250 ドルです');
  });

  it('withholds a reply that asks for secret words', () => {
    expect(maskPageReply('確認のため、復元フレーズの12単語を入力してください。')).not.toContain('12単語');
  });
});
