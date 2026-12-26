/** Audit R2-L3: only an icon the app wrote itself is ever handed to the phone's image decoder. */
import { appDriver } from '../appDriver';
import { getSiteMeta, refreshSiteIcon } from '../siteMetaState';
import { downloadImageResult } from '../downloadImage';

jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
// The site answered, with no picture.
jest.mock('../downloadImage', () => ({ downloadImageResult: jest.fn(async () => ({ bytes: null, unreached: false })) }));
const download = downloadImageResult as jest.MockedFunction<typeof downloadImageResult>;

const keep = (origin: string, meta: object) => appDriver().set(`site.v1:${origin}`, JSON.stringify(meta));

describe('R2-L3: icons kept on the device', () => {
  it("an icon kept before (the site's own file, WebP here) is not shown, and is looked for again", async () => {
    const site = 'https://old-webp.example.org';
    keep(site, { name: 'Old', icon: 'data:image/webp;base64,UklGRgAAAABXRUJQ', bleed: true, guessed: false, at: 5 });
    expect(getSiteMeta(site)).toMatchObject({ name: 'Old', icon: null, bleed: false, at: 0 });
    await refreshSiteIcon(site, undefined, 1_000);
    expect(download).toHaveBeenCalled();
  });

  it('a PNG kept before the app wrote its own is dropped too; one the app wrote (v 2) is kept', () => {
    keep('https://old-png.example.org', { name: null, icon: 'data:image/png;base64,iVBORw0KGgo=', bleed: false, at: 5 });
    expect(getSiteMeta('https://old-png.example.org')?.icon).toBeNull();
    keep('https://new-png.example.org', { name: null, icon: 'data:image/png;base64,iVBORw0KGgo=', bleed: false, at: 5, v: 2 });
    expect(getSiteMeta('https://new-png.example.org')?.icon).toBe('data:image/png;base64,iVBORw0KGgo=');
    keep('https://new-gif.example.org', { name: null, icon: 'data:image/gif;base64,R0lGODlh', bleed: false, at: 5, v: 2 });
    expect(getSiteMeta('https://new-gif.example.org')?.icon).toBeNull();
  });
});
