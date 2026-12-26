import { fireEvent, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { AddressSheet } from '@/components/browser/AddressSheet';
import { renderWithTheme } from '@/test/render';
import { gemFlow } from '@/theme';

import { BottomSheet } from '../BottomSheet';
import { ToastProvider, useToast } from '../Toast';

// For the browser's sheet, which reaches these through the parts it is made of.
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }), router: { back: jest.fn(), push: jest.fn() } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));

// SwipeToConfirm: see SwipeToConfirm.a11y.test.tsx.

describe('Toast', () => {
  function Trigger() {
    const toast = useToast();
    return (
      <Text accessibilityRole="button" onPress={() => toast.show('コピーしました')}>
        copy
      </Text>
    );
  }

  it('shows the message', async () => {
    await renderWithTheme(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    await fireEvent.press(screen.getByText('copy'));
    expect(screen.getByText('コピーしました')).toBeTruthy();
  });
});

describe('BottomSheet', () => {
  it('has no line round it unless asked for one', async () => {
    await renderWithTheme(
      <BottomSheet visible onClose={() => {}}>
        <Text>なかみ</Text>
      </BottomSheet>,
    );
    expect(screen.getByText('なかみ')).toBeTruthy();
    expect(screen.queryByTestId('sheet-outline')).toBeNull();
  });

  it('draws a flowing line round it when given its colours, and still shows what is inside', async () => {
    await renderWithTheme(
      <BottomSheet visible onClose={() => {}} outline={gemFlow}>
        <Text>なかみ</Text>
      </BottomSheet>,
    );
    expect(screen.getByText('なかみ')).toBeTruthy();
    expect(screen.getByTestId('sheet-outline')).toBeTruthy();
  });

  it("the browser's sheets have the line: they are the wallet's, not the page's", async () => {
    await renderWithTheme(
      <ToastProvider>
        <AddressSheet visible onClose={() => {}} url="https://example.org/" warnings={[]} onGo={() => {}} connected />
      </ToastProvider>,
    );
    expect(screen.getByTestId('sheet-outline')).toBeTruthy();
  });
});
