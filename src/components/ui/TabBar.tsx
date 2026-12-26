import type { BottomTabBarProps } from 'expo-router/tabs';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { haptic } from '@/components/motion/haptics';
import { useMotion } from '@/components/motion/useMotion';
import { usePress } from '@/components/motion/usePress';
import { space, spring, useTheme } from '@/theme';

import { Icon, type IconName } from './Icon';

const tabIcons: Record<string, IconName> = {
  index: 'wallet',
  browser: 'globe',
  shop: 'shop',
  extensions: 'spark',
  settings: 'gear',
};

const PAD = 6;

type ItemProps = { label: string; icon: IconName; focused: boolean; onPress: () => void; onLongPress: () => void };

function TabItem({ label, icon, focused, onPress, onLongPress }: ItemProps) {
  const t = useTheme();
  const press = usePress('scale');
  const color = focused ? t.colors.navOnInk : t.colors.navInk;
  return (
    <Animated.View style={[styles.item, press.animatedStyle]}>
      <Pressable
        accessibilityRole="tab"
        accessibilityLabel={label}
        aria-selected={focused}
        onPress={onPress}
        onLongPress={onLongPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={styles.press}
      >
        <Icon name={icon} size={24} color={color} strokeWidth={focused ? 2.6 : 2.2} />
        <Text style={[t.type.tab, { color }]}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
}

export type TabBarItem = { key: string; label: string; icon: IconName };

type ViewProps = {
  items: TabBarItem[];
  activeIndex: number;
  onSelect: (index: number) => void;
  onLongPress?: (index: number) => void;
  /** `floating` sits above the screen bottom; `inline` is for previews. */
  placement?: 'floating' | 'inline';
};

/**
 * Floating tab bar: Wallet, Browser and Settings, with お店 and AI拡張
 * between the last two once the owner has turned those options on. A solid ink pill; a white
 * capsule springs to the active tab.
 */
export function TabBarView({ items, activeIndex, onSelect, onLongPress, placement = 'floating' }: ViewProps) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { reduced } = useMotion();
  const [width, setWidth] = useState(0);
  const slot = width > 0 ? (width - PAD * 2) / items.length : 0;
  const x = useSharedValue(0);
  const placed = useRef(false);

  useEffect(() => {
    if (slot <= 0) return;
    const target = slot * activeIndex;
    if (!placed.current || reduced) {
      placed.current = true;
      x.set(target);
      return;
    }
    x.set(withSpring(target, spring.snap));
  }, [activeIndex, reduced, slot, x]);

  const capsule = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <View
      accessibilityRole="tablist"
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={[
        styles.bar,
        placement === 'floating' ? [styles.floating, { bottom: Math.max(insets.bottom, 24) }] : null,
        { height: t.size.tabBar, backgroundColor: t.colors.nav, boxShadow: t.shadows.float },
      ]}
    >
      {slot > 0 ? (
        <Animated.View
          style={[
            styles.capsule,
            { width: slot, backgroundColor: t.colors.navOn },
            // Sky to lavender, the two colours of the gem on the app icon.
            t.scheme === 'light' ? { backgroundImage: 'linear-gradient(120deg, #D8EEFF 0%, #E0E6FF 50%, #EADFFF 100%)' } : null,
            capsule,
          ]}
        />
      ) : null}
      {items.map((item, index) => (
        <TabItem
          key={item.key}
          label={item.label}
          icon={item.icon}
          focused={index === activeIndex}
          onPress={() => {
            if (index !== activeIndex) haptic.select();
            onSelect(index);
          }}
          onLongPress={() => onLongPress?.(index)}
        />
      ))}
    </View>
  );
}

/** Adapter for Expo Router's `<Tabs tabBar={...}>`. */
export function TabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const items = state.routes.map((route) => {
    const { options } = descriptors[route.key];
    return {
      key: route.key,
      label: typeof options.title === 'string' ? options.title : route.name,
      icon: tabIcons[route.name] ?? 'wallet',
    };
  });
  return (
    <TabBarView
      items={items}
      activeIndex={state.index}
      onSelect={(index) => {
        const route = state.routes[index];
        const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
        if (index !== state.index && !event.defaultPrevented) navigateToTab(route.key);
      }}
      onLongPress={(index) => emitter.emit({ type: 'tabLongPress', target: state.routes[index].key })}
    />
  );
}

const styles = StyleSheet.create({
  bar: { borderRadius: 34, flexDirection: 'row', padding: PAD },
  floating: { position: 'absolute', left: space.screen, right: space.screen },
  capsule: { position: 'absolute', left: PAD, top: PAD, bottom: PAD, borderRadius: 28 },
  item: { flex: 1 },
  press: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
});
