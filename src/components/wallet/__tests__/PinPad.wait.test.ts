import { waitText } from '../PinPad';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn() }) }));

describe('the wait the PIN pad shows (D53: up to a day)', () => {
  it('in seconds up to a minute, then minutes, then hours, rounded up', () => {
    expect(waitText(1)).toBe('あと 1 秒');
    expect(waitText(60)).toBe('あと 60 秒');
    expect(waitText(61)).toBe('あと 2 分');
    expect(waitText(240)).toBe('あと 4 分');
    expect(waitText(960)).toBe('あと 16 分');
    expect(waitText(3600)).toBe('あと 60 分');
    expect(waitText(3601)).toBe('あと 2 時間');
    expect(waitText(86_400)).toBe('あと 24 時間');
  });
});
