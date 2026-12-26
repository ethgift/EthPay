import { base64 } from '@scure/base';

import { ICON, jpeg } from '@/test/jpeg';

import { pickRegisterIcon } from '../pickRegisterIcon';
import { deletePictureCopies } from '../pictureCopies';

const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
const { dirname, join } = jest.requireActual('path') as { dirname(p: string): string; join(...p: string[]): string };
/** React Native's types leave out what Jest's `require` has. */
const { resolve } = require as unknown as { resolve(name: string, options?: { paths: string[] }): string };

/**
 * A4-I42: choosing a photo for a register's icon left copies of it in the app's cache folder: what the system's editor
 * cut (and on Android a second copy of that, both with the day it was taken and the phone's name) and the small
 * picture. The picker and the manipulator are stand-ins that write where the real ones do.
 */
const CACHE = 'file:///data/user/0/app/cache/';
const mockDisk = { files: new Set<string>(), cache: 'file:///data/user/0/app/cache/' as string | null, here: true, refuses: false };
jest.mock('expo', () => ({
  requireOptionalNativeModule: (name: string) =>
    name === 'ExponentFileSystem' && mockDisk.here
      ? {
          cacheDirectory: mockDisk.cache,
          // As the native one does: a folder goes with what is in it, and one that is not there is no error when idempotent.
          deleteAsync: async (uri: string, options: { idempotent: boolean }) => {
            if (mockDisk.refuses) throw new Error('not deletable');
            const inside = [...mockDisk.files].filter((f) => f === uri || f.startsWith(`${uri}/`));
            if (!inside.length && !options.idempotent) throw new Error('no such file');
            inside.forEach((f) => mockDisk.files.delete(f));
          },
        }
      : null,
}));
const mockPick = { how: 'chosen' as 'chosen' | 'given up' | 'breaks' };
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: async () => {
    mockDisk.files.add('file:///data/user/0/app/cache/ImagePicker/cut.jpeg');
    if (mockPick.how === 'breaks') throw new Error('no memory');
    if (mockPick.how === 'given up') return { canceled: true, assets: null };
    mockDisk.files.add('file:///data/user/0/app/cache/ImagePicker/copy.jpeg');
    return { canceled: false, assets: [{ uri: 'file:///data/user/0/app/cache/ImagePicker/copy.jpeg', width: 800, height: 600 }] };
  },
}));
const mockManip = { saved: '', fails: false, read: [] as boolean[] };
jest.mock('expo-image-manipulator', () => {
  const ref = (width: number, height: number) => ({
    width,
    height,
    release: () => {},
    saveAsync: async () => {
      mockDisk.files.add('file:///data/user/0/app/cache/ImageManipulator/small.jpg');
      return { uri: 'file:///data/user/0/app/cache/ImageManipulator/small.jpg', width, height, base64: mockManip.saved };
    },
  });
  return {
    SaveFormat: { JPEG: 'jpeg' },
    ImageManipulator: {
      manipulate: (source: unknown) => {
        // The photo is read while it is still there.
        if (typeof source === 'string') mockManip.read.push(mockDisk.files.has(source));
        const ctx = {
          crop: () => ctx,
          resize: () => ctx,
          renderAsync: async () => {
            if (mockManip.fails) throw new Error('cannot be read');
            return ref(800, 600);
          },
        };
        return ctx;
      },
    },
  };
});

const OTHER = `${CACHE}http/kept`;
beforeEach(() => {
  mockDisk.files = new Set([OTHER, `${CACHE}ImagePickerNotes/kept`]);
  mockDisk.cache = CACHE;
  mockDisk.here = true;
  mockDisk.refuses = false;
  mockPick.how = 'chosen';
  mockManip.saved = base64.encode(jpeg());
  mockManip.fails = false;
  mockManip.read = [];
});
/** What is in the cache folder besides what was there before, and is none of the photo's. */
const left = () => [...mockDisk.files].filter((f) => !f.endsWith('/kept'));

