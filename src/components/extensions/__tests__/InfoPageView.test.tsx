import { screen } from '@testing-library/react-native';

import { InfoPageView } from '@/components/extensions/InfoPageView';
import { pageFromDraft, withKeptImage } from '@/core/extensions/page';
import { renderWithTheme } from '@/test/render';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true }), useLocalSearchParams: () => ({}) }));

const imagePage = (size: { width: number; height: number }) => {
  const r = pageFromDraft(
    {
      template: 'image',
      title: 'お知らせ',
      summary: '画像のまとめ',
      image: { url: 'https://cdn.claim-drop.example/banner.png', page: 'https://ethereum.org/en/', alt: '告知の画像' },
      texts: [],
      sources: ['https://ethereum.org/en/'],
    },
    1,
  );
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return withKeptImage(r.page, { sha256: 'a'.repeat(64), ...size });
};

describe('a page picture as it is shown (review of 2026-12-16)', () => {
  it('names the host it came from, not only the page the AI named, and says it was not checked (A4-WD-12)', async () => {
    await renderWithTheme(<InfoPageView page={imagePage({ width: 720, height: 360 })} imageUri="data:image/jpeg;base64,AAAA" plate="#fff" />);
    expect(screen.getByText(/画像は cdn\.claim-drop\.example から/)).toBeTruthy();
    expect(screen.getByText(/ethereum\.org のページにあったもの/)).toBeTruthy();
    expect(screen.getByText(/画像の中身は、アプリでは確かめていません/)).toBeTruthy();
  });

  it('is never drawn as a hair or a ribbon, whatever size is stored (A4-WD-8)', async () => {
    await renderWithTheme(<InfoPageView page={imagePage({ width: 1, height: 720 })} imageUri="data:image/jpeg;base64,AAAA" plate="#fff" />);
    const style = [screen.getByLabelText('告知の画像').props.style].flat().reduce((a, b) => ({ ...a, ...b }), {});
    expect(style.aspectRatio).toBe(1 / 4);
  });
});
