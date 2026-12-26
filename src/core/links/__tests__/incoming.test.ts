/**
 * L28 (docs/security/AUDIT_2026-12-09.md): any app, or a QR read by the phone's camera, could open
 * ethpay://web?url=<attack page> in the wallet's browser, or any screen of the wallet. Now an outside link opens
 * the app and nothing else, except (dev builds only, D62) a web page through the check screen.
 */
import { redirectSystemPath } from '@/app/+native-intent';

import * as incoming from '../incoming';
import { incomingRoute } from '../incoming';

const release = (p: string) => incomingRoute(p, { dev: false });
const dev = (p: string) => incomingRoute(p, { dev: true });

describe('incomingRoute (L28)', () => {
  it('just opens the app', () => {
    for (const p of ['', '/', 'ethpay://', 'ethpay:///', 'ethpay://?x=1', 'exp+ethpay:///']) expect(release(p)).toBe('/');
  });

  it('opens no screen of the wallet from outside, in any form', () => {
    for (const p of [
      'ethpay://send/confirm',
      'ethpay:///send/confirm',
      '/send/confirm',
      'ethpay://manage/limits',
      'ethpay://register/pay?id=1&amount=1',
      'ethpay://scan?want=key',
      'ethpay://settings/backup',
      'ethpay://dev',
      'ethpay://link-check?url=https%3A%2F%2Fevil.example%2F',
      'ethpay://web/x?url=https%3A%2F%2Fevil.example%2F',
      'exp+ethpay://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8097',
    ])
      for (const f of [release, dev]) expect(f(p)).toBeNull();
  });

  it('no link from outside lands on a run of an extension, or on the AI screens at all (R2-L13)', () => {
    for (const p of [
      'ethpay://extension/confirm?id=0011223344556677',
      'ethpay:///extension/confirm?id=anything',
      'ethpay://extension/run?id=0011223344556677&step=1',
      'ethpay://extension/chat',
      'ethpay://extension/review',
      'ethpay://extensions',
      '/extension/confirm?id=x',
    ]) {
      for (const f of [release, dev]) expect(f(p)).toBeNull();
      // At launch the start screen opens instead; while open, nothing changes.
      expect(redirectSystemPath({ path: p, initial: true })).toBe('/');
      expect(redirectSystemPath({ path: p, initial: false })).toBeNull();
    }
  });

  it('a release build takes no web link (D62)', () => {
    expect(release('ethpay://web?url=https%3A%2F%2Fevil.example%2F')).toBeNull();
    expect(release('ethpay:///web?url=https%3A%2F%2Fexample.com%2F')).toBeNull();
    expect(release('ethpay://web?url=http%3A%2F%2Flocalhost%3A8090%2F')).toBeNull();
  });

  it('a dev build sends a web link to the check screen, never straight to /web', () => {
    expect(dev('ethpay://web?url=http%3A%2F%2Flocalhost%3A8090%2F%3Fv%3D1')).toBe('/link-check?url=http%3A%2F%2Flocalhost%3A8090%2F%3Fv%3D1');
    expect(dev('ethpay:///web?url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1')).toBe('/link-check?url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1');
    expect(dev('/web?url=https%3A%2F%2Fexample.com%2F')).toBe('/link-check?url=https%3A%2F%2Fexample.com%2F');
  });

  it('even in a dev build: no http page but this machine, no user name, one url only, well encoded', () => {
    for (const p of [
      'ethpay://web?url=http%3A%2F%2Fevil.example%2F',
      'ethpay://web?url=https%3A%2F%2Fapp.uniswap.org%3A443%40evil.example%2F',
      'ethpay://web?url=https%3A%2F%2Fevil.example%5C%40jpyc.co.jp%2F',
      'ethpay://web?url=javascript%3Aalert(1)',
      'ethpay://web?url=ethpay%3A%2F%2Fsend%2Fconfirm',
      'ethpay://web',
      'ethpay://web?url=',
      'ethpay://web?url=https%3A%2F%2Fa.example%2F&url=https%3A%2F%2Fb.example%2F',
      'ethpay://WEB?url=https%3A%2F%2Fexample.com%2F',
      'ethpay://web?url=%E0%A4%A',
      'ethpay://web#url=https%3A%2F%2Fexample.com%2F',
    ])
      expect(dev(p)).toBeNull();
  });
});

describe('redirectSystemPath', () => {
  it('a refused link goes nowhere, or to the start screen at launch', () => {
    expect(redirectSystemPath({ path: 'ethpay://send/confirm', initial: false })).toBeNull();
    expect(redirectSystemPath({ path: 'ethpay://send/confirm', initial: true })).toBe('/');
    expect(redirectSystemPath({ path: 'ethpay:///', initial: true })).toBe('/');
  });

  it('a link that only opens the app leaves the screen of an open app alone (audit A4-L67)', () => {
    for (const path of ['', '/', 'ethpay:', 'ethpay://', 'ethpay:///', 'ethpay://?x=1', 'ETHPAY://', 'ethpay://#a']) {
      expect(redirectSystemPath({ path, initial: false })).toBeNull();
      expect(redirectSystemPath({ path, initial: true })).toBe('/');
    }
  });

  it('never throws', () => {
    const spy = jest.spyOn(incoming, 'incomingRoute').mockImplementation(() => {
      throw new Error('boom');
    });
    expect(redirectSystemPath({ path: 'ethpay://web?url=x', initial: false })).toBeNull();
    expect(redirectSystemPath({ path: 'ethpay://web?url=x', initial: true })).toBe('/');
    spy.mockRestore();
  });
});
