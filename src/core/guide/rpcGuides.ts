import type { ImageSourcePropType } from 'react-native';

import { msg } from '@/i18n';

/**
 * Step-by-step guides for getting your own RPC URL (docs/SCREENS.md 3-2): read in EthPay, done in the phone's own
 * browser (the owner, 2026-12-26: signing up by mail inside the app was far more work than with Google).
 * Only the copy in the app is used: nothing is fetched from ethpay.dev, the pages opened included
 * (audit R2-L4, D74; a signed file can be added when one is needed).
 *
 * Alchemy and Ankr: the two the owner signed up at on a phone, all the way to the URL. Infura's guide was taken out the
 * same day, since that could not be done there; a key or URL of it somebody has already is taken as before (rpcUrl, rpcHosts).
 *
 * The pictures (assets/guide) are cut from the providers' own pages as they were on 2026-12-26, from the owner's own
 * way through them, with nobody's name, mail or key in them. A step without a picture is shown with its words alone;
 * none is ever drawn from a guess. The sites come dark or light as the phone is: a place on them is never told by its colour.
 */

/** A step of a guide whose words are read over the page (GuideBrowser: the AI key's, development builds only). */
export type GuideStep = { title: string; text: string };

/** A frame on a picture: left, top, width and height, each a part (0 to 1) of the picture's own. */
export type GuideMark = readonly [x: number, y: number, w: number, h: number];
/**
 * `width` and `height`: the file's, in pixels. Of several marks the first is ①, the second ②; one alone has no number.
 * `aside`: a few quiet grey words on the picture, and the free place there they stand in; no frame, which would draw
 * the eye to what is not to be pressed (the owner, 2026-12-26).
 * `byNetwork`: where the one frame stands instead with that network in use, on a list of networks.
 */
export type GuidePicture = { source: ImageSourcePropType; width: number; height: number; marks: readonly GuideMark[]; aside?: { text: string; at: GuideMark }; byNetwork?: Partial<Record<string, GuideMark>> };
export type RpcGuideStep = {
  /** {name} is the provider's, {network} the name of the network in use. */
  title: string;
  /** With a picture: what to do at each of its marks, in order. Left out where the title says it. */
  points?: readonly string[];
  picture?: GuidePicture;
  /** Read first with another network than Ethereum in use: {network} is its name. */
  otherNetwork?: string;
  /** Each a paragraph: what to do, or a word beside the points. */
  text?: readonly string[];
  /** The step's own button, at the end of its card: the provider's site in the phone's browser, or 7-6 to paste. */
  button?: 'open' | 'paste';
};
/** `url`: the provider's page for signing up, opened in the phone's browser. Another provider: its `id` here, and its guide below. */
export type RpcGuide = { id: 'alchemy' | 'ankr'; name: string; url: string; steps: readonly RpcGuideStep[] };

const BY_MAIL = msg('メールアドレスでも登録できます。その時は、届いたメールのリンクを押して終えます。');
/** The first step and the last hold the two buttons (the owner, 2026-12-26). ② is drawn as the steps' own numbers are. */
const OPEN: RpcGuideStep = {
  title: msg('{name} を開く'),
  text: [msg('開いたページで②以下の手順を実行してください。')],
  button: 'open',
};
const PASTE: RpcGuideStep = {
  title: msg('EthPay に貼り付ける'),
  text: [msg('コピーしたものを貼り付けると、つながるか自動で確かめます。')],
  button: 'paste',
};

