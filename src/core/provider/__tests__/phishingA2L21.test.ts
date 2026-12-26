/**
 * A2-L21 (docs/security/AUDIT_2026-12-11.md), from the PoCs F04-05-code and F04-05-impact with the alike-letters part
 * turned: a known name written with alike letters inside a longer part (rnetamask-restore.com, unisvvap-claim.com,
 * 0pensea-drop.io) got no warning, though the same letters alone in a part did (rnetamask.com). Now it is warned too,
 * as docs/SCREENS.md (アドレス: vv・rn・0・1 の似た字も) says.
 *
 * D124 (the owner, 2026-12-13): the finding's other three shapes are warned too: ① a part that is exactly a known name
 * (app.uniswap.secure-session-verify.com), ② a short name as a word between hyphens (jpyc-airdrop.com), ③ a part with
 * its hyphens taken out (eth-pay-official.com). So a project's own page on a shared platform (jpyc.substack.com) and
 * some sites that imitate nothing (hotel-lido.com, seth-payne.com) are warned by design; the page still opens.
 */
import { siteWarnings } from '../phishing';

const lookalikes = (u: string) => siteWarnings(u).filter((w) => w.kind === 'lookalike');

describe('A2-L21: a known name in alike letters inside a longer part is warned', () => {
  it.each([
    ['https://rnetamask-restore.com/', 'metamask.io'],
    ['https://unisvvap-claim.com/', 'uniswap.org'],
    ['https://0pensea-drop.io/', 'opensea.io'],
    ['https://wallet.rnetamask-restore.com/', 'metamask.io'],
    ['https://rnetarnask-support.com/', 'metamask.io'],
    ['https://get-0pensea.io/', 'opensea.io'],
    ['https://p0lygonscan-verify.com/', 'polygonscan.com'],
    ['https://bitc0inu-airdrop.com/', 'bitcoinu.org'],
  ])('%s -> %s', (u, of) => {
    expect(siteWarnings(u)).toEqual([{ kind: 'lookalike', of }]);
  });

  it('the same before a user name: the address is still never opened, and the site it plays is named', () => {
    expect(siteWarnings('https://rnetamask-restore.com@evil.example/')).toEqual([{ kind: 'userinfo' }, { kind: 'lookalike', of: 'metamask.io' }]);
  });

  it('the shapes warned before are warned as before', () => {
    expect(lookalikes('https://rnetamask.com/')).toEqual([{ kind: 'lookalike', of: 'metamask.io' }]);
    expect(lookalikes('https://app.unisvvap.org/')).toEqual([{ kind: 'lookalike', of: 'uniswap.org' }]);
    expect(lookalikes('https://uniswap-claim.com/')).toEqual([{ kind: 'lookalike', of: 'uniswap.org' }]);
    expect(lookalikes('https://1inch-claim.com/')).toEqual([{ kind: 'lookalike', of: '1inch.io' }]);
  });
});

describe('A2-L21: ordinary addresses stay quiet', () => {
  it.each([
    'https://app.uniswap.org/',
    'https://www.jpyc.co.jp/',
    'https://jpyc.jp/',
    'https://sepolia.etherscan.io/',
    'https://ethpay.dev/',
    'https://example.com/',
    // Folded, "1inch" is "linch": a word that has "linch" in plain letters is not the name.
    'https://linchpin.com/',
    'https://linchpin2021.com/',
    'https://flinch2024.com/',
    // rn, 1 and 0 in ordinary names.
    'https://learn-turnover.com/',
    'https://modern1.com/',
    'https://learn.example.com/',
    'https://turnover.jp/',
    'https://www.yahoo.co.jp/',
    'https://github.com/',
    'https://evil.github.io/',
  ])('%s', (u) => {
    expect(lookalikes(u)).toEqual([]);
  });
});

describe('D124: the three natural shapes of imitation are warned', () => {
  it.each([
    // ① a part that is exactly a known name, as a subdomain.
    ['https://app.uniswap.secure-session-verify.com/', 'uniswap.org'],
    ['https://ethpay.support-center.com/', 'ethpay.dev'],
    ['https://wallet.metamask.restore-help.net/', 'metamask.io'],
    ['https://jpyc.claim-now.xyz/', 'jpyc.co.jp'],
    // ② a short name as a word between hyphens.
    ['https://jpyc-airdrop.com/', 'jpyc.co.jp'],
    ['https://aave-claim.com/', 'aave.com'],
    ['https://claim-lido-rewards.io/', 'lido.fi'],
    ['https://app.jpyc-bonus.net/', 'jpyc.co.jp'],
    // ③ a part with its hyphens taken out.
    ['https://eth-pay-official.com/', 'ethpay.dev'],
    ['https://uni-swap-claim.com/', 'uniswap.org'],
    ['https://open-sea.io/', 'opensea.io'],
    ['https://meta-mask-restore.com/', 'metamask.io'],
    ['https://eth--pay.com/', 'ethpay.dev'],
  ])('%s -> %s', (u, of) => {
    expect(lookalikes(u)).toEqual([{ kind: 'lookalike', of }]);
  });

  it("a project's page on a shared platform is warned now, as jpyc.notion.site already was (the owner took this)", () => {
    for (const u of [
      'https://jpyc.substack.com/',
      'https://jpyc.connpass.com/',
      'https://jpyc.peatix.com/',
      'https://jpyc.stores.jp/',
      'https://metamask.zendesk.com/',
      'https://opensea.zendesk.com/',
      'https://1inch.zendesk.com/',
      'https://uniswap.mirror.xyz/',
      'https://lido.mirror.xyz/',
      'https://aave.mirror.xyz/',
      'https://uniswap.typeform.com/',
      'https://uniswap.medium.com/',
      'https://etherscan.freshdesk.com/',
      'https://curve.substack.com/',
      'https://bitcoinu.someone.workers.dev/',
      'https://jpyc.notion.site/',
      'https://metamask.github.io/',
    ]) expect(lookalikes(u)).toHaveLength(1);
  });

  it('some sites that imitate nothing are warned too (the decision names them); the known sites themselves are not', () => {
    for (const u of ['https://hotel-lido.com/', 'https://aave-linguistics.org/', 'https://open-sea-fishing.com/', 'https://seth-payne.com/']) {
      expect(lookalikes(u)).toHaveLength(1);
    }
    for (const u of ['https://app.uniswap.org/', 'https://www.jpyc.co.jp/', 'https://app.aave.com/', 'https://stake.lido.fi/', 'https://ethpay.dev/', 'https://bitcoinu.org/']) {
      expect(siteWarnings(u)).toEqual([]);
    }
  });

  it('a short name inside a word, not between hyphens, stays quiet', () => {
    for (const u of ['https://aavegotchi.com/', 'https://lidocaine.example/', 'https://lidofish.com/', 'https://jpycafe.jp/', 'https://ethernet-pay.com/']) {
      expect(lookalikes(u)).toEqual([]);
    }
  });
});
