import { Platform } from 'react-native';

import { currentNetwork, NETWORKS, selectableNetworks } from '@/core/chain/networks';

import { devLoopback, isAndroidEmulator } from '../devLoopback';

/**
 * Audit L36: the 'local' chain (127.0.0.1:8545) and the stand-in AI (127.0.0.1:8098) live on the phone's own
 * loopback, which on a real phone any app can listen on. The chain is offered by itself only on an Android
 * emulator; elsewhere, and the stand-in everywhere, only by a switch that is off at every launch.
 */
const EMULATOR = { Fingerprint: 'google/sdk_gphone64_arm64/emu64a:14/UE1A.230829.019/10993364:userdebug/dev-keys', Model: 'sdk_gphone64_arm64', Brand: 'google', Manufacturer: 'Google' };
const PIXEL = { Fingerprint: 'google/panther/panther:14/UQ1A.240205.002/11224170:user/release-keys', Model: 'Pixel 7', Brand: 'google', Manufacturer: 'Google' };

afterEach(() => {
  jest.restoreAllMocks();
  devLoopback.reset();
});

describe('telling an Android emulator', () => {
  it('knows the emulator images and no phone', () => {
    expect(isAndroidEmulator('android', EMULATOR)).toBe(true);
    expect(isAndroidEmulator('android', { Fingerprint: 'generic/sdk_phone_x86/generic_x86:9/PSR1.180720.075/5124027:userdebug/test-keys', Model: 'Android SDK built for x86', Brand: 'generic' })).toBe(true);
    expect(isAndroidEmulator('android', { Fingerprint: 'google/sdk_gphone_x86_64/generic_x86_64:11/RSR1.201013.001/6903271:userdebug/dev-keys', Model: 'sdk_gphone_x86_64' })).toBe(true);
    expect(isAndroidEmulator('android', { Manufacturer: 'Genymotion', Model: 'Pixel 3' })).toBe(true);
    expect(isAndroidEmulator('android', PIXEL)).toBe(false);
    expect(isAndroidEmulator('android', { Fingerprint: 'samsung/dm3qxxx/dm3q:14/UP1A.231005.007/S918BXXU3BWK5:user/release-keys', Model: 'SM-S918B', Brand: 'samsung', Manufacturer: 'samsung' })).toBe(false);
    expect(isAndroidEmulator('android', {})).toBe(false);
    // The iOS Simulator cannot be told from a phone without a native module: it takes the switch.
    expect(isAndroidEmulator('ios', EMULATOR)).toBe(false);
  });
});

describe("the 'local' chain", () => {
  it('on a phone: not offered and not used until switched on, and off again at the next launch', () => {
    expect(devLoopback.chainAllowed()).toBe(false);
    expect(selectableNetworks(true).map((n) => n.id)).not.toContain('local');
    // A wallet left on it by an earlier build is on Ethereum.
    expect(currentNetwork('local')).toBe(NETWORKS.ethereum);
    devLoopback.set('chain', true);
    expect(selectableNetworks(true).map((n) => n.id)).toContain('local');
    expect(currentNetwork('local')).toBe(NETWORKS.local);
    // Nothing of the switch is kept: a fresh start of the module (a new launch) has it off.
    jest.isolateModules(() => {
      const fresh = jest.requireActual<typeof import('../devLoopback')>('../devLoopback');
      expect(fresh.devLoopback.chainAllowed()).toBe(false);
      expect(fresh.devLoopback.stub()).toBe(false);
    });
  });

  it('on an Android emulator: offered without a switch', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.spyOn(Platform, 'constants', 'get').mockReturnValue(EMULATOR as unknown as typeof Platform.constants);
    devLoopback.reset();
    expect(devLoopback.onEmulator()).toBe(true);
    expect(selectableNetworks(true).map((n) => n.id)).toContain('local');
    expect(currentNetwork('local')).toBe(NETWORKS.local);
  });

  it('on an Android phone: needs the switch', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.spyOn(Platform, 'constants', 'get').mockReturnValue(PIXEL as unknown as typeof Platform.constants);
    devLoopback.reset();
    expect(devLoopback.onEmulator()).toBe(false);
    expect(currentNetwork('local')).toBe(NETWORKS.ethereum);
  });

  it('never in a release build', () => {
    expect(selectableNetworks(false).map((n) => n.id)).not.toContain('local');
  });
});

describe('the stand-in AI', () => {
  it('is off at every launch, also when an earlier build saved it as on', () => {
    expect(devLoopback.stub()).toBe(false);
    devLoopback.set('stub', true);
    expect(devLoopback.stub()).toBe(true);
    // An old saved setting has no say.
    const { getAiStore } = jest.requireActual<typeof import('../aiState')>('../aiState');
    expect('devStub' in getAiStore().get()).toBe(false);
  });
});
