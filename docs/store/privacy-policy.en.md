<!--
The English version of privacy-policy.md: keep the two the same (change one, change the other).
The pages /privacy/ and /en/privacy/ of ethpay.dev are made from these two files (site/build.mjs).
-->

# EthPay Privacy Policy

Effective date: December 27, 2026
Last updated: December 27, 2026

EthGift Inc. ("we", "us") provides the smartphone app "EthPay" (the "App"). This policy explains how the App and we handle information about people who use the App and people who contact us ("you"). What applies only in some countries or regions is in section 13.

This policy is available in Japanese and English.

## The most important points

- **The App does not send your information to us.** We run no server for the App, and we never receive your wallet addresses, balances, transactions or the sites you visit. The one exception is what reaches a site that we are involved in (bitcoinu.org, the site of COINU) when you open it (3-4).
- **Your secret recovery phrase and private keys stay only on your phone.** We do not hold them and cannot see them. If you lose them, we cannot restore them. Only if you choose "Save to the cloud" does the App save your secret recovery phrase, encrypted with a password you choose, to your own iCloud or Google Drive (3-6).
- **We have built no advertising, usage analytics or tracking into the App.** We do not sell your information.
- To work, however, the App connects **directly from your phone to services other than us (such as blockchain nodes)**, to check balances and deliver transactions. Section 3 lists what is sent and where.
- **Transactions you send to a blockchain are visible to anyone and cannot be erased later.**

## 1. Who we are

- Name: EthGift Inc. (イーサギフト株式会社)
- Address: 3F Shinjuku Dai-7 Hayama Bldg., 1-36-2 Shinjuku, Shinjuku-ku, Tokyo 160-0022, Japan
- Name of our representative: we will tell you without delay if you ask us.
- Contact: ethpay@ethgift.cc
- Person responsible for personal information: our Representative Director (contact as above). This person is also our Data Protection Officer under Singapore law, our privacy officer under New Zealand law, and the person in charge of the protection of personal information under Canadian and Québec law.

## 2. Information we receive and how we use it

The App sends no information to us automatically. We receive information only in these cases:

| Information | When | Used for |
|---|---|---|
| Your email address, your name (if you give it), what you write, and any attachments. If you start from "Contact us" in the App, also the App's version, your phone's model and its OS version (they are in the message from the start; you can see them, and delete them, before you send it) | When you contact us | Answering you, finding and fixing problems, improving the App |
| What you write in the form on our website (ethpay.dev) and, if you give them, your email address for a reply, the App's version, your phone's model and its OS version | When you press "Send" in the form | Answering you, finding and fixing problems, improving the App |
| Your IP address and details of your browser and device when you use that form | When you start writing in the form and when you send it, Cloudflare, Inc. receives them for its Turnstile service, which keeps automated posts out. Information may be stored on your device for the check. **We use the IP address you send from only for this check and to count how many messages come in a short time, and we do not keep it.** It is not in the message that reaches us | Keeping out automated posts and abuse |
| Statistics such as downloads, sales, and crash reports | Shown to us by the App Store (Apple) or Google Play (Google) under their own rules. Crash reports only if you allow sharing with developers in your phone's settings | Finding and fixing problems, improving the App |
| Store reviews (the name shown, rating and text) and our replies | When you write a review on the App Store or Google Play; we see it through the store | Replying to reviews, finding and fixing problems, improving the App |
| Your IP address, the kind of browser, the page and the time when you visit our website (ethpay.dev) | When you visit it, Cloudflare, Inc., which delivers the site, receives them automatically. **We do not collect or keep these records ourselves.** In Cloudflare's dashboard, however, we can see totals such as the number of visits, and part of the recent records (including IP addresses) | Delivering the site, dealing with attacks and faults |

The statistics and reviews in the table come to us from Apple and Google, not from you directly.

Whether you give us information when you contact us is up to you. If you do not, we may be unable to answer.

We do not sell your information, and we do not give it to other companies for advertising. We do not ask for sensitive information such as health or beliefs.

Never write your secret recovery phrase, private keys, EthPay PIN or phone passcode in a message to us. We will never ask for them; anyone who does is not us. If you send them, we delete that message. A phrase or key that someone else has seen is no longer safe: move your funds to a new wallet.

