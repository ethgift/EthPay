/** Audit R2-L11: a tile does not make the app contact a site; only a bookmark of a site never looked for does. */
import { act } from '@testing-library/react-native';

import { renderWithTheme } from '@/test/render';
import { retrySiteIcons } from '@/wallet/siteIconTries';
import { refreshSiteIcon } from '@/wallet/siteMetaState';

import { SiteIcon } from '../SiteIcon';

jest.mock('@/wallet/siteMetaState', () => ({ useSiteMeta: () => null, refreshSiteIcon: jest.fn(async () => {}) }));
const refresh = refreshSiteIcon as jest.MockedFunction<typeof refreshSiteIcon>;

describe('R2-L11: SiteIcon', () => {
  it('shows what is kept and asks no site, unless it is a bookmark', async () => {
    await renderWithTheme(<SiteIcon url="https://tracker.example.org/" label="tracker.example.org" />);
    expect(refresh).not.toHaveBeenCalled();
    await renderWithTheme(<SiteIcon url="https://saved.example.org/" label="saved" lookUp />);
    expect(refresh).toHaveBeenCalledWith('https://saved.example.org');
  });

  it('a bookmark asks again when the browser home comes back into view (a look made offline did not count); other tiles do not', async () => {
    await renderWithTheme(
      <>
        <SiteIcon url="https://seen.example.org/" label="seen" />
        <SiteIcon url="https://app.uniswap.org/" label="Uniswap" lookUp />
      </>,
    );
    refresh.mockClear();
    await act(async () => retrySiteIcons());
    expect(refresh.mock.calls).toEqual([['https://app.uniswap.org']]);
  });
});
