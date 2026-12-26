import type { ComponentClass } from 'react';

/**
 * React Native's own double of a window (its jest preset), and one thing more: it says when it is shown (onShow), as the
 * phone does. On an iPhone BottomSheet waits for that word, and draws a sheet that was not shown anew (audit A4-J41).
 */
type Shown = { visible?: boolean; onShow?: () => void };
const Double = jest.requireActual<{ default: ComponentClass<Shown> }>('../../node_modules/@react-native/jest-preset/jest/mocks/Modal').default;

export default class ShownModal extends Double {
  componentDidMount() {
    if (this.props.visible !== false) this.props.onShow?.();
  }

  componentDidUpdate(was: Shown) {
    if (was.visible === false && this.props.visible !== false) this.props.onShow?.();
  }
}
