# EthPay

自分で鍵を持つ、シンプルな Ethereum のウォレット（iPhone・Android）のソースコードです。
The source code of EthPay, a simple self-custody Ethereum wallet for iPhone and Android. [English below](#english).

- サイト / Website: https://ethpay.dev
- 開発 / Made by: イーサギフト株式会社 / EthGift Inc.

## 日本語

### はじめに

EthPay は、小さな会社が開発しているプロジェクトです。AI による検証とテストを重ねていますが、脆弱性がまったくないことは保証できません。当面は、少額でのご利用をおすすめします。

このソースコードは、だれでも読み、AI などを使って安全性を確かめることができます。ご自身で確かめ、納得したうえで、ご自身の判断と責任でご利用ください。ストアのアプリには、[利用規約](docs/store/terms-of-use.md)が適用されます。

### AI で確かめる

このリポジトリを AI のコーディングツールで開き、たとえば次のように聞いてください。

> このウォレットのソースコードを読み、ひみつの言葉や秘密鍵が、スマートフォンの外へ送られる所、暗号化されずに保存される所がないかを調べてください。見る所は src/core/vault、src/wallet、modules、patches です。根拠になるファイル名と行を示してください。

> 送金と署名の流れ（src/app/send、src/components/browser、src/core/decode）を読み、画面に出る相手・金額と、実際に署名される中身が食い違う場合がないかを調べてください。

> アプリが通信する相手をすべて書き出し、docs/store/privacy-policy.md の説明と合っているかを確かめてください。

AI の答えにも、見落としやまちがいがあります。「問題なし」という答えは、安全の証明ではありません。
見つけた問題は、公開の Issue に書かず、[SECURITY.md](SECURITY.md) の窓口へお知らせください。

### ストアのアプリとの対応

ストアで配るアプリは、このリポジトリの、版の番号のタグ（例：`v1.0.0`）が付いたコミットから作ります。版ごとのコミットと、作ったファイルのハッシュ値は [RELEASES.md](RELEASES.md) に書いています。

App Store と Google Play は、アプリに署名や暗号化を加えて配ります。そのため、とくに iPhone では、手もとのアプリが同じソースから作られたことを、外から完全に確かめる方法はありません。

### 入っているが、使えない機能

`src/wallet/features.ts` のスイッチで切ってある機能（AI でコントラクトを呼ぶレシピ、お店のレジなど）のコードも入っています。ストアの版では使えません。

### 動かす

Node.js 22 と、スマートフォンのビルドの道具（Xcode または Android Studio）が要ります。Expo Go では動きません。

```bash
npm ci
npm run check                                      # lint、型、テスト
APP_VARIANT=development npx expo run:android       # iPhone は run:ios
```

試す時は、テスト用のウォレットだけを使ってください。

### 参加

不具合や要望は Issue へ、安全に関わるものは [SECURITY.md](SECURITY.md) の窓口へお願いします。いまは、コードの変更（Pull Request）は受け付けていません。

### ライセンス

ソースコードは、GNU General Public License バージョン 3（GPL-3.0）で公開しています（[LICENSE](LICENSE)）。だれでも、読む・使う・変える・配ることができます。変えたものや、そこから作ったアプリを配る時は、受け取る人に、そのソースコードも同じライセンスで渡してください。ソースコードは無保証です。

Android 版は Google のソース非公開の部品（QR コードの読み取り、Google ドライブへの保存など）を使うので、それらと組み合わせて配ることを、追加で許しています（下の英語の Licence にある文が正式なものです）。

EthPay の名前とロゴ、ほかの会社や通貨の名前とロゴは、このライセンスの対象ではありません（[THIRD_PARTY.md](THIRD_PARTY.md)）。

## English

EthPay is made by a small company. We verify and test it carefully with AI, but we cannot promise that it has no vulnerabilities. For now we recommend using it with small amounts only.

Anyone can read this source code and check its safety, with AI or otherwise. Please check for yourself, and use it at your own judgement and risk. The app in the stores comes with its [terms of use](docs/store/terms-of-use.en.md).

**Check it with AI.** Open this repository in an AI coding tool and ask, for example: "Is there any place where the secret words or a private key leave the phone, or are saved unencrypted? Look at src/core/vault, src/wallet, modules and patches, and give files and lines." An AI can miss things: "no problem found" is not proof. Report what you find as [SECURITY.md](SECURITY.md) says, not in a public issue.

**The app in the stores** is built from the commit tagged with its version (such as `v1.0.0`). [RELEASES.md](RELEASES.md) lists each version's commit and the hashes of the files built from it. The stores sign or encrypt what they hand out, so there is no complete way, least of all on iPhone, to show from the outside that an installed app came from this source.

**Switched off.** Code for features that the store version does not offer (AI recipes that call contracts, the shop register) is here too, behind the switches in `src/wallet/features.ts`.

**Build.** Node.js 22 and Xcode or Android Studio are needed; Expo Go does not run it. `npm ci`, `npm run check`, then `APP_VARIANT=development npx expo run:android` (or `run:ios`). Use test wallets only.

**Contributing.** Issues are welcome. We do not take pull requests for now.

**Licence.** GPL-3.0-only.

Copyright (C) 2026 EthGift Inc.

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, version 3. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE) for more details.

Additional permission under GNU GPL version 3 section 7: if you modify this program, or any covered work, by linking or combining it with Google Play services, Google ML Kit or Firebase (or a modified version of those libraries), the licensors of this program grant you additional permission to convey the resulting work.

The EthPay name and logo, and other companies' and tokens' names and logos, are not covered by this licence ([THIRD_PARTY.md](THIRD_PARTY.md)).
