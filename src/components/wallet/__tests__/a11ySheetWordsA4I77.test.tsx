/** Audit A4-I77: under the strict guard the PIN is not taken for what matters (D94); the one-time sheet said it was. */
import { screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { renderWithTheme } from '@/test/render';
import { setA11yReader } from '@/wallet/a11yGuard';

import { A11ySheet } from '../A11yNotice';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

afterEach(() => {
  setA11yReader(null);
  jest.restoreAllMocks();
});

it('says that the PIN cannot be used, and what that means without a fingerprint or face', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(35);
  setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [{ system: false, installer: null, initiator: null, id: 'com.helper/.Svc', label: 'Helper', packageName: 'com.helper', declaresTool: false, certs: [] }] }));
  await renderWithTheme(<A11ySheet />);
  expect(screen.getByText(/^「?Helper」?は、EthPay の画面を読んだり、ボタンを押したりできます。この間、送金と署名のたびに確かめます。大事な確認は指紋か顔だけになり、パスコードは使えません。指紋や顔を使っていない時は、そのアプリを止めるまで、送金できないことがあります。$/)).toBeTruthy();
});
