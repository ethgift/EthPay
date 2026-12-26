import { memoryDriver } from '@/store/settings/drivers';

import { provideTokenSiteStorage, refreshTokenSite } from '../tokenSiteState';

// PEPE on Ethereum: a public token contract.
const PEPE = { id: 'ethereum:0x6982508145454ce325ddbe47a25d4ec3d2311933', symbol: 'PEPE', network: 'ethereum' as const, address: '0x6982508145454ce325ddbe47a25d4ec3d2311933' };
const DAY = 86_400_000;

/** An answer read piece by piece, as expo/fetch gives it. */
const answer = (status: number, body: string, over: { size?: number; redirected?: boolean } = {}) => {
  const pieces = [new TextEncoder().encode(body)];
  const read = jest.fn(async () => (pieces.length ? { done: false, value: pieces.shift() } : { done: true }));
  const headers = { get: (k: string) => (k.toLowerCase() === 'content-length' && over.size ? String(over.size) : null) };
  return { ok: status === 200, status, headers, redirected: !!over.redirected, text: async () => body, body: { getReader: () => ({ read, cancel: async () => {} }) }, read };
};
const fetchMock = jest.fn();
const driver = memoryDriver();
const kept = () => JSON.parse(driver.get(`tokenSite.v1:${PEPE.id}`) ?? 'null') as { site: string | null; at: number } | null;

beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  driver.delete(`tokenSite.v1:${PEPE.id}`);
  driver.delete('tokenSite.v1.index');
  provideTokenSiteStorage(() => driver);
});

describe('the site the public list gives for an added token', () => {
  it('is asked for once, without cookies, and kept', async () => {
    fetchMock.mockResolvedValue(answer(200, '{"status": "active", "website": "https://www.pepe.vip/"}'));
    await refreshTokenSite(PEPE, 1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('/blockchains/ethereum/assets/0x6982508145454Ce325dDbE47a25d4ec3d2311933/info.json');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'omit' });
    expect(kept()).toEqual({ site: 'https://www.pepe.vip', at: 1000 });
    await refreshTokenSite(PEPE, 1000 + 400 * DAY);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('remembers a token the list does not know, and asks again after a week', async () => {
    fetchMock.mockResolvedValue(answer(404, 'Not Found'));
    await refreshTokenSite(PEPE, 1000);
    expect(kept()).toEqual({ site: null, at: 1000 });
    await refreshTokenSite(PEPE, 1000 + 6 * DAY);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValue(answer(200, '{"status": "active", "website": "https://www.pepe.vip"}'));
    await refreshTokenSite(PEPE, 1000 + 8 * DAY);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(kept()?.site).toBe('https://www.pepe.vip');
  });

  it('keeps nothing from an answer that is no usable address, and never throws', async () => {
    fetchMock.mockResolvedValue(answer(200, '{"status": "active", "website": "http://pepe.example"}'));
    await refreshTokenSite(PEPE, 1000);
    expect(kept()).toEqual({ site: null, at: 1000 });
    driver.delete(`tokenSite.v1:${PEPE.id}`);
    provideTokenSiteStorage(() => driver);
    fetchMock.mockRejectedValue(new Error('offline'));
    await expect(refreshTokenSite(PEPE, 2000)).resolves.toBeUndefined();
    expect(kept()).toEqual({ site: null, at: 2000 });
  });

  it('is marked as asked before anything is fetched, so an answer that brings the app down is not asked for again (audit A4-I126)', async () => {
    let during: unknown;
    fetchMock.mockImplementation(async () => {
      during = kept();
      return answer(200, '{"status": "active", "website": "https://www.pepe.vip/"}');
    });
    await refreshTokenSite(PEPE, 1000);
    expect(during).toEqual({ site: null, at: 1000 });
    expect(kept()?.site).toBe('https://www.pepe.vip');
  });

  it('follows no redirect, and reads nothing past the limit (audit A4-I126)', async () => {
    const body = '{"status": "active", "website": "https://elsewhere.example"}';
    fetchMock.mockResolvedValue(answer(200, body, { redirected: true }));
    await refreshTokenSite(PEPE, 1000);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'error', headers: { 'Accept-Encoding': 'identity' } });
    expect(kept()?.site).toBeNull();
    const big = answer(200, body, { size: 30_000_000 });
    fetchMock.mockResolvedValue(big);
    await refreshTokenSite(PEPE, 1000 + 8 * DAY);
    expect(big.read).not.toHaveBeenCalled();
    expect(kept()?.site).toBeNull();
  });

  it('asks nothing for a listed currency, a currency without a contract, or a network that is not on the list', async () => {
    await refreshTokenSite({ id: 'ethereum:JPYC', symbol: 'JPYC', network: 'ethereum', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29' });
    await refreshTokenSite({ id: 'ethereum:ETH', symbol: 'ETH', network: 'ethereum', address: null });
    await refreshTokenSite({ ...PEPE, id: 'local:0x6982508145454ce325ddbe47a25d4ec3d2311933', network: 'local' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
