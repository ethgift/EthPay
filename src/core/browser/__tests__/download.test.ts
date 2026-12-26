import { DOWNLOAD_QUIET_MS, downloadToast, judgeDownload } from '../download';

const ctx: Parameters<typeof judgeDownload>[1] = { front: true, sheetOpen: false, lastAt: null, now: 1_000_000 };
const why = (d: Parameters<typeof judgeDownload>[0], c = ctx) => judgeDownload(d, c).why;

describe('a page asks to download (R2-L1, D59): never saved', () => {
  it('an app file is named as such, whatever its name, case or type says', () => {
    expect(why({ url: 'https://evil.example/EthPay-update.apk' })).toBe('apk');
    expect(why({ url: 'https://evil.example/x.APK?v=2' })).toBe('apk');
    expect(why({ url: 'https://evil.example/get', fileName: 'update.xapk' })).toBe('apk');
    expect(why({ url: 'https://evil.example/get', mimeType: 'application/vnd.android.package-archive' })).toBe('apk');
    // Even from a tab behind, or with a sheet up: the kind is decided first.
    expect(why({ url: 'https://evil.example/x.apk' }, { ...ctx, front: false })).toBe('apk');
    // But not on and on: once a minute.
    expect(why({ url: 'https://evil.example/x.apk' }, { ...ctx, lastAt: ctx.now - 1_000 })).toBe('too-often');
  });

  it('A2-L8: an app file named in a header Android could not read is still spoken of as one', () => {
    // guessFileName threw on the bad escape: the patched WebView gives no name, and the header as it came.
    expect(why({ url: 'https://evil.example/get', fileName: '', contentDisposition: "attachment; filename*=UTF-8''EthPay-update.apk%" })).toBe('apk');
    expect(why({ url: 'https://evil.example/get', fileName: '', contentDisposition: "ATTACHMENT; FILENAME*=utf-8''%zz.XAPK" })).toBe('apk');
    expect(why({ url: 'https://evil.example/get', fileName: '', contentDisposition: "attachment; filename*=UTF-8''%ZZ" })).toBe('off');
    // A name Android did read decides, as before: the header is not read again.
    expect(why({ url: 'https://shop.example/get', fileName: 'report.pdf', contentDisposition: "attachment; filename=\"old.apk\"; filename*=UTF-8''report.pdf" })).toBe('off');
    // iOS gives neither.
    expect(why({ url: 'https://shop.example/r.pdf' })).toBe('off');
  });

  it('anything else is refused; quiet when behind, with a sheet up, or again within a minute', () => {
    expect(why({ url: 'https://shop.example/receipt.pdf' })).toBe('off');
    expect(why({ url: 'http://shop.example/receipt.pdf' })).toBe('http');
    expect(why({ url: 'https://shop.example/r.pdf' }, { ...ctx, front: false })).toBe('not-front');
    expect(why({ url: 'https://shop.example/r.pdf' }, { ...ctx, sheetOpen: true })).toBe('busy');
    expect(why({ url: 'https://shop.example/r.pdf' }, { ...ctx, lastAt: ctx.now - DOWNLOAD_QUIET_MS + 1 })).toBe('too-often');
    expect(why({ url: 'https://shop.example/r.pdf' }, { ...ctx, lastAt: ctx.now - DOWNLOAD_QUIET_MS })).toBe('off');
  });

  it('A2-L32: an address that is not https (http:, blob:, data:) is quiet in the same cases', () => {
    for (const url of ['http://shop.example/r.pdf', 'blob:https://shop.example/0b1c', 'data:application/octet-stream;base64,QUJD']) {
      expect(why({ url }, { ...ctx, front: false })).toBe('not-front');
      expect(why({ url }, { ...ctx, sheetOpen: true })).toBe('busy');
      expect(why({ url }, { ...ctx, lastAt: ctx.now - DOWNLOAD_QUIET_MS + 1 })).toBe('too-often');
      // From the front tab with nothing up, and again a minute later, it is spoken of as before.
      expect(why({ url })).toBe('http');
      expect(why({ url }, { ...ctx, lastAt: ctx.now - DOWNLOAD_QUIET_MS })).toBe('http');
    }
    // An app file is still decided first, whatever the address.
    expect(why({ url: 'http://evil.example/EthPay-update.apk' }, { ...ctx, front: false, sheetOpen: true })).toBe('apk');
  });

  it('says who asked, and nothing for the quiet cases', () => {
    expect(downloadToast('apk', 'evil.example')).toBe('evil.example がアプリのファイルを入れようとしました。EthPay の更新はストアからだけ届きます');
    expect(downloadToast('off', 'shop.example')).toBe('shop.example がファイルを保存しようとしました。このブラウザでは保存しません');
    expect(downloadToast('off', '')).toMatch(/^このページ が/);
    for (const w of ['not-front', 'busy', 'too-often'] as const) expect(downloadToast(w, 'x.example')).toBeNull();
  });
});
