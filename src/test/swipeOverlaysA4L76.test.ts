/**
 * Audit A4-L76: 「お店に支払う」 (the shop pays the fee) and the register's coupon had no guard against other apps'
 * windows drawn over them (audit L34), left out while they were in development builds only. Every screen and sheet with
 * the swipe that confirms asks for it, so that the next one is not forgotten.
 */
const { readdirSync, readFileSync } = jest.requireActual('fs') as {
  readdirSync(path: string, options: { recursive: true; encoding: 'utf8' }): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
};

const withSwipe = readdirSync('src', { recursive: true, encoding: 'utf8' })
  // Not the tests, nor the gallery of components (development builds, confirms nothing).
  .filter((f) => f.endsWith('.tsx') && !/(^|\/)(__tests__|__poc__|test)\//.test(f) && !/\.test\.tsx$/.test(f) && f !== 'components/dev/MotionGallery.tsx')
  .map((f) => ({ f, text: readFileSync(`src/${f}`, 'utf8') }))
  .filter(({ text }) => text.includes('<SwipeToConfirm'));

it('finds the screens with the swipe', () => {
  expect(withSwipe.map((x) => x.f)).toEqual(expect.arrayContaining(['app/send/confirm.tsx', 'app/sponsored-pay.tsx', 'app/register/pay.tsx', 'components/browser/RequestSheet.tsx']));
});

it.each(withSwipe.map((x) => [x.f, x.text] as const))('%s keeps other apps’ windows off', (_, text) => {
  expect(text).toMatch(/\buseProtectedSurface\('(confirm|request)'/);
});

it('the amount, the shop and the coupon ask floating windows to keep clear (D142)', () => {
  const inside = (file: string, id: string) => {
    const text = readFileSync(file, 'utf8');
    const from = text.indexOf(`<KeepClear testID="${id}"`);
    expect(from).toBeGreaterThan(0);
    return text.slice(from, text.indexOf('</KeepClear>', from));
  };
  expect(inside('src/app/sponsored-pay.tsx', 'amount-clear')).toContain('<Amount text={amountText}');
  const shop = inside('src/app/sponsored-pay.tsx', 'shop-clear');
  expect(shop).toContain('{order.name}');
  expect(shop).toContain('midAddress(order.shop)');
  const coupon = inside('src/app/register/pay.tsx', 'coupon-clear');
  expect(coupon).toContain('formatAmount(coupon.amount');
  expect(coupon).toContain('送り先：{address}');
  expect(coupon).toContain('<SwipeToConfirm');
});
