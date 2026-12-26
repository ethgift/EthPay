import type { Account } from '@/core/accounts/accounts';
import { midAddress } from '@/core/accounts/addressText';
import { siteName } from '@/core/browser/siteUrl';
import type { Contact } from '@/core/contacts/contacts';
import { withoutHiddenCharacters } from '@/core/extensions/recipe';
import { majorContracts } from '@/core/tokens/majorList';
import type { Token, TokenExtras } from '@/core/tokens/registry';
import { t } from '@/i18n';

/** A name as a sentence says it: nothing in it that breaks the line or turns the text round. */
const said = (name: string) => withoutHiddenCharacters(name).trim();

/** A name its maker chose, without what would end the quotation or the sentence it stands in (C290). */
const quoted = (name: string) => said(name).replace(/[「」『』｢｣“”„«»"。｡]/g, '').trim() || '?';

/** Who, by what is saved now: a change can give another name in the same save, typed by whoever prepared it (audit A4-L37). */
const who = (x: { name: string; address: string }) => ({ name: said(x.name), address: midAddress(x.address) });

/** A new name, said with whose it is; without one it is only the icon or the colour. */
const lookEdit = (now: { name: string; address: string }, name?: string) =>
  name !== undefined && name.trim() !== now.name
    ? t('名前を「{to}」に変えます。いまの名前は「{name}」（{address}）です。', { ...who(now), to: said(name) })
    : t('「{name}」（{address}）のアイコンや色を変えます。', who(now));

/**
 * The one sentence under 「パスワード認証」 for each protected change (authGate). Short, and only what is done.
 *
 * A change is said with its new content, and with what matters most first (audit A4-L37): it may have been prepared by
 * somebody who held the open phone, the sheet it was made in has gone by then, and the phone's own fingerprint prompt
 * may cut the end of the line. A second thing changed in the same save is a second sentence.
 */
export const authPrompts = {
  rpcSet: (network: string, host: string) => t('{network} の接続先を {host} にします。', { network, host }),
  rpcRemove: (network: string) => t('{network} の接続先を標準にもどします。', { network }),
  /** Its number and where it is asked come first: the name is only what was typed (C290). */
  networkAdd: (n: { name: string; chainId: number; rpc: string }) =>
    t('チェーンID {id}、接続先 {host} のネットワーク「{name}」を追加します。', { id: n.chainId, host: siteName(n.rpc) || n.rpc, name: quoted(n.name) }),
  networkRemove: (name: string) => t('ネットワーク「{name}」を消します。', { name }),
  autoLock: (label: string) => t('自動ロックを{label}にします。', { label }),
  get walletImport() {
    return t('ウォレットを読み込みます。');
  },
  get walletListAgain() {
    return t('一覧にないウォレットを、一覧に戻します。');
  },
  get walletCreate() {
    return t('新しいウォレットを作ります。');
  },
  /** An own address's name, icon or colour (audit R2-M3). `next`: only what changes. */
  accountEdit: (now: Pick<Account, 'name' | 'address'>, next: { name?: string }) => lookEdit(now, next.name),
  /** An address-book entry (7-10) as it is saved now, and what it becomes. */
  contactEdit: (now: Pick<Contact, 'name' | 'address' | 'trusted'>, next: Pick<Contact, 'name' | 'trusted'>) => {
    const to = said(next.name);
    const renamed = next.name.trim() !== now.name;
    if (next.trusted && !now.trusted) {
      const free = t('認証なしOKにします。「{name}」（{address}）へ、いくらでも確かめずに送れます。', who(now));
      return renamed ? free + t('名前も「{to}」に変えます。', { to }) : free;
    }
    if (next.trusted === now.trusted) return lookEdit(now, next.name);
    return renamed ? lookEdit(now, next.name) + t('「認証なしOK」も外します。') : t('「{name}」（{address}）の「認証なしOK」を外します。', who(now));
  },
  contactRemove: (c: Pick<Contact, 'name' | 'address'>) => t('アドレス帳から「{name}」（{address}）を消します。', who(c)),
  /** 送金認証の設定 (7-11): `amount` as it is shown, or null for 0. */
  limitSet: (symbol: string, amount: string | null) =>
    amount === null
      ? t('{symbol} を送る時は、毎回たしかめるようにします。', { symbol })
      : t('{amount} {symbol} まで、認証なしで送れるようにします（24時間の合計）。', { amount, symbol }),
  /**
   * A token added (7-8): one that is not on the list of major tokens by its address too, as its symbol is its maker's
   * word (C290), with the domain of its URL, and with the amount set for it (`amount` as it is shown, or null for 0).
   */
  tokenAdd: (token: Pick<Token, 'network' | 'address' | 'symbol' | 'url'>, amount: string | null) => {
    const { address, url } = token;
    const symbol = quoted(token.symbol);
    const free = amount === null ? null : authPrompts.limitSet(symbol, amount);
    if (!address || majorContracts(token.network).has(address.toLowerCase())) return free || t('{symbol} を追加します。', { symbol });
    // A line each: what is added, where its URL leads, what the amount does.
    const what = t('一覧にないトークン「{symbol}」（{address}）を追加します。', { symbol, address: midAddress(address) });
    return [what, url && t('URL は {host} です。', { host: siteName(url) || url }), free].filter(Boolean).join('\n');
  },
  siteAuth: (label: string) => t('サイトの承認を「{label}」にします。', { label }),
  /** A token's URL or note (D137, audit A2-L41), as they would be kept. The URL by the domain it goes to, as the browser names a site. */
  tokenNote: (now: TokenExtras & { symbol: string }, next: TokenExtras) => {
    const { symbol } = now;
    const memo = next.memo !== now.memo;
    if (next.url === now.url) return t('{symbol} のメモを変えます。', { symbol });
    const url = next.url ? t('{symbol} の URL を {host} にします。', { symbol, host: siteName(next.url) || next.url }) : t('{symbol} の URL を消します。', { symbol });
    return memo ? url + t('メモも変えます。') : url;
  },
  /** At the change of the passcode, when the visit's confirmation does not count (settings/pin); D163, audit A3-L5. */
  get pinChange() {
    return t('パスコードを変えます。');
  },
  /** The phone's own prompt, before the app's passcode takes its place (settings/passcode). */
  get passcodeOn() {
    return t('アプリ専用のパスコードを設定します。');
  },
  /** Before the phone's own lock takes its place, when the visit's confirmation does not count (settings/passcode-way). */
  get passcodeOff() {
    return t('アプリ専用のパスコードをやめます。');
  },
  /** The way into settings/passcode-way. Nothing is changed by it. */
  get passcodeOpen() {
    return t('パスコードを変える画面を開きます。');
  },
  get txFaster() {
    return t('この取引を、手数料を上げて送り直します。');
  },
  /** While the strict guard is on (D105): a cancel asks too. Not a high one: the PIN may answer it. */
  get txCancel() {
    return t('この取引をキャンセルします。');
  },
  /** `gone`: what is erased from the phone with it, said first (C337). */
  accountRemove: (a: Pick<Account, 'name' | 'address'>, gone: 'words' | 'key' | null) => {
    const at = { name: a.name, address: midAddress(a.address) };
    if (gone === 'words') return t('ひみつの言葉も、この電話から消します。「{name}」（{address}）を使うのをやめます。', at);
    if (gone === 'key') return t('読み込んだ鍵も、この電話から消します。「{name}」（{address}）を使うのをやめます。', at);
    return t('「{name}」（{address}）を使うのをやめます。', at);
  },
  /** An address the vault did not give is made again from the stored secret words or key (audit L31). */
  accountRepair: (a: Pick<Account, 'name'>) => t('「{name}」のアドレスを、保管しているひみつの言葉や鍵から作り直します。', { name: a.name }),
};
