/** The question after the swipe says what its sheet says, at contracts that the wallet does not know too: src/test/requestTable.tsx (D8 of 2026-12-24). */
import { questionElsewhere } from '@/test/requestTable';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));
const mockAsked = { last: '' };
jest.mock('@/wallet/requestFlow', () => {
  const real = jest.requireActual<typeof import('@/wallet/requestFlow')>('@/wallet/requestFlow');
  return { ...real, confirmQuestion: (p: Parameters<typeof real.confirmQuestion>[0]) => (mockAsked.last = real.confirmQuestion(p)) };
});

questionElsewhere(() => mockAsked.last);