We use the information we receive only for the purposes above, to comply with the law, and to send you important notices. Before we use it for a new purpose, we will announce it in this policy, and where the law requires, we will ask for your consent.

## 3. Information the App sends directly to others

These connections go directly between your phone and the other party, not through us. Each party handles what it receives (including your IP address) under its own privacy policy. Most of them are outside Japan, mainly in the United States.

### 3-1. Blockchain nodes

| Recipient | Information sent | When |
|---|---|---|
| The public nodes the App uses by default. Ethereum: ethereum-rpc.publicnode.com, eth.drpc.org, mainnet.gateway.tenderly.co. Polygon: polygon-bor-rpc.publicnode.com, polygon.drpc.org, polygon.gateway.tenderly.co. Base: base-rpc.publicnode.com, mainnet.base.org, base.drpc.org | Your wallet addresses, the tokens you hold, transactions you have signed, transaction numbers, and queries needed to estimate fees (they include the recipient and the amount). The content of a transaction a site asks for (before you sign it, to estimate its fee and to find out what it would move, which the App then shows you), and queries about addresses and contracts named in a site's request. Read requests from sites you open in the browser (3-4) | While the App is open (to check balances, fees and transaction progress), when you send, and when a site asks for a transaction or a signature. While a transaction is pending, the App may also check its progress with the App closed, at times your phone chooses |
| Nodes you registered in Settings (such as Alchemy or Ankr, with your API key in the URL), and the node of any network you added | As above | As above |

- Read requests from sites you open in the browser go to the public nodes (for a network you added, to its node), not to a node you registered.
- To deliver transactions reliably and avoid being misled by a wrong answer, **the App may send the same request to several nodes at once.** Even if you registered your own node, the App also uses the public nodes when it delivers a transaction and when it double-checks an answer.
- To show fees in yen or other currencies, the App reads public prices (Chainlink) on Ethereum through the nodes above. It does not send your address for this.

### 3-2. The blockchain itself

Transactions you send (the sending and receiving addresses, amount, time and so on) are recorded on the blockchain and **can be seen by anyone in the world.** This is how blockchains work: neither we nor anyone else can erase or hide them.

### 3-3. Token images and websites

| Recipient | Information sent | When |
|---|---|---|
| A public token list on GitHub (raw.githubusercontent.com), maintained by Trust Wallet | The contract address of the token whose image or website is looked up | When a token whose image is not included in the app is shown without an image yet (including on the add screen). When you open a token's settings, also its website. For each token, at most once every 7 days, and not again once it is found |

### 3-4. The browser (viewing sites inside the App)

- When you open a site in the App, as with any browser, **the site receives your IP address and any cookies it has stored.**
- The App fetches the small image (icon) shown next to a site's name from that site or from a place the site names (usually at most once a week per site). Of the bookmarks included from the start, the icons of Uniswap (app.uniswap.org) and Aave (app.aave.com) are fetched the first time you open the browser's home. The pictures of COINU, JPYC and EthPay come with the App, so nothing is fetched for them then.
- If you type words that are not a URL into the address bar, **the App sends them to Google to search.** The start page, when nothing is open, is Google.
- The App tells sites you open that an EthPay wallet is available and which network is selected. **It tells a site your address only after you allow that site to "connect".** Every signature and payment needs your confirmation first.
- **We are involved in developing or operating the site of COINU (bitcoinu.org).** What reaches it when you open, connect to or use it is the same as what reaches any other site, and is handled under that site's own privacy policy. This site too learns your address only after you allow it to "connect".
- Inside the App, sites cannot use the camera, microphone or location. Through a site's field for choosing a file, only the files and photos you choose go to that site (on iPhone, also photos and videos you take on the spot). Downloads from sites are not saved.
- Your phone's browser component (Android WebView, iPhone WebKit) may check pages you open with Google or Apple to spot dangerous sites.
- When you open a block explorer (such as Etherscan) from your activity, that site learns the transaction or address you are looking at. When you tap "Open" in the guide for getting a node API key, that company's site opens in your phone's own browser.

