# 訳の用語（Glossary）

The words the app uses, and how each language says them. Translations follow this table; when a text uses one of
these words, use the same rendering everywhere. Keep the tone of the Japanese: plain, short, friendly, never
technical when a plain word will do. Address the user informally where the language has a choice that is usual in
consumer apps (de: "du"; fr: "vous"; it: "tu"; zh: 你 / 你).

Spelling and small words, the same in every text (audit A4-I60; `src/test/translationsA4.test.ts` looks for the ones a
search can find):
- German: "ss", never "ß" (as in Switzerland); "die Wallet"; "Backup", not "Sicherung"; "Telefon", not "Handy".
- English: "canceled", "canceling" (American).
- Chinese: the network's fee is 網絡費 / 网络费, never 手續費 / 手续费. A signature is 簽署 in traditional Chinese.
- Traditional Chinese: 網絡 (not 網路), 這部手機 (not 這支), 記錄 (not 紀錄), 應用程式 for an app; "App" only in 可讀取畫面的 App.
  A key: 私鑰 for an address's private key, 密鑰 for a register's signing key and a site's keys, 金鑰 for an API key and
  the phone's key store. 鑰匙 is a key for a door: only the icon's name.

Never translate: EthPay, token symbols (ETH, JPYC, USDC…), network names (Ethereum, Polygon, Base, Sepolia), COINU,
Face ID, Touch ID, RPC, URL, QR, API, EIP-…, ERC-20, NFT, Etherscan, Alchemy, Infura, Google, Apple, Android, iPhone.

The AI rule (applies in every language): never call the AI feature an "extension", "feature" or "app" (拡張・機能・
アプリ for the AI part); say "call a contract" (コントラクトを呼ぶ) and "recipe" (レシピ).

「やめる」 alone means "cancel" (Cancel, Abbrechen, Annuler, Annulla, 取消) and is only for a button that does nothing and
goes back. One Japanese text has one translation, wherever it stands: a button that does stop or remove something has
its own words (「使うのをやめる」, 「配るのをやめる」), never 「やめる」 (audit A4-M12). 「外す」 is "remove" in every
language: it stands on taking a web app off the list and on ending a site's connection (audit A4-I57).