export const RPC_GUIDES: readonly RpcGuide[] = [
  {
    id: 'alchemy',
    name: 'Alchemy',
    url: 'https://dashboard.alchemy.com/signup',
    steps: [
      OPEN,
      {
        title: msg('アカウントを作る'),
        points: [msg('Google のアカウントがあれば、「Continue with Google」を押すのがいちばん早いです。')],
        picture: { source: require('../../../assets/guide/alchemy-signup.webp'), width: 714, height: 305, marks: [[0.06, 0.357, 0.88, 0.321]] },
        text: [BY_MAIL],
      },
      {
        title: msg('作るアプリの種類を選ぶ'),
        points: [msg('「pick one」を押します。'), msg('「wallet app」を選びます。')],
        picture: { source: require('../../../assets/guide/alchemy-wallet-app.webp'), width: 650, height: 600, marks: [[0.437, 0.043, 0.426, 0.177], [0.395, 0.817, 0.509, 0.15]] },
      },
      { title: msg('「Get my API key」を押す'), picture: { source: require('../../../assets/guide/alchemy-get-key.webp'), width: 650, height: 410, marks: [[0.185, 0.707, 0.631, 0.239]] } },
      {
        // The easiest place to go wrong: the plan that costs money is what comes first, with the larger button. Only the
        // free one is framed; under the other, the owner's words in grey (2026-12-26).
        title: msg('無料のプランを選ぶ'),
        points: [msg('Free の「Start on Free」を押します。')],
        picture: { source: require('../../../assets/guide/alchemy-free.webp'), width: 710, height: 678, marks: [[0.075, 0.835, 0.851, 0.127]], aside: { text: msg('こっちは押さないで！'), at: [0.09, 0.182, 0.82, 0.07] } },
      },
      {
        title: msg('URL をコピーする'),
        otherNetwork: msg('いま EthPay で使っているのは {network} です。先に、下の一覧で {network} を選びます。'),
        points: [msg('「API key」ではなく、その下の「Endpoint」の「Copy」を押します。')],
        picture: { source: require('../../../assets/guide/alchemy-copy.webp'), width: 710, height: 745, marks: [[0.694, 0.369, 0.248, 0.099]] },
      },
      PASTE,
    ],
  },
  {
    id: 'ankr',
    name: 'Ankr',
    url: 'https://www.ankr.com/rpc/',
    steps: [
      OPEN,
      {
        title: msg('アカウントを作る'),
        points: [msg('右上の「Sign in」を押し、「Google」を選びます。')],
        picture: { source: require('../../../assets/guide/ankr-signin.webp'), width: 718, height: 326, marks: [[0.028, 0.325, 0.461, 0.319]] },
        // Ticked from the start there, under what the picture shows.
        text: [msg('そのページの下にある「I agree to receive marketing updates from Ankr.」は宣伝メールの同意です。チェックは外してかまいません。')],
      },
      {
        title: msg('「Done」を押す'),
        picture: { source: require('../../../assets/guide/ankr-done.webp'), width: 618, height: 338, marks: [[0.039, 0.695, 0.922, 0.225]] },
        text: [msg('無料のプラン（Freemium）で始まります。')],
      },
      {
        // What stands above it there sells the paid plan: left out of the picture, so that nothing has to be said of it.
        title: msg('「Node API」を開く'),
        points: [msg('下へスクロールして、「Node API」の「>」を押します。')],
        picture: { source: require('../../../assets/guide/ankr-node-api.webp'), width: 722, height: 368, marks: [[0.831, 0.122, 0.111, 0.217]] },
      },
      {
        title: msg('一覧から {network} を選ぶ'),
        picture: {
          source: require('../../../assets/guide/ankr-network.webp'),
          width: 722,
          height: 602,
          marks: [[0.011, 0.013, 0.978, 0.219]],
          byNetwork: { base: [0.011, 0.266, 0.978, 0.219], polygon: [0.011, 0.771, 0.978, 0.219] },
        },
      },
      { title: msg('「Copy endpoint」を押す'), picture: { source: require('../../../assets/guide/ankr-endpoint.webp'), width: 654, height: 410, marks: [[0.067, 0.61, 0.865, 0.185]] } },
      {
        // The URL, never the key alone: 64 hex characters look like a private key, and are not taken (7-6).
        title: msg('URL をコピーする'),
        points: [msg('「HTTPS Endpoint」の欄の右にある、コピーの印を押します。')],
        picture: { source: require('../../../assets/guide/ankr-copy.webp'), width: 590, height: 370, marks: [[0.82, 0.211, 0.122, 0.184]] },
      },
      PASTE,
    ],
  },
];

/** Where a guide is read: an address of its own for each, gone back to after the app's lock (app/_layout). */
export const rpcStepsPath = (id: RpcGuide['id']) => `/settings/rpc-steps/${id}` as const;
/** The same, after the lock: it opens where it was being read, not at its top. */
export const rpcStepsAgain = (id: RpcGuide['id']) => `${rpcStepsPath(id)}?again=1` as const;
