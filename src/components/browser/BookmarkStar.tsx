import type { StyleProp, ViewStyle } from 'react-native';

import { PressableScale } from '@/components/motion/PressableScale';
import { Icon } from '@/components/ui';
import { FlowStar } from '@/components/ui/FlowGem';
import { t as tl } from '@/i18n';

type Props = {
  /** The page is kept as a bookmark. */
  marked: boolean;
  /** The page's name, for a screen reader. */
  name: string;
  /** The colour of the star's line while the page is not kept. */
  color: string;
  /** A kept page's star lets its colours flow; left out, they stand still (many stars at once cost nothing). */
  flowing?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
};

/** The star's size, as an Icon's. */
const SIZE = 21;

/**
 * The star of a page: kept from it as a bookmark (「Webアプリ」 on screen), or changed or taken out
 * again; it opens the bookmark's sheet (BookmarkSheet). A page not kept has the star's line only; a
 * kept one has it filled with the gem's colours (the owner, 2026-12-17: a white star did not stand
 * out). In a row of the tab tree and in the address sheet.
 */
export function BookmarkStar({ marked, name, color, flowing, onPress, style }: Props) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={marked ? tl('{name}はWebアプリに入っています', { name }) : tl('{name}をWebアプリに入れる', { name })}
      onPress={onPress}
      kind="tile"
      style={style}
    >
      {marked ? <FlowStar testID="star-kept" size={SIZE} still={!flowing} /> : <Icon name="starLine" size={SIZE} color={color} strokeWidth={2.2} />}
    </PressableScale>
  );
}
