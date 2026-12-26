/** A screen brings one of its parts into sight (`show`), as the import screen does with EthPay's own keys (D9, audit A4-L35). */
import { screen } from '@testing-library/react-native';
import { createRef, type ComponentRef } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { clearLayout, layOut } from '@/test/layout';
import { renderWithTheme } from '@/test/render';

import { Screen, type ScreenHandle } from '../Screen';

jest.mock('expo-router', () => ({ useRouter: () => ({ canGoBack: () => true, back: jest.fn() }) }));

const scrollTo = (ScrollView as unknown as { prototype: { scrollTo: jest.Mock } }).prototype.scrollTo;

/** The scrolling part fills the phone's screen from the top down to the footer, 600 high; it was scrolled by 200. */
const ROOM = 600;
const SCROLLED = 200;
const handle = createRef<ScreenHandle>();
const part = createRef<ComponentRef<typeof View>>();

async function drawn(y: number, h: number) {
  layOut((p) => (p.scrollTo ? { y: 0, h: ROOM } : p.props.testID === 'part' ? { y, h } : { y: -SCROLLED, h: 0 }));
  await renderWithTheme(
    <Screen scroll handle={handle}>
      <View ref={part} testID="part">
        <Text>中身</Text>
      </View>
    </Screen>,
  );
  handle.current!.show(part.current);
}

beforeEach(() => scrollTo.mockClear());
afterEach(clearLayout);

it('all of it in sight: the screen stays where it is', async () => {
  await drawn(100, 300);
  expect(scrollTo).not.toHaveBeenCalled();
});

it('its end is under the footer: up by as much as is hidden, no more', async () => {
  await drawn(450, 200);
  expect(scrollTo.mock.calls).toEqual([[{ y: SCROLLED + 50, animated: true }]]);
});

it('its top is under the bar: down until it is just below it', async () => {
  await drawn(-120, 200);
  const [[{ y }]] = scrollTo.mock.calls;
  // From where the bar ends (6 with no title and no cutout), the 120 above the edge and those 6 are missing.
  expect(y).toBe(SCROLLED - 120 - 6);
});

it('higher than the room there is: its top is what is shown', async () => {
  await drawn(450, 900);
  const [[{ y }]] = scrollTo.mock.calls;
  expect(y).toBe(SCROLLED + 450 - 6);
});

it('a part that is not there: nothing happens', async () => {
  await drawn(450, 200);
  scrollTo.mockClear();
  handle.current!.show(null);
  await screen.unmount();
  expect(scrollTo).not.toHaveBeenCalled();
  expect(handle.current).toBeNull();
});
