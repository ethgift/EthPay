import { useState, type ReactNode } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import type { Network } from '@/core/chain/networks';
import type { GuideMark, GuidePicture, RpcGuideStep } from '@/core/guide/rpcGuides';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

/** The frames and numbers the app draws on a provider's picture: a colour none of their buttons has, light or dark. */
const MARK = '#D6006C';
/** Words on a picture beside what is not to be pressed: the grey of the page's own small print, on its dark ground. */
const ASIDE = '#A8A8A8';
const NUM = 26;
/** Under this width (px) a number on the frame's corner would hide what is framed (a box to tick): it stands before it. */
const SMALL = 60;
/** As wide as a phone's card: on a tablet a picture is not blown up. */
const WIDEST = 420;

const Num = ({ n }: { n: number }) => (
  <View style={styles.num}>
    <Text allowFontScaling={false} style={styles.numText}>
      {n}
    </Text>
  </View>
);

/** One place alone needs no number. */
const numbered = (p?: GuidePicture) => !!p && p.marks.length > 1;

/** The provider's page as it looks, with a frame on each place the words over it speak of. */
function StepPicture({ picture, network }: { picture: GuidePicture; network: Network }) {
  const t = useTheme();
  const [width, setWidth] = useState(0);
  const height = width * (picture.height / picture.width);
  const there = picture.byNetwork?.[network.id];
  const marks = there ? [there] : picture.marks;
  const at = ([x, y, w, h]: GuideMark) => ({ left: x * width, top: y * height, width: w * width, height: h * height });
  return (
    // The words say all of it: nothing is read aloud here.
    <View
      testID="guide-picture"
      aria-hidden
      importantForAccessibility="no-hide-descendants"
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={[styles.frame, { aspectRatio: picture.width / picture.height }]}
    >
      <Image source={picture.source} fadeDuration={0} resizeMode="cover" style={[styles.picture, { borderColor: t.colors.mute }]} />
      {width && picture.aside ? (
        <View testID="guide-aside" style={[styles.asideAt, at(picture.aside.at)]}>
          <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={styles.asideText}>
            {tl(picture.aside.text)}
          </Text>
        </View>
      ) : null}
      {marks.map((m, i) => {
        const box = at(m);
        return width ? (
          <View key={i} testID={`guide-mark-${i + 1}`} style={[styles.mark, box]}>
            {numbered(picture) ? (
              <View style={[styles.markNum, box.width < SMALL && { left: -NUM - 6, top: box.height / 2 - NUM / 2 - 3 }]}>
                <Num n={i + 1} />
              </View>
            ) : null}
          </View>
        ) : null;
      })}
    </View>
  );
}

/** A paragraph. A step it speaks of (②) has the colour of the steps' numbers, not of those on the pictures; it is read as a plain number. */
function Words({ text, aside }: { text: string; aside: boolean }) {
  const t = useTheme();
  return (
    <Text accessibilityLabel={text.includes('②') ? text.replace('②', '2') : undefined} style={[aside ? styles.aside : styles.text, { color: aside ? t.colors.sub : t.colors.ink }]}>
      {text.split(/(②)/).map((part, i) =>
        part === '②' ? (
          <Text key={i} style={[styles.stepNamed, { color: t.colors.accent }]}>
            {part}
          </Text>
        ) : (
          part
        ),
      )}
    </Text>
  );
}

/**
 * One step of a guide, read beside the provider's site in the phone's browser: what to do, and what it looks like.
 * `name` is the provider's; `button` the step's own.
 */
export function GuideStepCard({ step, n, name, network, button }: { step: RpcGuideStep; n: number; name: string; network: Network; button?: ReactNode }) {
  const t = useTheme();
  const title = tl(step.title, { name, network: network.name });
  return (
    <View testID={`guide-step-${n}`} style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
      <View accessible accessibilityRole="header" accessibilityLabel={`${n}. ${title}`} style={styles.head}>
        <View style={[styles.step, { backgroundColor: t.colors.accentSoft }]}>
          <Text allowFontScaling={false} style={[styles.stepText, { color: t.colors.accent }]}>
            {n}
          </Text>
        </View>
        <Text style={[styles.title, { color: t.colors.ink }]}>{title}</Text>
      </View>
      {step.otherNetwork && network.id !== 'ethereum' ? (
        <Text style={[styles.text, { color: t.colors.ink }]}>{tl(step.otherNetwork, { network: network.name })}</Text>
      ) : null}
      {step.points?.map((p, i) => (
        <View key={i} style={styles.point}>
          {numbered(step.picture) ? <Num n={i + 1} /> : null}
          <Text style={[styles.text, styles.pointText, { color: t.colors.ink }]}>{tl(p)}</Text>
        </View>
      ))}
      {step.picture ? <StepPicture picture={step.picture} network={network} /> : null}
      {step.text?.map((s) => (
        <Words key={s} text={tl(s)} aside={!!step.points} />
      ))}
      {button}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 26, padding: 18, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  step: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 18, lineHeight: 24, fontWeight: '800' },
  title: { flex: 1, fontSize: 19, lineHeight: 26, fontWeight: '800' },
  point: { flexDirection: 'row', gap: 10 },
  pointText: { flex: 1 },
  text: { fontSize: 16, lineHeight: 25, fontWeight: '700' },
  stepNamed: { fontSize: 19, fontWeight: '800' },
  aside: { fontSize: 14, lineHeight: 21, fontWeight: '700' },
  frame: { width: '100%', maxWidth: WIDEST, alignSelf: 'center' },
  picture: { width: '100%', height: '100%', borderRadius: 16, borderWidth: 1 },
  // White round the colour, so that it stands out from a dark page and a light one.
  mark: { position: 'absolute', borderWidth: 3, borderColor: MARK, borderRadius: 10, boxShadow: '0 0 0 2px rgba(255,255,255,0.92)' },
  asideAt: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  asideText: { color: ASIDE, fontSize: 14, lineHeight: 19, fontWeight: '700' },
  markNum: { position: 'absolute', left: -15, top: -15 },
  num: { width: NUM, height: NUM, borderRadius: NUM / 2, backgroundColor: MARK, borderWidth: 2, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  numText: { color: '#FFFFFF', fontSize: 14, lineHeight: 18, fontWeight: '800' },
});
