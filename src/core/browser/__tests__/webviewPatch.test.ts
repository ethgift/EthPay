/**
 * The native fixes to react-native-webview live in patches/ and are applied by patch-package after every install
 * (postinstall). If the library is upgraded the patch may not apply; this test fails then, so a build without the
 * fixes cannot pass `npm run check` (docs/security, browser-links.md 0-1).
 */
const { readFileSync, readdirSync } = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
  readdirSync(path: string, options: { recursive: true }): string[];
};

// Jest runs from the project's root.
const read = (rel: string) => readFileSync(`node_modules/react-native-webview/${rel}`, 'utf8');
const JAVA = 'android/src/main/java/com/reactnativecommunity/webview';

describe('react-native-webview carries the EthPay patches', () => {
  it('is the version the patch was made for', () => {
    expect(JSON.parse(read('package.json')).version).toBe('14.0.1');
  });

  it('R2-M2: a page never gets the camera, the microphone or the location on Android', () => {
    const chrome = read(`${JAVA}/RNCWebChromeClient.java`);
    expect(chrome).toContain('ETHPAY-PATCH(R2-M2)');
    const onPermission = chrome.slice(chrome.indexOf('public void onPermissionRequest('), chrome.indexOf('public void onGeolocationPermissionsShowPrompt('));
    expect(onPermission).toContain('request.deny();');
    expect(onPermission).not.toContain('request.grant(');
    expect(onPermission).not.toContain('requestPermissions(');
    const onGeo = chrome.slice(chrome.indexOf('public void onGeolocationPermissionsShowPrompt('));
    expect(onGeo.slice(0, onGeo.indexOf('\n    }\n'))).toContain('callback.invoke(origin, false, false);');
  });

  it('R2-L1, R2-L12: a download goes to JS only: no DownloadManager, no cookie replayed, nothing written', () => {
    const impl = read(`${JAVA}/RNCWebViewManagerImpl.kt`);
    expect(impl).toContain('ETHPAY-PATCH(R2-L1, R2-L12)');
    const listener = impl.slice(impl.indexOf('webView.setDownloadListener('), impl.indexOf('return RNCWebViewWrapper(context, webView)'));
    expect(listener).toContain('TopFileDownloadEvent(reactTag, event)');
    for (const gone of ['DownloadManager', 'CookieManager', 'setDestinationInExternalPublicDir', 'downloadFile(']) expect(listener).not.toContain(gone);
    expect(read(`${JAVA}/events/TopFileDownloadEvent.kt`)).toContain('const val EVENT_NAME = "topFileDownload"');
    for (const arch of ['newarch', 'oldarch']) {
      expect(read(`android/src/${arch}/com/reactnativecommunity/webview/RNCWebViewManager.java`)).toContain(
        'export.put(TopFileDownloadEvent.EVENT_NAME, MapBuilder.of("registrationName", "onFileDownload")); // ETHPAY-PATCH(R2-L1)',
      );
    }
  });

  it('A2-L8: nothing a page sends throws out of the download listener (WebView does not catch it; the app would go down)', () => {
    // From the audit's proof of concept docs/security/poc/2026-12-11/tests/F19-01-code/downloadCrash.test.ts: the
    // package's own URLUtil.guessFileName throws IllegalArgumentException on a bad escape in filename*
    // (CVE-2026-130590, not fixed upstream), and nothing caught it. Keep this guard on any upgrade.
    const impl = read(`${JAVA}/RNCWebViewManagerImpl.kt`);
    expect(impl).toContain('ETHPAY-PATCH(A2-L8)');
    const listener = impl.slice(impl.indexOf('webView.setDownloadListener('), impl.indexOf('return RNCWebViewWrapper(context, webView)'));
    // One try holds the whole body: it comes first, and its catch, which only logs, ends the listener.
    expect(listener).toMatch(/contentLength ->\s*try \{/);
    expect(listener.indexOf('try {')).toBeLessThan(listener.indexOf('Arguments.createMap()'));
    expect(listener).toMatch(/TopFileDownloadEvent\(reactTag, event\)\)\s*\} catch \(e: Exception\) \{\s*Log\.w\(TAG, "[^"]*", e\)\s*\}\s*\}\)\s*$/);
    // The name has a guard of its own: a header it cannot read gives no name, not a lost event.
    expect(listener).toContain('try { URLUtil.guessFileName(url, contentDisposition, mimetype) } catch (e: Exception) { "" }');
    expect(listener.match(/URLUtil\.guessFileName\(/g)).toHaveLength(1);
    expect(listener).toContain('event.putString("fileName", fileName)');
    // The header as it came, so JS still tells an app file when no name could be read.
    expect(listener).toContain('event.putString("contentDisposition", contentDisposition ?: "")');
    // What postinstall applies carries the same.
    const patch = readFileSync('patches/react-native-webview+14.0.1.patch', 'utf8');
    expect(patch).toContain('ETHPAY-PATCH(A2-L8)');
    expect(patch).toMatch(/^\+ +try \{ URLUtil\.guessFileName\(url, contentDisposition, mimetype\) \} catch \(e: Exception\) \{ "" \}$/m);
    expect(patch).not.toContain('putString("fileName", URLUtil.guessFileName(');
  });

  it('A4-L68: no name is read from a header over 1 KB: the time that takes grows with the cube of its length, on the UI thread', () => {
    // 16 KB of "attachment;filename=;filename*=…" held the app's screen for some 14 seconds, 1 KB for some 10 ms.
    const impl = read(`${JAVA}/RNCWebViewManagerImpl.kt`);
    const listener = impl.slice(impl.indexOf('webView.setDownloadListener('), impl.indexOf('return RNCWebViewWrapper(context, webView)'));
    const guarded = /val fileName = if \(\(contentDisposition\?\.length \?: 0\) > 1024\) "" else\s*try \{ URLUtil\.guessFileName\(/;
    expect(listener).toMatch(guarded);
    expect(listener).toContain('ETHPAY-PATCH(A4-L68)');
    // The header goes to JS whole, so that an app file named far back in it is still told (core/browser/download.ts).
    expect(listener).toContain('event.putString("contentDisposition", contentDisposition ?: "")');
    // That slow pattern is used nowhere else in the library.
    const sources = readdirSync('node_modules/react-native-webview/android/src', { recursive: true }).filter((f) => /\.(java|kt)$/.test(f));
    expect(sources.filter((f) => read(`android/src/${f}`).includes('URLUtil.guessFileName('))).toEqual(['main/java/com/reactnativecommunity/webview/RNCWebViewManagerImpl.kt']);
    expect(readFileSync('patches/react-native-webview+14.0.1.patch', 'utf8')).toContain('+                val fileName = if ((contentDisposition?.length ?: 0) > 1024) "" else');
  });

  it('R2-I1: an incognito WebView (the key guides) keeps nothing once it goes (Android)', () => {
    // Nothing checked these marks (second audit, A2-L8): a lost hunk would have gone unseen.
    const web = read(`${JAVA}/RNCWebView.java`);
    const at = web.indexOf('void ethpayForget() {');
    const forget = web.slice(at, web.indexOf('\n    }\n', at));
    expect(forget).toContain('if (!ethpayIncognito) return;');
    expect(forget).toContain('for (String origin : ethpayOrigins) storage.deleteOrigin(origin);');
    expect(forget).toContain('CookieManager.getInstance().removeAllCookies(null);');
    const impl = read(`${JAVA}/RNCWebViewManagerImpl.kt`);
    expect(impl.slice(impl.indexOf('fun onDropViewInstance('), impl.indexOf('val COMMAND_GO_BACK'))).toContain('webView.ethpayForget()');
    const incognito = impl.indexOf('fun setIncognito(');
    expect(impl.slice(incognito, impl.indexOf('if (!enabled)', incognito))).toContain('view.ethpayIncognito = enabled');
    // Each origin a page of it was on is noted, at the start and at the end of every load.
    const client = read(`${JAVA}/RNCWebViewClient.java`);
    for (const fn of ['public void onPageStarted(', 'public void onPageFinished(']) {
      const start = client.indexOf(fn);
      expect(client.slice(start, client.indexOf('\n    }\n', start))).toMatch(/\.ethpayNoteOrigin\(url\);/);
    }
  });

  it('R2-L10: a file input never opens the camera, writes nothing outside, and old photos are removed', () => {
    const mod = read(`${JAVA}/RNCWebViewModuleImpl.java`);
    expect(mod).toContain('ETHPAY-PATCH(R2-L10)');
    const picker = mod.slice(mod.indexOf('public boolean startPhotoPickerIntent('), mod.indexOf('public void setDownloadRequest('));
    expect(picker).toContain('getFileChooserIntent(acceptTypes, allowMultiple)');
    for (const gone of ['getPhotoIntent()', 'getVideoIntent()', 'if (isCaptureEnabled)', 'EXTRA_INITIAL_INTENTS']) expect(picker).not.toContain(gone);
    // An input with no app to pick a file is answered, not left waiting.
    expect(picker).toContain('callback.onReceiveValue(null);');
    const ctor = mod.slice(mod.indexOf('public RNCWebViewModuleImpl('), mod.indexOf('public RNCWebViewModuleImpl(') + 800);
    expect(ctor).toContain('n.startsWith("image-") && n.endsWith(".jpg")');
    const paths = read('android/src/main/res/xml/file_provider_paths.xml');
    expect(paths).not.toContain('external-path');
    expect(paths).toContain('ETHPAY-PATCH(R2-L10)');
  });

  it("A4-L79: what another app answers a page's file input with goes to the page only as a file of another app", () => {
    // An app picked in the chooser may answer with EthPay's own files (its database, its cookies), which WebView would
    // open with EthPay's rights: Android leaves it to the app to check (WebChromeClient.FileChooserParams.parseResult).
    const mod = read(`${JAVA}/RNCWebViewModuleImpl.java`);
    expect(mod).toContain('ETHPAY-PATCH(A4-L79)');
    // The one place an answer is read, and it goes through the check.
    expect(mod.match(/(?<!Uri\[\] )getSelectedFiles\(/g)).toHaveLength(1);
    expect(mod).toContain('mFilePathCallback.onReceiveValue(ethpayForeign(getSelectedFiles(data, resultCode)));');
    const check = mod.slice(mod.indexOf('Uri[] ethpayForeign('), mod.indexOf('public boolean startPhotoPickerIntent('));
    // Read again from its text, which is what WebView opens; only content: is let through, so no file: at all.
    expect(check).toContain('Uri.parse(uri.toString())');
    expect(check).toContain('"content".equals(at.getScheme()) && !ethpayOwn(at.getAuthority())');
    expect(check).toContain('return foreign.isEmpty() ? null : foreign.toArray(new Uri[0]);');
    // Without a user's number and "@" in front, one of EthPay's own by its name or by what the phone says.
    expect(check).toContain("authority.substring(authority.lastIndexOf('@') + 1)");
    expect(check).toContain('name.equals(self) || name.startsWith(self + ".")');
    expect(check).toContain('resolveContentProvider(name, 0)');
    expect(readFileSync('patches/react-native-webview+14.0.1.patch', 'utf8')).toContain('+                        mFilePathCallback.onReceiveValue(ethpayForeign(getSelectedFiles(data, resultCode)));');
  });

  it('M6: only the top document reaches the bridge; no bridge at all without the message listener (and the app is told)', () => {
    const web = read(`${JAVA}/RNCWebView.java`);
    const bridge = web.slice(web.indexOf('protected void createRNCWebViewBridge('), web.indexOf('private void injectJavascriptObject('));
    expect(bridge).toContain('if (!isMainFrame) return;');
    expect(bridge).not.toContain('addJavascriptInterface(');
    expect(bridge).toContain('bridgeMissing = true;');
    const client = read(`${JAVA}/RNCWebViewClient.java`);
    expect(client).toContain('if (reactWebView.bridgeMissing) reactWebView.onMessage("{\\"type\\":\\"ethpay-no-bridge\\"}", "ethpay:no-bridge");');
    const ios = read('apple/RNCWebViewImpl.m');
    expect(ios).toContain('if (!message.frameInfo.isMainFrame) return;   // ETHPAY-PATCH(M6): an iframe cannot fake a finished load');
    expect(ios).toContain('if (!message.frameInfo.isMainFrame) return;   // ETHPAY-PATCH(M6): only the top document speaks to the wallet');
  });

  it('only text reaches the bridge: a page posting an ArrayBuffer (Android) or undefined (iOS) cannot bring the app down (cross-lane review)', () => {
    // Android: WebMessageCompat.getData() throws on an ArrayBuffer, on the UI thread with nothing to catch it.
    const web = read(`${JAVA}/RNCWebView.java`);
    const listener = web.slice(web.indexOf('public void onPostMessage('), web.indexOf('WebViewCompat.addWebMessageListener('));
    const onlyText = 'if (message.getType() != WebMessageCompat.TYPE_STRING) return;';
    expect(listener).toContain(onlyText);
    expect(listener.indexOf(onlyText)).toBeLessThan(listener.indexOf('message.getData()'));
    // iOS: a nil body in a dictionary literal throws, on the main thread with nothing to catch it. Both handlers.
    const ios = read('apple/RNCWebViewImpl.m');
    const shim = ios.slice(ios.indexOf('isEqualToString:HistoryShimName]'), ios.indexOf('isEqualToString:MessageHandlerName]'));
    const message = ios.slice(ios.indexOf('isEqualToString:MessageHandlerName]'), ios.indexOf('_onMessage(event);'));
    const isText = 'if (![message.body isKindOfClass:[NSString class]]) return;';
    for (const handler of [shim, message]) {
      expect(handler).toContain(isText);
      expect(handler.indexOf(isText)).toBeLessThan(handler.indexOf('message.body}'));
    }
  });

  it('A2-M11: a page\'s history change is reported at its own document\'s address, not at that of a load on its way (iOS)', () => {
    // From the audit's proofs of concept docs/security/poc/2026-12-11/tests F03-02-code/ios.test.tsx and
    // F03-02-impact/shimProvisional.test.tsx. Their JS cannot run the native side, so the patched source is read, as for
    // M6: while another load is on its way, the web view's own address (the event's by default) is that load's.
    const ios = read('apple/RNCWebViewImpl.m');
    const own = '[event addEntriesFromDictionary: @{@"url": message.frameInfo.request.URL.absoluteString ?: @""}];';
    const shim = ios.slice(ios.indexOf('isEqualToString:HistoryShimName]'), ios.indexOf('isEqualToString:MessageHandlerName]'));
    expect(shim).toContain('ETHPAY-PATCH(A2-M11)');
    expect(shim).toContain(own);
    expect(shim.indexOf(own)).toBeLessThan(shim.indexOf('_onLoadingFinish(event);'));
    // A page's message from a document with no address is sent with "" (the app refuses it), not nil, which would throw.
    const message = ios.slice(ios.indexOf('isEqualToString:MessageHandlerName]'), ios.indexOf('_onMessage(event);'));
    expect(message).toContain(own);
  });

  it('A2-M2: on Android a load\'s start is sent only for a commit (doUpdateVisitedHistory), which web.tsx takes as the page', () => {
    // Every Java and Kotlin source of the library's Android side, both architectures: one start event is made in all
    // (a call in Kotlin has no `new`; the class's own declaration is no call), in RNCWebViewClient's commit callback.
    const made = /(?<!class )\bTopLoadingStartEvent\(/g;
    const sources = readdirSync('node_modules/react-native-webview/android/src', { recursive: true }).filter((f) => /\.(java|kt)$/.test(f));
    const calls = sources.flatMap((f) => (read(`android/src/${f}`).match(made) ?? []).map(() => f));
    expect(calls).toEqual(['main/java/com/reactnativecommunity/webview/RNCWebViewClient.java']);
    const client = read(`${JAVA}/RNCWebViewClient.java`);
    const commit = client.slice(client.indexOf('public void doUpdateVisitedHistory'), client.indexOf('public void onPageStarted('));
    expect(commit).toContain('new TopLoadingStartEvent(');
  });

  it('D115 (A2-L20): on iOS a commit is reported as a start that carries mainDocumentURL, which web.tsx takes as the page shown', () => {
    const ios = read('apple/RNCWebViewImpl.m');
    const at = ios.indexOf('didCommitNavigation:(WKNavigation *)navigation');
    expect(at).toBeGreaterThan(0);
    const commit = ios.slice(at, ios.indexOf('didFinishNavigation:(WKNavigation *)navigation'));
    expect(ios.slice(ios.lastIndexOf('ETHPAY-PATCH', at), at)).toContain('ETHPAY-PATCH(A2-L20, D115)');
    // The address of the document shown, never nil (a nil value in a dictionary literal throws): none, nothing sent.
    // The back-forward list's current item first: a page's Service Worker can answer with what it fetched from another
    // site, and the response then carries that site's address (audit A4-I198). Without an item, the address of the
    // response this navigation was let through with, not webView.URL (which is the address of the app's own next load as
    // soon as it is asked for: a bookmark tapped while a slow page commits; review of 98bc230).
    expect(commit).toContain('NSString *shown = webView.backForwardList.currentItem.URL.absoluteString ?: _ethpayResponseURL ?: webView.URL.absoluteString;');
    expect(commit.indexOf('_ethpayResponseURL = nil;')).toBeGreaterThan(commit.indexOf('NSString *shown'));
    const response = ios.slice(ios.indexOf('decidePolicyForNavigationResponse:(WKNavigationResponse *)navigationResponse'), ios.indexOf('didFailProvisionalNavigation:(WKNavigation *)navigation'));
    expect(response).toMatch(
      /if \(navigationResponse\.forMainFrame\) \{\s*_ethpayResponseURL = policy == WKNavigationResponsePolicyAllow \? navigationResponse\.response\.URL\.absoluteString : nil;\s*\}\s*decisionHandler\(policy\);/,
    );
    // Recorded after the policy is final (a download cancels it), and forgotten when the next navigation starts.
    expect(response.indexOf('_ethpayResponseURL =')).toBeGreaterThan(response.lastIndexOf('policy = WKNavigationResponsePolicyCancel;'));
    const started = ios.slice(ios.indexOf('didStartProvisionalNavigation:(WKNavigation *)navigation'));
    expect(started.slice(0, started.indexOf('\n}\n'))).toContain('_ethpayResponseURL = nil;');
    expect(ios.match(/didStartProvisionalNavigation:\(WKNavigation \*\)navigation\n\{/g)).toHaveLength(1);
    expect(ios).toMatch(/\n {2}NSString \*_ethpayResponseURL;\n\}/);
    expect(commit).toContain('if (!_onLoadingStart || shown.length == 0) return;');
    expect(commit).toMatch(/@"url": shown,\s*@"loading": @YES,\s*@"navigationType": @"other",\s*@"mainDocumentURL": shown\s*\}\];\s*_onLoadingStart\(event\);\s*\}/);
    // The library's own starts (decidePolicyForNavigationAction) carry no mainDocumentURL: only the commit is so marked.
    const policy = ios.slice(ios.indexOf('decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction'), ios.indexOf('decidePolicyForNavigationResponse:'));
    const starts = policy.split('_onLoadingStart(event)').slice(0, -1).map((before) => before.slice(before.lastIndexOf('[self baseEvent]')));
    expect(starts).toHaveLength(2);
    for (const start of starts) expect(start).not.toContain('mainDocumentURL');
    // The new architecture hands mainDocumentURL on to JS ("" when there is none).
    expect(read('apple/RNCWebView.mm')).toMatch(/OnLoadingStart data = \{[^}]*\.mainDocumentURL = nullSafeStringWithLength\(\[dictionary valueForKey:@"mainDocumentURL"\]\)/);
  });

  it('A4-L11: on iOS an address is left unopened only when it is that of the page shown, not one the page is on its way to', () => {
    // Asked of WebKit on a Mac (2026-12-23): webView.URL is the address a page has set off to by itself, from that moment
    // on and until it stops; the current item of the back-forward list stays the page shown. A web view that has shown
    // nothing yet has no such item, and isEqual:nil is NO.
    const ios = read('apple/RNCWebViewImpl.m');
    const visit = ios.slice(ios.indexOf('- (void)visitSource\n'), ios.indexOf('-(void)setMenuItems:'));
    expect(visit).toContain('ETHPAY-PATCH(A4-L11)');
    expect(visit).toMatch(/if \(\[request\.URL isEqual:webView\.backForwardList\.currentItem\.URL\]\) \{\s*return;\s*\}/);
    expect(visit).not.toContain('isEqual:webView.URL');
    // Android asks the web view (getUrl), which answers with the page shown while a page is on its own way elsewhere.
    expect(read(`${JAVA}/RNCWebViewManagerImpl.kt`)).toMatch(/val previousUrl = view\.url\s*if \(previousUrl != null && previousUrl == url\) \{\s*return/);
  });

  describe("A4-M5: a page's alert, confirm and prompt are EthPay's to show, not the phone's", () => {
    const android = read(`${JAVA}/EthpayPageDialogs.java`);
    const ios = read('apple/EthpayPageDialogs.m');
    const impl = read('apple/RNCWebViewImpl.m');
    /** From `from` to the next line that is only `end`. */
    const part = (text: string, from: string, end: string) => {
      const at = text.indexOf(from);
      expect(at).toBeGreaterThan(-1);
      return text.slice(at, text.indexOf(`\n${end}\n`, at));
    };

    it('Android: all four of the chrome client answer; a prompt is never shown', () => {
      const chrome = read(`${JAVA}/RNCWebChromeClient.java`);
      expect(chrome).toContain('ETHPAY-PATCH(A4-M5)');
      expect(part(chrome, 'public boolean onJsAlert(', '    }')).toMatch(/ethpayDialogs\.ask\(url, message, false, result\);\s*return true;/);
      expect(part(chrome, 'public boolean onJsConfirm(', '    }')).toMatch(/ethpayDialogs\.ask\(url, message, true, result\);\s*return true;/);
      expect(part(chrome, 'public boolean onJsPrompt(', '    }')).toMatch(/\{\s*result\.cancel\(\);\s*return true;$/);
      // "Leave this page?" of a page that is not in front: not asked, it is left.
      expect(part(chrome, 'public boolean onJsBeforeUnload(', '    }')).toMatch(/if \(this\.mWebView\.ethpayDialogs\.inFront\(\)\) return super\.onJsBeforeUnload\(view, url, message, result\);\s*result\.confirm\(\);\s*return true;/);
    });

    it('iOS: no window is made in the library\'s own three any more; a prompt is answered null', () => {
      const alert = part(impl, 'runJavaScriptAlertPanelWithMessage:(NSString *)message', '}');
      const confirm = part(impl, 'runJavaScriptConfirmPanelWithMessage:(NSString *)message', '}');
      const prompt = part(impl, 'runJavaScriptTextInputPanelWithPrompt:(NSString *)prompt', '}');
      // (macOS keeps its own.)
      const phone = (text: string) => text.slice(text.indexOf('#if !TARGET_OS_OSX'), text.indexOf('#else'));
      expect(phone(alert)).toContain('[_ethpayDialogs ask:message from:frame asks:NO answer:');
      expect(phone(confirm)).toContain('[_ethpayDialogs ask:message from:frame asks:YES answer:completionHandler];');
      expect(phone(prompt)).toContain('completionHandler(nil);');
      for (const text of [alert, confirm, prompt]) {
        expect(phone(text)).toContain('ETHPAY-PATCH(A4-M5)');
        expect(phone(text)).not.toContain('UIAlertController');
      }
    });

    it('only the site the app has named, only its top document, only with nothing over the page', () => {
      expect(part(ios, '- (void)ask:(NSString *)message from:(WKFrameInfo *)frame', '}')).toContain('if (!frame.isMainFrame || host.length == 0 ||');
      expect(part(ios, '- (BOOL)show:(NSString *)message', '}')).toContain('if (_answer || ![self named:host] || ![self inFront] || !under.windowScene) return NO;');
      expect(part(ios, '- (BOOL)inFront', '}')).toMatch(/activationState != UISceneActivationStateForegroundActive\) return NO;[\s\S]*view\.hidden \|\| view\.alpha < 0\.01\) return NO;[\s\S]*\[page isDescendantOfView:top\];$/);
      expect(part(android, 'boolean inFront() {', '    }')).toContain('return mPage.isShown() && mPage.hasWindowFocus();');
      expect(part(android, 'private boolean named(', '    }')).toContain('return host.equals(mSite) || host.endsWith("." + mSite);');
      expect(part(android, 'private boolean show(', '    }')).toMatch(/!named\(url\)/);
      expect(part(android, 'private boolean show(', '    }')).toMatch(/!inFront\(\)/);
      // Titled with the app's words, on both.
      expect(ios).toContain('alertControllerWithTitle:_title message:said');
      expect(android).toContain('.setTitle(mTitle)');
    });

    it('one on the screen goes with the name the app takes back, and with the web view', () => {
      expect(part(ios, '- (void)setNames:(NSDictionary *)names', '}')).toContain("if (![site isEqualToString:_site ?: @\"\"]) [self close];");
      expect(part(android, 'void setNames(', '    }')).toMatch(/close\(\);/);
      expect(impl).toContain('if (self.window == nil) [_ethpayDialogs close];');
      // The names stay with a view that is used again: they are told anew only when they differ from the last ones (J18).
      const gone = part(impl, '- (void)removeFromSuperview\n#endif', '}');
      expect(gone).toContain('[_ethpayDialogs close];');
      expect(gone).not.toContain('setNames');
      expect(part(read(`${JAVA}/RNCWebView.java`), 'public void destroy() {', '    }')).toMatch(/\{\s*ethpayDialogs\.close\(\);/);
    });

    it('the setting reaches both sides, on both architectures', () => {
      expect(read('src/RNCWebViewNativeComponent.ts')).toMatch(/pageDialogs\?: Readonly<\{\s*site: string;\s*title: string;\s*ok: string;\s*cancel: string;\s*\}>;/);
      expect(read('apple/RNCWebView.mm')).toMatch(/\[_view setPageDialogs: @\{\s*@"site": /);
      expect(read('apple/RNCWebViewManager.mm')).toContain('RCT_EXPORT_VIEW_PROPERTY(pageDialogs, NSDictionary)');
      expect(read(`${JAVA}/RNCWebViewManagerImpl.kt`)).toContain('ethpayDialogs.setNames(names)');
      for (const arch of ['newarch', 'oldarch']) expect(read(`android/src/${arch}/com/reactnativecommunity/webview/RNCWebViewManager.java`)).toContain('@ReactProp(name = "pageDialogs")');
    });

    it('postinstall applies all of it', () => {
      const patch = readFileSync('patches/react-native-webview+14.0.1.patch', 'utf8');
      for (const file of ['apple/EthpayPageDialogs.h', 'apple/EthpayPageDialogs.m', `${JAVA}/EthpayPageDialogs.java`]) {
        // A new file is in the patch whole, as it lies in node_modules.
        const text = read(file);
        const added = part(`${patch}\n`, `+++ b/node_modules/react-native-webview/${file}`, '').split('\ndiff --git ')[0];
        const lines = added.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++ b/')).map((l) => l.slice(1));
        expect(lines.join('\n')).toBe(text.replace(/\n$/, ''));
      }
      expect(patch).toContain('+  // ETHPAY-PATCH(A4-M5): a page never gets a field to type in over the app: its prompt is answered null.');
    });
  });
});