### 3-5. Scanning QR codes (Android)

QR codes are read on your phone. We never receive or store the camera image. On Android, however, the App uses a Google component (ML Kit) to read them, and **this component sends information about how it is working (phone model, OS and app versions, processing speed, errors and so on) to Google.** Google says it uses this to find problems in the component and improve it.

### 3-6. Cloud backup (only if you choose it)

If you choose "Save to the cloud", the App encrypts your secret recovery phrase on your phone with a password you choose, and saves the encrypted file to **a place in your own cloud that only the App uses**. This does not pass through us, and we receive neither the file nor the password. If you do not choose it, nothing is sent.

| Recipient | What is sent |
|---|---|
| iPhone: Apple (iCloud, the Apple Account on your phone) | The encrypted file (one per secret recovery phrase: saving again replaces it, and the last one saved counts) and its name (letters and digits the App calculates on your phone from the phrase; the phrase or an address cannot be worked out from them) |
| Android: Google (Google Drive, the Google Account you pick) | The same. On Google's screen you allow the App to read and write only "its own data" |

- **The password is neither stored nor sent.** If you forget it, the file cannot be opened: not by us, and not by Apple or Google.
- The App can read and write only the files it saved itself. It cannot see anything else in your Drive or iCloud.
- On Android, the App reads the email address of that Google Account from Google, to show you which account the file was saved to (or, when restoring finds nothing, which account was searched). It is only shown on the screen: the App does not keep it or send it to us.
- When saving, the App first reads the list of files in that place, and reads the saved file back to check that it arrived correctly. After that check, it deletes the file saved earlier for the same phrase, also one saved from another phone.
- When you choose "Restore from a cloud backup", the App reads the list of files in that place and the file you pick.
- The file stays in your cloud until you delete it. **It stays even if you delete the App.** You can delete it from Google Drive's settings (Manage apps) or from your iPhone's iCloud settings.
- Apple and Google receive your IP address and similar information when a file is saved or restored, and handle it under their own privacy policies.

## 4. Information stored only on your phone

The following is stored only on your phone. We never receive it and cannot see it.