| 日本語 | English | Deutsch | Français | Italiano | 繁體中文 | 简体中文 |
|---|---|---|---|---|---|---|
| ひみつの言葉 (the seed phrase) | secret recovery phrase | geheime Wiederherstellungsphrase | phrase de récupération secrète | frase di recupero segreta | 秘密恢復短語 | 秘密恢复短语 |
| 秘密鍵 | private key | privater Schlüssel | clé privée | chiave privata | 私鑰 | 私钥 |
| パスコード, アプリ専用のパスコード (EthPay's own 6 digits; 暗証番号 until 2026-12-25. Always "PIN", never "passcode": that is the phone's) | PIN / EthPay PIN | PIN / Eigene PIN für EthPay | code PIN / Code PIN d’EthPay | PIN / PIN di EthPay | PIN 碼 / EthPay 專用的 PIN 碼 | PIN 码 / EthPay 专用的 PIN 码 |
| スマホのパスコード (the phone's) | your phone’s passcode | Code deines Telefons | code de votre téléphone | codice del telefono | 手機的密碼 | 手机的密码 |
| 画面ロック (the phone's screen lock) | screen lock | Displaysperre | verrouillage d’écran | blocco schermo | 螢幕鎖定 | 锁屏 |
| スマホの認証 (a noun, in the `{auth}` slot on a phone with neither Face ID nor a fingerprint) | your phone’s unlock code | Entsperrcode des Telefons | code du téléphone | codice del telefono | 手機解鎖驗證 | 手机解锁验证 |
| パスワード認証 (a noun: the PIN sheet's title and the `{auth}` slot in sentences, beside Face ID / 顔認証 / 指紋認証) | PIN | PIN-Bestätigung | Vérification d’identité | Verifica dell'identità | 驗證身分 | 验证身份 |
| 指紋 | fingerprint | Fingerabdruck | empreinte digitale | impronta digitale | 指紋 | 指纹 |
| ロック／ロックを解除 | lock / unlock | sperren / entsperren | verrouiller / déverrouiller | bloccare / sbloccare | 鎖定／解鎖 | 锁定／解锁 |
| ウォレット | wallet | Wallet | portefeuille | wallet | 錢包 | 钱包 |
| アカウント | account | Konto | compte | account | 帳戶 | 账户 |
| アドレス | address | Adresse | adresse | indirizzo | 地址 | 地址 |
| アドレス帳 | contacts | Kontakte | contacts | contatti | 通訊錄 | 通讯录 |
| 送る／送金 | send / payment | senden / Zahlung | envoyer / paiement | inviare / pagamento | 傳送／付款 | 发送／付款 |
| 受け取る | receive | empfangen | recevoir | ricevere | 接收 | 接收 |
| 残高 | balance | Guthaben | solde | saldo | 餘額 | 余额 |
| 手数料 (gas fee) | network fee | Netzwerkgebühr | frais de réseau | commissione di rete | 網絡費 | 网络费 |
| 手数料 (the heading over what the network and the site take: its key is 「手数料{kinds}」) | Fees | Gebühren | Frais | Commissioni | 費用 | 费用 |
| Webサイト (the row under that heading for what the site takes) | Website | Website | Site web | Sito web | 網站 | 网站 |
| サイトの手数料 (what a site takes for itself) | site fee | Gebühr der Website | frais du site | commissione del sito | 網站的服務費 | 网站的服务费 |
| 混み具合 | network traffic | Netzauslastung | trafic du réseau | traffico della rete | 網絡繁忙程度 | 网络繁忙程度 |
| 取引 (an on-chain transaction) | transaction | Transaktion | transaction | transazione | 交易 | 交易 |
| 署名 | signature / sign | Signatur / signieren | signature / signer | firma / firmare | 簽署 | 签名 |
| 承認 (ERC-20 approve) | approval | Freigabe | autorisation | autorizzazione | 授權 | 授权 |
| 使える上限 (approve allowance) | spending cap | Ausgabelimit | plafond de dépense | limite di spesa | 可用上限 | 可用上限 |
| 許可 (a permission the user gives) | permission / allow | Erlaubnis / erlauben | autorisation / autoriser | permesso / consentire | 許可／允許 | 许可／允许 |
| 取り消す | cancel | abbrechen | annuler | annullare | 取消 | 取消 |
| トークン | token | Token | jeton | token | 代幣 | 代币 |
| ネットワーク | network | Netzwerk | réseau | rete | 網絡 | 网络 |
| 接続先 (RPC endpoint) | node | Node | nœud | nodo | 節點 | 节点 |
| サイト | site | Website | site | sito | 網站 | 网站 |
| つなぐ (connect a site) | connect | verbinden | connecter | collegare | 連接 | 连接 |
| ブラウザ | browser | Browser | navigateur | browser | 瀏覽器 | 浏览器 |
| Webアプリ（ブラウザに並べるサイト。2026-12-17 まで「ブックマーク」） | web app | Web-App | application web | app web | Web 應用 | Web 应用 |
| お知らせ (a site’s notice / app notice) | notice | Mitteilung | avis | avviso | 通知 | 通知 |
| 通知 (phone notification) | notification | Benachrichtigung | notification | notifica | 通知 | 通知 |
| コントラクト | contract | Contract | contrat | contratto | 合約 | 合约 |
| レジ (the simple register) | register | Kasse | caisse | cassa | 收銀機 | 收银台 |
| お店 | shop | Laden | boutique | negozio | 商店 | 商店 |
| 会計 (a checkout) | checkout | Abrechnung | encaissement | conto | 結帳 | 结账 |
| メニュー／品物／分類 | menu / item / category | Menü / Artikel / Kategorie | menu / article / catégorie | menu / articolo / categoria | 菜單／商品／分類 | 菜单／商品／分类 |
| クーポン | coupon | Gutschein | coupon | coupon | 優惠券 | 优惠券 |
| 控え (a written-down copy) | written-down copy / write down | Notiz / aufschreiben | copie / noter | copia / annotare | 抄寫／記下 | 抄写／记下 |
| 画面を読み取れるアプリ (accessibility services) | apps that can read the screen | Apps, die den Bildschirm lesen können | apps qui peuvent lire l’écran | app che possono leggere lo schermo | 可讀取畫面的 App | 可读取屏幕的应用 |
| 開発用のビルド | development build | Entwicklungs-Build | version de développement | build di sviluppo | 開發版本 | 开发版本 |
| 読み取る (scan a QR) | scan | scannen | scanner | scansionare | 掃描 | 扫描 |
| 入れ直す (reinstall) | reinstall | neu installieren | réinstaller | reinstallare | 重新安裝 | 重新安装 |
| 未登録のトークン (neither on the owner's list nor known to the app) | an unlisted token | unbekannte Token | un jeton non enregistré | un token non registrato | 一種未登記的代幣 | 一种未添加的代币 |
| 「X」と名乗る別のトークン (poses as a known one) | another token calling itself “X” | andere Token unter dem Namen „X“ | un autre jeton qui se dit « X » | un altro token che si fa chiamare “X” | 自稱「X」的另一種代幣 | 自称“X”的另一种代币 |
| 分かりません (of an amount) | not known | nicht bekannt | inconnu | non noto | 無法得知 | 无法得知 |
| 読めません (the app cannot read it) | can’t be read | nicht lesbar | illisible | illeggibile | 無法讀取 | 无法读取 |
| 見込み (what a trial before sending showed) | expected | voraussichtlich / erwartet | estimé | stimato | 預計 | 预计 |
| 預けてある分／など | what you deposited / and more | deine Einlagen / und mehr | vos dépôts / et d’autres fonds | i tuoi depositi / e altri tuoi fondi | 已存入的資產／及其他資產 | 已存入的资产／及其他资产 |
| 引き出す | withdraw | abheben | retirer | prelevare | 提取 | 提取 |
| 引き出し権限を与える署名 (a Permit, or a send by a signature alone; the owner’s words) | sign to let them withdraw | signieren, damit diese Adresse … abheben darf | signer pour laisser un tiers retirer | firmare per consentire a terzi di prelevare | 簽署，授權對方提取 | 签名，允许对方提取 |
| 任せる (to act in the owner's name, for as long as it lasts) | let them manage | verwalten lassen | confier | affidare | 交給…管理 | 交给…管理 |
| 渡す (for good) | hand over | übergeben | céder | cedere | 轉交 | 转交 |
| 捨てる (nobody can take it out any more) | throw away | wegwerfen | jeter | gettare via | 丟棄 | 丢弃 |
| 担保 | collateral | Sicherheiten | garantie | garanzia | 抵押品 | 抵押品 |
| 借りる | borrow | Kredit aufnehmen („leihen“ alone also means "lend") | emprunter | prendere in prestito | 借入／借款 | 借入／借款 |
| 報酬 | rewards | Belohnungen | récompenses | ricompense | 獎勵 | 奖励 |
| 管理者 | admin | Administrator | administrateur | amministratore | 管理員 | 管理员 |
| お金の届け先 | where the money goes | Auszahlungsadresse | la destination de l’argent | la destinazione del denaro | 資金的收款地址 | 资金的收款地址 |
| この相手 (who gets a right by a site's request) | they / them | diese Adresse | ce bénéficiaire (in a title: un tiers) | questo indirizzo (in a title: terzi) | 對方 | 对方 |

Pieces that stand inside other sentences (「未登録のトークン」, 「預けてある分」, 「上の相手」, the amounts of a request sheet)
must read right in every one of them, and in lists. German: the nominative and the accusative look the same (a plural
without an article, or a feminine), and the piece never follows a dative. French and Italian: the piece brings its own
article or has none, and never stands right after "de", "vos", "di" or a preposition that would melt with it.

French puts a space before ? ! ; and : and inside « »: a narrow no-break one (U+202F) before ? ! ; and a no-break one
(U+00A0) before : and inside « », so that no line begins with the mark (src/test/translationsA4.test.ts).

What lies on a network is not moved to it: "move … on Base" reads as "to Base" in French and Italian (« déplacer … sur
Base », «spostare … su Base»). The network comes first (« Sur Base, … »), or with a verb of its own («che hai su Base»).
