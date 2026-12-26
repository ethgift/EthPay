/**
 * What scripts/token-list.mjs checks and says before it writes a new list of major tokens (audit A4-I33): a false row
 * that got into Trust Wallet's list must not go into the app without a word. Pure functions, tested in
 * src/core/tokens/__tests__/majorListCheck.a4i33.test.ts; a row is [address, ticker, name, decimals, ...].
 */

/** Two real tokens of one ticker that stay on the list both, by network: YLD (Yield, Yield App). A new one is added here. */
const SAME_TICKER = { ethereum: ['YLD'] };

/** The rows of one network that read the same by the app's own reading (readsAs: any case, look-alike letters, hidden ones). */
function sameReading(network, rows, readsAs) {
  const by = new Map();
  for (const row of rows) by.set(readsAs(row[1]), [...(by.get(readsAs(row[1])) ?? []), row]);
  const known = SAME_TICKER[network] ?? [];
  return [...by.values()].filter((same) => same.length > 1 && !same.every((row) => known.includes(row[1])));
}

/** What changed from the list before: the rows new and gone, and those whose ticker, name or decimals are not as before. */
function changes(before, after) {
  const was = new Map(before.map((r) => [r[0].toLowerCase(), r]));
  const is = new Map(after.map((r) => [r[0].toLowerCase(), r]));
  const said = (r) => `${r[1]} / ${r[2]} / ${r[3]}`;
  return {
    added: after.filter((r) => !was.has(r[0].toLowerCase())),
    gone: before.filter((r) => !is.has(r[0].toLowerCase())),
    renamed: after.flatMap((r) => {
      const old = was.get(r[0].toLowerCase());
      return old && said(old) !== said(r) ? [[old, r]] : [];
    }),
  };
}

/** Rows with a letter that is not plain (a Cyrillic С looks like C in the diff), with each such letter's code. */
function oddLetters(rows) {
  return rows.flatMap((r) => {
    const odd = [...new Set(Array.from(`${r[1]}${r[2]}`).filter((c) => !/[\x20-\x7e]/.test(c)))];
    return odd.length ? [{ row: r, odd: odd.map((c) => `${c} U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`) }] : [];
  });
}

/** One token, as a multiplier: 18 decimals. */
const ONE = 10n ** 18n;
/**
 * How many shares one token is, in digits, where that is more than a tenth from one; null where it is near one, or where the
 * token has no such number (the owner's decision D19 of 2026-12-24, audit A4-I34). `now` and `next`: its multiplier and
 * the one to come, null for none. Dividends put back into the share move it by a little each time: that much is let be.
 */
function sharesPerToken(now, next) {
  const far = [now, next].find((x) => x !== null && (x * 10n > ONE * 11n || x * 10n < ONE * 9n));
  return far === undefined ? null : String(Number((Number(far) / 1e18).toFixed(3)));
}

/**
 * The networks with tokens that stand for shares: which of their tokens, and what tells how many shares one is.
 *
 * Robinhood Chain: a share token keeps the number of tokens when its share is split. How many shares one is stands in its
 * uiMultiplier() alone (ERC-8056, a draft), and what it is to be next in newUIMultiplier(). Its names do not say which
 * tokens are shares: all are asked.
 *
 * Arbitrum: the xStocks count in shares already, in balanceOf() and transfer() (read on 2026-12-24). The wrapped ones do
 * not: one is as many of the plain ones as convertToAssets() says (ERC-4626). None had been wrapped by that day; one
 * wrapped before a split is worth more shares after it.
 *
 * The other networks' lists have no share token (read on 2026-12-24), and cannot be asked like this: some old tokens of
 * Ethereum use up all the gas on a function they do not have, and the answers of all the others are lost with it.
 */
const SHARES = {
  robinhood: { of: () => true, asked: [['uiMultiplier'], ['newUIMultiplier']] },
  arbitrum: { of: (t) => /^w.+x$/.test(t.symbol) && /^Wrapped /.test(t.name), asked: [['convertToAssets', [ONE]]] },
};

/** What to ask of which of a network's tokens: `functionName` with `args` of each `token`. */
function shareQuestions(id, tokens) {
  const { of, asked } = SHARES[id] ?? { of: () => false, asked: [] };
  return tokens.filter(of).flatMap((token) => asked.map(([functionName, args]) => ({ token, functionName, args })));
}

/**
 * What the answers to them say (null: there is no such number). `off`: by address, how many shares one of the token is,
 * where that is far from one. `silent`: those without such a number, to be read by who makes the list. Where most have
 * none, it is not the tokens that are read wrongly: that stops the list.
 */
function readShares(id, questions, answers) {
  const by = new Map(questions.map(({ token }) => [token, []]));
  questions.forEach(({ token }, i) => by.get(token).push(answers[i]));
  const silent = [...by].filter(([, said]) => said[0] === null).map(([t]) => t.symbol);
  if (silent.length * 2 > by.size) throw new Error(`${id}: ${silent.length} of ${by.size} tokens did not say how many shares one is`);
  const off = new Map([...by].flatMap(([t, [now, next = null]]) => (sharesPerToken(now, next) ? [[t.address, sharesPerToken(now, next)]] : [])));
  return { off, silent };
}

/** The lines to read before the list is taken, and what stops it. `max`: the most rows the app reads of a network. */
function review(network, before, after, { readsAs, max }) {
  const { added, gone, renamed } = changes(before, after);
  const line = (r) => `${r[1]} (${r[2]}) ${r[0]}`;
  const lines = [
    ...added.map((r) => `new: ${line(r)}`),
    ...gone.map((r) => `gone: ${line(r)}`),
    ...renamed.map(([old, r]) => `changed: ${old[1]} / ${old[2]} / ${old[3]} is now ${r[1]} / ${r[2]} / ${r[3]} ${r[0]}`),
    ...oddLetters(after).map(({ row, odd }) => `letters that are not plain: ${line(row)}: ${odd.join(', ')}`),
  ];
  const stops = [
    ...sameReading(network, after, readsAs).map((same) => `these read the same: ${same.map(line).join(' | ')}`),
    ...(after.length > max ? [`${after.length} rows, more than the ${max} the app reads`] : []),
  ];
  return { lines, stops };
}

module.exports = { SAME_TICKER, sameReading, changes, oddLetters, review, sharesPerToken, shareQuestions, readShares };