| Information | How it is stored |
|---|---|
| Secret recovery phrase, private keys | Encrypted with a randomly made key, which is stored in your phone's secure storage (the iPhone Keychain, the Android Keystore), protected by your phone's screen lock (Face ID, fingerprint, your phone's passcode, and so on). In case the screen lock is removed, a copy of that key is kept in the same storage, where only the App can read it. If you use the EthPay PIN, the key is instead stored wrapped with a key made from that PIN; if you also turn on Face ID or fingerprint then, a copy is stored where only Face ID or your fingerprint can open it. It does not move to other phones (it is not in iCloud backups; even in an encrypted backup to a computer, it can only be restored to the same phone) |
| What the App needs to check your EthPay PIN and the number of wrong attempts, the URLs of nodes you registered in Settings (with API keys) | Your phone's secure storage |
| Account names and addresses, the record of account changes, your address book, tokens you added (with notes and websites), networks you added (with their node URLs, including any API key in a URL), your send history (the newest 300; of the last 24 hours, up to 2,000) and activity (up to 200 finished items), cached balances, security settings such as the amount that needs authentication, connected sites and how each site is checked, bookmarks and recent sites (20), site names and icons, token images and websites, scheduled and past notices from sites (up to 200, 30 days), fee history (31 days), the names of screen-reading apps you were already warned about (Android), and other settings | The App's database. Some, such as the address book, carry a mark that shows whether they have been tampered with |
| Browser cookies and data stored by sites | Stored by the App's browser |

- On iPhone, the App's database (the third row above) may be included in your phone's backups (iCloud or a computer). It is not included in Android's automatic backup (Google Drive). Your secret recovery phrase and private keys cannot be restored to another phone from a phone backup (for "Save to the cloud", see 3-6).
- **Deleting the App removes its database and browser data from your phone.** On iPhone, the contents of secure storage may remain after deletion; the first time you open a reinstalled App, it erases any leftover secret recovery phrase, private keys, node URLs you registered and so on.
- If you have not written down your secret recovery phrase, you will lose access to your funds. Write it down on paper before deleting the App.
- You can clear the history of notices from sites in Settings.

## 5. What the App uses your phone's features for

| Feature | Used for |
|---|---|
| Camera | To scan QR codes. Images are not saved. On iPhone, also when you choose to take a photo or video in a site's field for choosing a file (3-4) |
| Microphone (iPhone) | To record sound when you choose to take a video in a site's field for choosing a file (3-4). The App does not use it at any other time |
| Face ID, fingerprint, your phone's passcode | To unlock the App and to confirm payments, signatures and important changes (such as viewing your secret recovery phrase, saving it to the cloud, or changing a node). Your phone's OS handles face and fingerprint data and your phone's passcode; the App never receives them |
| Notifications | To tell you a transaction has finished, and to show notices at times requested by sites you allowed. bitcoinu.org (COINU) is allowed from the start; you can stop it in Settings at any time. Notifications are made on your phone; no notification server is used |
| Exact alarms (Android) | To show notices requested by sites on time |
| Clipboard | Read only when you tap "Paste". When you paste a secret recovery phrase or private key on the screen for importing a wallet or the screen for a connection API key, the App clears the clipboard at once |
| The list of accessibility apps (Android) | Read on your phone to warn you when an app that can read the screen is turned on, and to check with you before each payment. To avoid warning you again about the same app, the App keeps the names of apps it warned you about. Nothing is sent anywhere |
| Hiding other apps' overlays (Android) | To stop other apps from covering the PIN and payment confirmation screens to trick you |

The App does not use location. On Android, it does not use the microphone either.

## 6. Sharing with others, and handling outside Japan

We do not give personal information we receive to others without your consent, except:

- Where the law requires or allows it.

Messages you send us are received and stored on the service of Cloudflare, Inc., a company in the United States. They are stored in the Asia-Pacific region; the country is not fixed. Under its contract with us (Data Processing Addendum), Cloudflare handles them on our behalf and on our instructions. Our website (ethpay.dev) is also delivered by Cloudflare's service, and Cloudflare handles the information about visits to it (section 2) on its equipment around the world, including Japan. What you write in the form is turned into an email and delivered to us by Cloudflare's service. What Cloudflare handles for its own purposes is subject to its own privacy policy. For Turnstile, see Cloudflare's explanation (https://www.cloudflare.com/turnstile-privacy-policy/).

The connections in section 3 go directly from your phone to the other party; they are not us giving your information to anyone.

**Handling outside Japan**: We are a Japanese company, and we handle your information in Japan, under Japan's Act on the Protection of Personal Information. Messages to us may also be handled outside Japan by the service of Cloudflare, Inc. described above. Under the laws of Japan, the United States or the country where they are stored, courts or authorities there may require them to be disclosed. For people in Switzerland: Japan is not on the Swiss list of countries with adequate protection. Sending us a message is your own transmission to Japan. Cloudflare, Inc. states publicly that it complies with the Swiss-U.S. Data Privacy Framework.

## 7. How we keep information safe

For messages and other information we receive, we do the following.

- We have named a person responsible for personal information (section 1).
- Messages are kept where they can be read only after signing in, and only by the people we allow.
- We have checked which company's service stores messages to us, its contract with us and the region where they are stored, and describe them in section 6.

For the App:

- It is built so that we never hold your secret recovery phrase or private keys.
- We publish its source code, so that anyone can check what it does (https://github.com/ethgift/EthPay ).

## 8. How long we keep information

- Messages to us: deleted 3 years after the conversation ends, unless the law requires us to keep them.
- Records of visits to our website: we keep none. In Cloudflare's dashboard we can see at most the last 31 days.
- Information on your phone: until you delete the App, or until it passes the numbers or days in the table in section 4.
- Transactions sent to a blockchain: cannot be erased.

## 9. Requests to see, correct or delete your information

For information we hold about you (mainly your messages to us), you may ask us to tell you what we use it for, to show it to you (including giving you a copy), to correct, add to, delete or erase it, to stop using it, to stop giving it to others, and to show records of giving it to others. Where we use information with your consent, you may withdraw that consent at any time.

- Send requests by email to the contact address in section 1. You may also send them by post to the address in section 1.
- To make sure the request is from you, we may ask you to confirm, for example by writing from the same email address you used before.
- Time to answer: within 20 business days of receiving your request. If we need longer, we will tell you within that time why and when we expect to answer.
- Fee: free
- If we cannot do what you ask, we will tell you why. If you disagree, you may ask the same contact to reconsider (see also the United States in section 13).
- We will not treat you less favourably for making a request.
- We do not hold information that is only on your phone or recorded on a blockchain, so we cannot act on it. Information on your phone is removed when you delete the App.

## 10. Questions and complaints

Send questions and complaints about how we handle personal information to:

- EthGift Inc., ethpay@ethgift.cc

We are not a member of any Accredited Personal Information Protection Organization under Japanese law.

If you are not satisfied with our answer, you may also contact the authority that protects personal information where you live (Japan: Personal Information Protection Commission; Switzerland: Federal Data Protection and Information Commissioner (FDPIC); Canada: Office of the Privacy Commissioner of Canada (in Québec, the Commission d'accès à l'information); Hong Kong: Office of the Privacy Commissioner for Personal Data (PCPD); Singapore: Personal Data Protection Commission (PDPC); New Zealand: Office of the Privacy Commissioner; United States: the Attorney General of your state).

## 11. Children

The App is not designed for children. If you are under 18, get the consent of your parent or guardian before you use it (as our terms of use also say).

If your child has sent us information, for example in a message, you as the parent or guardian can also make the requests in section 9.

## 12. Changes to this policy

We may change this policy when laws or the App's features change. We will announce important changes on this page before they take effect, and in the App where possible. The date of the latest change is shown at the top of this page as "Last updated".

## 13. By country or region

### United States

- The categories of personal information we handle are those in the table in section 2 (your name, email address and message when you contact us; store statistics and reviews; your IP address and so on when you visit our website), used for the purposes in section 2. The categories of recipients are in section 6 (a company that stores messages and delivers our website for us). We do not sell personal information or use it for targeted advertising.
- How to make requests, and when we answer, is in section 9. **Texas residents**: if we decline your request, you may appeal by asking the same contact to reconsider, within 60 days of our answer. We will answer the appeal in writing, with our reasons, within 60 days. If we still decline, you may submit a complaint online to the Texas Attorney General (complaint page: https://www.texasattorneygeneral.gov/consumer-protection/file-consumer-complaint). Residents of other states may also ask the same contact to reconsider.
- **California (Do Not Track)**: we do not track you across other sites or apps, and the App contains no advertising or tracking components from other companies. We therefore do not change anything in response to a browser's Do Not Track signal. However, sites you open in the App's browser, and other companies on those sites (such as ad networks), may track you across sites with cookies and similar means, as in any browser (3-4).

### Canada

- The person responsible for personal information is named in section 1.
- Your information is handled in Japan and in the country named in section 6, and may be accessed by authorities there under that country's laws (section 6).
- Québec residents: your information is handled outside Québec (in Japan and in the country named in section 6).

### Switzerland

- The controller is EthGift Inc. (section 1). The purposes are in section 2; the recipients, and the countries where information is handled outside Switzerland, are in section 6.

### Hong Kong

- The purposes are in section 2 and the classes of recipients in section 6. Giving us information when you contact us is voluntary (section 2).
- Send requests to see or correct your information to the person responsible for personal information (the Representative Director) at the address or email address in section 1.

### Singapore

- The contact details of our Data Protection Officer are in section 1.

### New Zealand

- Our privacy officer is named in section 1. Some information, such as what we receive from the stores (section 2), comes to us from others rather than from you.

## 14. Language

This policy is written in Japanese and translated into English. If the two differ, the Japanese version prevails.

## 15. Trademarks

The App shows the name and logo of the stablecoin "JPYC" so that you can send and receive it.

- The App and our website are not an official service or content of JPYC Inc.
- "JPYC" is a stablecoin provided by JPYC Inc.
- JPYC and the JPYC logo are registered trademarks of JPYC Inc.

Other company and currency names and logos that appear in the App belong to their owners.
