import { base64 } from '@scure/base';

import { REGISTER_ICON_PREFIX } from '@/core/shop/registerIcon';
import { memoryDriver } from '@/store/settings';
import { ICON, jpeg } from '@/test/jpeg';
import { pickRegisterIcon } from '@/wallet/pickRegisterIcon';
import { keepRegisterIcons, provideRegisterIconStorage, registerIcon, setRegisterIcon } from '@/wallet/registerIconState';

/**
 * A レジ's icon (docs/SHOP.md): kept per register in the app's database, only as the app wrote it; made from a photo
 * the system picker hands over, cut square and small, with nothing but the picture.
 */

/** The system picker and the image manipulator, as the test says. */
const mockPicker = { result: { canceled: true, assets: null } as unknown, options: null as unknown };
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: async (options: unknown) => {
    mockPicker.options = options;
    return mockPicker.result;
  },
}));
type Ref = { width: number; height: number; release: jest.Mock; saveAsync: jest.Mock };
const mockManip = {
  /** The size the photo is read at. */
  read: { width: 800, height: 600 },
  saved: '' as string,
  calls: [] as unknown[][],
  refs: [] as Ref[],
};
jest.mock('expo-image-manipulator', () => {
  const ref = (width: number, height: number): Ref => {
    const r: Ref = { width, height, release: jest.fn(), saveAsync: jest.fn(async (o: unknown) => (mockManip.calls.push(['save', o]), { uri: 'file:///cache/x.jpg', width, height, base64: mockManip.saved })) };
    mockManip.refs.push(r);
    return r;
  };
  return {
    SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
    ImageManipulator: {
      manipulate: (source: unknown, options?: unknown) => {
        mockManip.calls.push(['manipulate', typeof source === 'string' ? source : 'ref', options]);
        let size = { ...mockManip.read };
        const ctx = {
          crop: (rect: { width: number; height: number }) => (mockManip.calls.push(['crop', rect]), (size = { width: rect.width, height: rect.height }), ctx),
          resize: (s: { width: number; height: number }) => (mockManip.calls.push(['resize', s]), (size = s), ctx),
          renderAsync: async () => ref(size.width, size.height),
        };
        return ctx;
      },
    },
  };
});

beforeEach(() => {
  mockPicker.result = { canceled: true, assets: null };
  mockManip.read = { width: 800, height: 600 };
  mockManip.saved = base64.encode(jpeg());
  mockManip.calls = [];
  mockManip.refs = [];
});

describe('pickRegisterIcon', () => {
  it('opens the system picker for one image, cut square, with no EXIF asked for', async () => {
    expect(await pickRegisterIcon()).toBeNull();
    expect(mockPicker.options).toEqual({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1, exif: false, base64: false });
    expect(mockManip.calls).toEqual([]);
  });

  it('reads the photo small, cuts the middle square, makes it 256 px and keeps it without its metadata', async () => {
    mockPicker.result = { canceled: false, assets: [{ uri: 'file:///picked.jpg', width: 3000, height: 2250 }] };
    const icon = await pickRegisterIcon();
    expect(icon).toBe(ICON);
    expect(String.fromCharCode(...base64.decode(icon!.slice(REGISTER_ICON_PREFIX.length)))).not.toMatch(/Exif|GPS/);
    expect(mockManip.calls).toEqual([
      ['manipulate', 'file:///picked.jpg', { maxWidth: 1024, maxHeight: 1024 }],
      ['manipulate', 'ref', undefined],
      ['crop', { originX: 100, originY: 0, width: 600, height: 600 }],
      ['resize', { width: 256, height: 256 }],
      ['save', { format: 'jpeg', compress: 0.82, base64: true }],
    ]);
    // Both pictures held by the native side are let go.
    expect(mockManip.refs.map((r) => r.release.mock.calls.length)).toEqual([1, 1]);
  });

  it('does not make a small photo larger', async () => {
    mockPicker.result = { canceled: false, assets: [{ uri: 'file:///small.jpg', width: 120, height: 100 }] };
    mockManip.read = { width: 120, height: 100 };
    await pickRegisterIcon();
    expect(mockManip.calls).toContainEqual(['resize', { width: 100, height: 100 }]);
  });

  it('says it failed when the result is not a JPEG, or the size cannot be told, and still lets go of the pictures', async () => {
    mockPicker.result = { canceled: false, assets: [{ uri: 'file:///odd.heic', width: 10, height: 10 }] };
    mockManip.saved = base64.encode(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]));
    expect(await pickRegisterIcon()).toBe('failed');
    expect(mockManip.refs.every((r) => r.release.mock.calls.length === 1)).toBe(true);
    mockManip.read = { width: 0, height: 0 };
    expect(await pickRegisterIcon()).toBe('failed');
  });
});

describe('registerIconState', () => {
  const driver = memoryDriver();
  beforeEach(() => {
    for (const k of ['registerIcon.v1.index', 'registerIcon.v1:aaaa', 'registerIcon.v1:bbbb']) driver.delete(k);
    provideRegisterIconStorage(() => driver);
  });
  afterAll(() => provideRegisterIconStorage(null));

  it('keeps an icon per register, and takes it away', () => {
    expect(registerIcon('aaaa')).toBeNull();
    setRegisterIcon('aaaa', ICON);
    expect(registerIcon('aaaa')).toBe(ICON);
    expect(driver.get('registerIcon.v1:aaaa')).toBe(ICON);
    setRegisterIcon('aaaa', null);
    expect(registerIcon('aaaa')).toBeNull();
    expect(driver.get('registerIcon.v1:aaaa')).toBeNull();
  });

  it('keeps nothing that is not an icon the app wrote, and shows nothing written outside it', () => {
    expect(() => setRegisterIcon('aaaa', 'https://example.com/a.jpg')).toThrow();
    expect(driver.get('registerIcon.v1:aaaa')).toBeNull();
    driver.set('registerIcon.v1:bbbb', REGISTER_ICON_PREFIX + base64.encode(jpeg()));
    provideRegisterIconStorage(() => driver);
    expect(registerIcon('bbbb')).toBeNull();
  });

  it('takes away the icons of registers no longer on the list', () => {
    setRegisterIcon('aaaa', ICON);
    setRegisterIcon('bbbb', ICON);
    keepRegisterIcons(['bbbb']);
    expect(registerIcon('aaaa')).toBeNull();
    expect(driver.get('registerIcon.v1:aaaa')).toBeNull();
    expect(registerIcon('bbbb')).toBe(ICON);
    expect(JSON.parse(driver.get('registerIcon.v1.index')!)).toEqual(['bbbb']);
  });

  it('on a phone with no room they go at a later look: the list is drawn all the same (audit A4-J221)', () => {
    setRegisterIcon('aaaa', ICON);
    const take = driver.delete;
    driver.delete = () => {
      throw new Error('Error code 13: database or disk is full');
    };
    expect(() => keepRegisterIcons([])).not.toThrow();
    driver.delete = take;
    expect(registerIcon('aaaa')).toBe(ICON);
    keepRegisterIcons([]);
    expect(registerIcon('aaaa')).toBeNull();
  });

  it('keeps nothing before the app hands over its storage', () => {
    provideRegisterIconStorage(null);
    setRegisterIcon('aaaa', ICON);
    expect(registerIcon('aaaa')).toBeNull();
  });
});