describe('A4-I42: the copies of the photo chosen for an icon', () => {
  it('are gone once the icon is made; the photo was read before', async () => {
    expect(await pickRegisterIcon()).toBe(ICON);
    expect(mockManip.read).toEqual([true]);
    expect(left()).toEqual([]);
    // Nothing else of the cache is touched, not even a folder of nearly the same name.
    expect([...mockDisk.files]).toEqual([OTHER, `${CACHE}ImagePickerNotes/kept`]);
  });

  it('are gone when the photo could not be used, when the owner gave up at the cutting, and when the picker broke', async () => {
    mockManip.fails = true;
    expect(await pickRegisterIcon()).toBe('failed');
    expect(left()).toEqual([]);
    mockPick.how = 'given up';
    expect(await pickRegisterIcon()).toBeNull();
    expect(left()).toEqual([]);
    mockPick.how = 'breaks';
    await expect(pickRegisterIcon()).rejects.toThrow('no memory');
    expect(left()).toEqual([]);
  });

  it('do not keep the icon from being made when they cannot be deleted, or in a build that cannot delete', async () => {
    mockDisk.refuses = true;
    expect(await pickRegisterIcon()).toBe(ICON);
    mockDisk.refuses = false;
    mockDisk.here = false;
    expect(await pickRegisterIcon()).toBe(ICON);
    mockDisk.here = true;
    mockDisk.cache = null;
    expect(await pickRegisterIcon()).toBe(ICON);
  });

  it('left by an earlier build are deleted as the app starts, once', async () => {
    mockDisk.files.add(`${CACHE}ImagePicker/old.jpeg`);
    mockDisk.files.add(`${CACHE}ImageManipulator/old.jpg`);
    // The iPhone gives the folder's address with or without the last stroke.
    mockDisk.cache = CACHE.slice(0, -1);
    await deletePictureCopies();
    expect(left()).toEqual([]);
    expect([...mockDisk.files]).toHaveLength(2);
    // Outside every component: not again when a screen is drawn anew while a photo is being chosen.
    expect(readFileSync('src/app/_layout.tsx', 'utf8').match(/^void deletePictureCopies\(\);$/gm)).toHaveLength(1);
  });
});

it('expo still brings the module that deletes, and the two parts still write in those folders (looked at anew with each SDK)', () => {
  const at = (name: string, from?: string) => dirname(resolve(`${name}/package.json`, from ? { paths: [from] } : undefined));
  const files = at('expo-file-system', at('expo'));
  expect(JSON.parse(readFileSync(join(at('expo'), 'package.json'), 'utf8')).dependencies).toHaveProperty('expo-file-system');
  const config = JSON.parse(readFileSync(join(files, 'expo-module.config.json'), 'utf8'));
  expect(config.apple.modules).toContain('FileSystemLegacyModule');
  expect(config.android.modules).toContain('expo.modules.filesystem.legacy.FileSystemLegacyModule');
  const sources = [readFileSync(join(files, 'ios/Legacy/FileSystemLegacyModule.swift'), 'utf8'), readFileSync(join(files, 'android/src/main/java/expo/modules/filesystem/legacy/FileSystemLegacyModule.kt'), 'utf8')];
  for (const s of sources) {
    expect(s).toContain('Name("ExponentFileSystem")');
    expect(s).toContain('Constant("cacheDirectory")');
    expect(s).toContain('AsyncFunction("deleteAsync")');
  }
  const picker = at('expo-image-picker');
  const manipulator = at('expo-image-manipulator');
  expect(readFileSync(join(picker, 'ios/MediaHandler.swift'), 'utf8')).toContain('"ImagePicker"');
  expect(readFileSync(join(picker, 'android/src/main/java/expo/modules/imagepicker/ImagePickerConstants.kt'), 'utf8')).toContain('CACHE_DIR_NAME = "ImagePicker"');
  expect(readFileSync(join(manipulator, 'ios/ImageManipulatorUtils.swift'), 'utf8')).toContain('appendingPathComponent("ImageManipulator")');
  expect(readFileSync(join(manipulator, 'android/src/main/java/expo/modules/imagemanipulator/FileUtils.kt'), 'utf8')).toContain('File(cacheDirectory, "ImageManipulator")');
});
