/**
 * R2-L2 (docs/security): the guide's browser stays on the provider's own hosts in the top frame.
 */
import { AI_GUIDES } from '../aiGuides';
import { decideGuideNav, isGuideHost } from '../guideNav';

const CLAUDE = AI_GUIDES.claude.hosts;

describe('R2-L2: where a guide may go', () => {
  it('every guide starts on one of its own hosts', () => {
    for (const g of Object.values(AI_GUIDES)) expect(isGuideHost(g.url, g.hosts)).toBe(true);
  });

  it('only https on a listed host exactly, with no port and no user name', () => {
    expect(isGuideHost('https://platform.claude.com/apps', CLAUDE)).toBe(true);
    for (const u of [
      'http://platform.claude.com/apps',
      'https://platform.claude.com:8443/apps',
      'https://platform.claude.com.evil.example/',
      'https://evil-claude.com/',
      'https://x.platform.claude.com/',
      'https://platform.claude.com@evil.example/',
      'https://evil.example/?https://platform.claude.com/',
      'about:blank',
    ])
      expect(isGuideHost(u, CLAUDE)).toBe(false);
  });

  it('a top-frame page elsewhere is offered to the ordinary browser; another app is refused without a word', () => {
    expect(decideGuideNav({ url: 'https://platform.claude.com/apps', isTopFrame: true }, CLAUDE)).toEqual({ load: true });
    expect(decideGuideNav({ url: 'https://evil.example/', isTopFrame: true }, CLAUDE)).toEqual({ load: false, outside: 'https://evil.example/' });
    // Android sends no isTopFrame: the top frame.
    expect(decideGuideNav({ url: 'https://evil.example/' }, CLAUDE)).toEqual({ load: false, outside: 'https://evil.example/' });
    for (const url of ['ethpay://manage/limits', 'intent://x#Intent;end', 'mailto:a@b.example', 'https://u@platform.claude.com/', 'data:text/html,hi', 'about:blank'])
      expect(decideGuideNav({ url }, CLAUDE)).toEqual({ load: false });
  });

  it('frames inside a guide page (a captcha, a payment form) load over https only', () => {
    expect(decideGuideNav({ url: 'https://js.stripe.com/v3/x', isTopFrame: false }, CLAUDE)).toEqual({ load: true });
    expect(decideGuideNav({ url: 'about:srcdoc', isTopFrame: false }, CLAUDE)).toEqual({ load: true });
    expect(decideGuideNav({ url: 'http://tracker.example/', isTopFrame: false }, CLAUDE)).toEqual({ load: false });
    expect(decideGuideNav({ url: 'ethpay://manage/limits', isTopFrame: false }, CLAUDE)).toEqual({ load: false });
  });
});
