import { CameraView, useCameraPermissions } from 'expo-camera';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useMotion } from '@/components/motion/useMotion';
import { Button, Icon } from '@/components/ui';
import { t } from '@/i18n';
import { space } from '@/theme';

const CYAN = '#5CF6FF';

type Props = {
  /** What to hold up to the camera, under the frame. */
  title: string;
  /** Why the last code was not taken. */
  message?: string | null;
  /**
   * Every QR code the camera sees, as its text. The camera reports a code
   * again and again while it is in view: the owner decides when it has
   * what it wants.
   */
  onRead: (text: string) => void;
  onClose: () => void;
  /** The way in without the camera, e.g. a button that pastes. */
  footer?: ReactNode;
};

/**
 * 7-3 QRの読み取り: the camera filling the screen, with a frame to hold the
 * code in, a light for dark places, and the button that asks for the
 * camera when it has not been allowed yet. What a code means is up to the
 * screen that shows this.
 */
export function QrScanner({ title, message, onRead, onClose, footer }: Props) {
  const insets = useSafeAreaInsets();
  const { reduced } = useMotion();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const line = useSharedValue(0);

  useEffect(() => {
    if (!reduced) line.set(withRepeat(withTiming(1, { duration: 1200 }), -1, true));
  }, [line, reduced]);
  const lineStyle = useAnimatedStyle(() => ({ transform: [{ translateY: (line.value - 0.5) * 160 }] }));

  return (
    <View style={styles.root}>
      {/* Always a dark screen, whatever the app's theme. */}
      <StatusBar style="light" />
      {permission?.granted ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => onRead(data)}
        />
      ) : null}
      <View style={[styles.content, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 28 }]}>
        <View style={styles.top}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('閉じる')} onPress={onClose} style={styles.round}>
            <Icon name="close" color="#FFFFFF" />
          </Pressable>
          {permission?.granted ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={torch ? t('ライトを消す') : t('ライトをつける')}
              aria-checked={torch}
              onPress={() => setTorch((x) => !x)}
              style={[styles.round, torch && { backgroundColor: 'rgba(92,246,255,0.35)' }]}
            >
              <Icon name="sun" color="#FFFFFF" />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.middle}>
          {permission && !permission.granted ? (
            <View style={{ alignItems: 'center', gap: 18 }}>
              <Text style={styles.title}>{t('カメラを使います')}</Text>
              <Button label={t('カメラを許可する')} onPress={() => void requestPermission()} />
            </View>
          ) : (
            <>
              <View role="img" aria-label={t('QRコードを合わせる枠')} style={styles.frame}>
                <View style={[styles.corner, styles.tl]} />
                <View style={[styles.corner, styles.tr]} />
                <View style={[styles.corner, styles.bl]} />
                <View style={[styles.corner, styles.br]} />
                <Animated.View style={[styles.line, lineStyle]} />
              </View>
              <Text style={styles.title}>{title}</Text>
            </>
          )}
          {message ? (
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {message}
            </Text>
          ) : null}
        </View>

        {footer}
      </View>
    </View>
  );
}

const C = 6;
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#02050C' },
  content: { flex: 1, paddingHorizontal: space.screen },
  top: { flexDirection: 'row', justifyContent: 'space-between' },
  round: { width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 36 },
  frame: { width: 264, height: 264, alignItems: 'center', justifyContent: 'center' },
  corner: { position: 'absolute', width: 56, height: 56, borderColor: CYAN },
  tl: { left: 0, top: 0, borderTopWidth: C, borderLeftWidth: C, borderTopLeftRadius: 24 },
  tr: { right: 0, top: 0, borderTopWidth: C, borderRightWidth: C, borderTopRightRadius: 24 },
  bl: { left: 0, bottom: 0, borderBottomWidth: C, borderLeftWidth: C, borderBottomLeftRadius: 24 },
  br: { right: 0, bottom: 0, borderBottomWidth: C, borderRightWidth: C, borderBottomRightRadius: 24 },
  line: { position: 'absolute', left: 20, right: 20, height: 3, borderRadius: 2, backgroundColor: CYAN, boxShadow: `0 0 18px ${CYAN}` },
  title: { color: '#F3F7FF', fontSize: 22, fontWeight: '800', textAlign: 'center' },
  error: { color: '#FF8073', fontSize: 17, fontWeight: '800', textAlign: 'center' },
});
