/** BottomSheet's `onClosed`: once, after the sheet has gone from the screen; not for one that never came up. */
import { screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { renderWithTheme } from '@/test/render';
import { ThemeProvider } from '@/theme';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));

it('is told once the sheet has gone', async () => {
  const onClosed = jest.fn(() => expect(screen.queryByText('中身')).toBeNull());
  const sheet = (visible: boolean) => (
    <ThemeProvider>
      <BottomSheet visible={visible} onClose={() => {}} onClosed={onClosed}>
        <Text>中身</Text>
      </BottomSheet>
    </ThemeProvider>
  );
  const view = await renderWithTheme(sheet(false));
  expect(onClosed).not.toHaveBeenCalled();
  await view.rerender(sheet(true));
  expect(screen.getByText('中身')).toBeTruthy();
  expect(onClosed).not.toHaveBeenCalled();
  await view.rerender(sheet(false));
  await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
});
