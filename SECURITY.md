# セキュリティの報告 / Security policy

EthPay は自己管理型のウォレットです。鍵やお金に関わる問題は、公開の Issue に書かず、次の窓口に直接お知らせください。

EthPay is a self-custody wallet. Please do not report security problems in public issues; write to us directly.

- 連絡先 / Contact: ethpay@ethgift.cc
- 件名に「SECURITY」と入れてください / Put "SECURITY" in the subject.

## 書いてほしいこと / What to include

- 影響を受ける版（設定 → アプリについて）と端末・OS / App version (Settings → About), device and OS
- 再現の手順、または概念実証 / Steps to reproduce or a proof of concept
- 想定される影響（鍵の流出、意図しない送金、署名のだまし など）/ Expected impact

本物のひみつの言葉、秘密鍵、暗証番号は送らないでください。テスト用の値で再現してください。
Never send a real secret phrase, private key or PIN. Reproduce with test values.

## 対応の流れ / What happens next

1. 3営業日以内に受け取ったことをお知らせします / We acknowledge within 3 business days.
2. 内容を確かめ、深刻さと直す時期をお伝えします / We assess severity and share a timeline.
3. 修正版を公開したあと、希望があればお名前を記載します / After the fix ships, we credit you if you wish.

修正が公開されるまで、内容は公開しないようお願いします。
Please keep the details private until a fix is released.

## 対応する OS / Supported systems

- Android 11 以上（minSdk 30）。Android 7〜10 では、ほかのアプリが EthPay のふりをした画面を EthPay の流れに差し込めるため（タスクの乗っ取り、StrandHogg）、対応していません（2026-12-13、D141）。
  Android 11 and later (minSdk 30). Android 7 to 10 are not supported: there another app can slip a screen posing as EthPay into EthPay's task (StrandHogg).

## 残る危険 / Known limits

- Android 12 以下では、「最近使ったアプリ」に EthPay の最後の画面（残高、受け取りの QR、開いていたサイトなど）の絵が残ります。黒くなるのは、ひみつの言葉・読み込み・暗証番号の画面と、クラウドのバックアップのパスワードを入れる画面（保存する時と戻す時）だけです。Android 13 以上では、どの画面の絵も残しません（2026-12-13、D139）。
  On Android 12 and below, the recent-apps screen keeps a picture of EthPay's last screen (the balance, the receive QR, an open site); only the secret-words, import and PIN screens, and the screens that take the cloud backup's password (saving and restoring), are blanked. Android 13 and later keep no picture of any screen.
- Android 12 以上でも、ほかのアプリのピクチャー・イン・ピクチャーの窓とメーカーの浮かぶ窓は消えず、確認の画面に重なり得ます（その横のタッチも通ります）。Android 13 以上では、確認の大事な行（相手・金額・注意、依頼のシート、暗証番号のシート、スワイプ）からよけるようスマホに頼みますが、よけるかはスマホが決めます。12・12L では頼めません（2026-12-13、D142）。
  Other apps' picture-in-picture windows and makers' floating windows are not hidden over a confirmation, even on Android 12 and later. On Android 13 and later the key rows ask them to keep clear (View.setPreferKeepClear); the system decides whether they move. Android 12 and 12L cannot ask.

## 対象 / Scope

- このリポジトリのアプリ（iOS・Android）/ The apps built from this repository
- 対象外：第三者のサイト（dApp）、公開 RPC、ブロックチェーンそのもの / Out of scope: third-party sites, public RPC providers, the blockchains themselves
