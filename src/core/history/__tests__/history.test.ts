import { addSend, hasRecord, isSend, keptName, MAX_DAY_RECORDS, MAX_RECORDS, namesOf, parseHistory, parseSends, recentRecipients, recentSends, setStatus, type SendRecord } from '../history';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const A = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const B = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

const rec = (n: number, to: `0x${string}`, extra: Partial<SendRecord> = {}): SendRecord => ({
  hash: `0x${n.toString(16).padStart(64, '0')}`,
  network: 'ethereum',
  tokenId: 'ethereum:JPYC',
  from: ME,
  to,
  amount: '1000',
  at: n,
  status: 'confirmed',
  ...extra,
});

describe('send history', () => {
  it('drops the oldest past the most it keeps, but none of the last 24 hours (audit A4-L74: they are counted)', () => {
    const H = 3_600_000;
    const at = (h: number, wall = h) => ({ at: wall * H, stamp: { wall: wall * H, boot: 'b', ms: h * H } });
    // Two days ago: 200; within the day: 400, one a minute.
    let l: SendRecord[] = [];
    for (let i = 0; i < 200; i++) l = addSend(l, rec(i, A, at(0)));
    for (let i = 0; i < 400; i++) l = addSend(l, rec(1000 + i, A, at(48 + i / 60)));
    expect(l.length).toBe(400);
    expect(l.every((x) => x.at >= 48 * H)).toBe(true);
    // The phone's clock set two days on drops none of them; a day really gone by does.
    expect(addSend(l, rec(5000, A, at(55, 103))).length).toBe(401);
    expect(addSend(l, rec(5000, A, at(100))).length).toBe(MAX_RECORDS);
    // And there is an end to it.
    for (let i = 0; i < 1700; i++) l = addSend(l, rec(6000 + i, A, at(55)));
    expect(l.length).toBe(MAX_DAY_RECORDS);
  });

  it('keeps newest first, replaces by hash and updates status', () => {
    let l = addSend([], rec(1, A, { status: 'pending' }));
    l = addSend(l, rec(2, B));
    l = addSend(l, rec(1, A, { status: 'pending' }));
    expect(l.map((x) => x.at)).toEqual([1, 2]);
    l = setStatus(l, rec(1, A).hash, 'failed');
    // A send turned back stays listed (audit H3); one the app put another in the place of does not.
    expect(recentSends(l, ME, 'ethereum').map((x) => x.at)).toEqual([1, 2]);
    l = setStatus(l, rec(1, A).hash, 'replaced');
    expect(recentSends(l, ME, 'ethereum').map((x) => x.at)).toEqual([2]);
    expect(recentSends(l, ME, 'polygon')).toEqual([]);
  });

  it('reads the two newer states back, and lists the unsure and the turned back among recipients', () => {
    const l = [rec(3, A, { status: 'unsure' }), rec(2, B, { status: 'replaced' }), rec(1, B, { status: 'failed' })];
    expect(parseHistory(JSON.stringify(l)).map((x) => x.status)).toEqual(['unsure', 'replaced', 'failed']);
    expect(parseHistory(JSON.stringify([{ ...l[0], status: 'lost' }]))).toEqual([]);
    expect(recentRecipients(l, 'ethereum').map((x) => x.address)).toEqual([A, B]);
  });

  it('D134: a record found in a history changed outside the app (doubt) is no recent recipient; one sent since is', () => {
    const l = [rec(3, B, { doubt: true }), rec(2, A, { doubt: true })];
    expect(parseHistory(JSON.stringify(l)).every((x) => x.doubt === true)).toBe(true);
    expect(recentRecipients(l, 'ethereum')).toEqual([]);
    expect(recentRecipients([rec(4, A), ...l], 'ethereum').map((x) => x.address)).toEqual([A]);
  });

  it('lists distinct recent recipients', () => {
    const l = [rec(3, A), rec(2, B), rec(1, A)];
    expect(recentRecipients(l, 'ethereum').map((x) => x.address)).toEqual([A, B]);
  });

  it('keeps allowances given to sites, but not among the sends or the people sent to', () => {
    const allowed = rec(3, B, { kind: 'allowance' });
    const l = [allowed, rec(2, A)];
    expect(recentSends(l, ME, 'ethereum').map((x) => x.at)).toEqual([2]);
    expect(recentRecipients(l, 'ethereum').map((x) => x.address)).toEqual([A]);
    expect(parseHistory(JSON.stringify(l))).toEqual(l);
    expect(parseHistory(JSON.stringify([{ ...allowed, kind: 'gift' }]))).toEqual([]);
  });

  it('keeps sends made by a signature alone (audit H1), but not among the sends or the people sent to (D37)', () => {
    const signed = rec(3, B, { kind: 'signed', status: 'confirmed' });
    const l = [signed, rec(2, A)];
    expect(recentSends(l, ME, 'ethereum').map((x) => x.at)).toEqual([2]);
    expect(recentRecipients(l, 'ethereum').map((x) => x.address)).toEqual([A]);
    expect(parseHistory(JSON.stringify(l))).toEqual(l);
    expect(isSend(signed)).toBe(false);
    expect(isSend(rec(1, A))).toBe(true);
  });

  it('keeps the parts of one transaction apart, and reads back only whole part numbers (audit H2)', () => {
    const a = rec(3, A);
    const b = { ...rec(3, B), part: 1 };
    let l = addSend(addSend([], a), b);
    expect(l).toEqual([b, a]);
    expect(hasRecord(l, a.hash)).toBe(true);
    expect(hasRecord(l, a.hash, 1)).toBe(true);
    expect(hasRecord(l, a.hash, 2)).toBe(false);
    // The same part again replaces it.
    l = addSend(l, { ...b, amount: '9' });
    expect(l.filter((x) => x.part === 1)).toHaveLength(1);
    expect(parseHistory(JSON.stringify(l))).toEqual(l);
    for (const part of [-1, 1.5, '1', null]) expect(parseHistory(JSON.stringify([{ ...a, part }]))).toEqual([]);
  });

  it("reads back a site's mark (audit A2-L2, D126), and drops a record whose mark is anything else", () => {
    const site = rec(9, A, { fromSite: true });
    expect(parseHistory(JSON.stringify([site, rec(8, B)]))).toEqual([site, rec(8, B)]);
    for (const fromSite of [false, 'yes', 1, null]) expect(parseHistory(JSON.stringify([{ ...site, fromSite }]))).toEqual([]);
  });

  it('keeps who paid for a coupon (audit A4-I83); one that is no address is left out, not the record', () => {
    const coupon = rec(9, A, { fromSite: true, payer: B });
    expect(parseHistory(JSON.stringify([coupon]))).toEqual([coupon]);
    for (const payer of ['bob', 5, null]) expect(parseHistory(JSON.stringify([{ ...coupon, payer }]))).toEqual([rec(9, A, { fromSite: true })]);
  });

  it('keeps what an added token was called (audit A4-J200), cleaned; what is no name is left out, not the record', () => {
    const added = { id: `ethereum:${B.toLowerCase()}`, network: 'ethereum' as const, address: B as `0x${string}`, symbol: 'CAFE', decimals: 6 };
    expect(keptName(added)).toEqual({ named: { symbol: 'CAFE', decimals: 6 } });
    expect(keptName(added, true)).toEqual({ named: { symbol: 'CAFE', decimals: 6, claimed: true } });
    // The app's own list names its currencies, always.
    expect(keptName({ ...added, id: 'ethereum:JPYC' })).toEqual({});
    const row = rec(9, A, { tokenId: added.id, ...keptName(added) });
    const old = rec(8, A, { tokenId: added.id });
    expect(parseHistory(JSON.stringify([row, old]))).toEqual([row, old]);
    const back = (named: unknown) => parseHistory(JSON.stringify([{ ...row, named }]))[0];
    expect(back({ symbol: 'CA\u202EFE\u200B', decimals: 6 }).named).toEqual({ symbol: 'CAFE', decimals: 6 });
    for (const named of ['CAFE', null, { symbol: '', decimals: 6 }, { symbol: 'CAFE', decimals: 1.5 }, { symbol: 'CAFE', decimals: 400 }, { symbol: 5, decimals: 6 }]) expect(back(named)).toEqual({ ...row, named: undefined });
  });

  it('A4-J200: a row is shown by the list, else by what it kept; one never registered by what it called itself', () => {
    const named = { symbol: 'CAFE', decimals: 6 };
    expect(namesOf({ named }, { symbol: 'NOW', decimals: 18 })).toEqual({ symbol: 'NOW', decimals: 18 });
    expect(namesOf({ named }, undefined)).toEqual(named);
    expect(namesOf({ named: { ...named, claimed: true } }, undefined)).toEqual({ symbol: '自称「CAFE」', decimals: 6 });
    expect(namesOf({}, undefined)).toBeUndefined();
  });

  it('drops malformed saved records', () => {
    const good = rec(1, A);
    expect(parseHistory(JSON.stringify([good, { ...good, amount: '-1' }, { nope: 1 }]))).toEqual([good]);
    expect(parseHistory('{bad')).toEqual([]);
  });

  it('A4-J249: what is no text is dropped too, whatever it turns into; it never throws, as the app starts with this list', () => {
    const good = rec(1, A);
    // The value itself in a list, and an object that turns into nothing: a pattern takes the first, and throws at the second.
    const wrong = (v: unknown) => [[v], { toString: 'x' }, { a: 1 }, 5, true, null];
    for (const field of ['hash', 'from', 'to', 'amount', 'network', 'tokenId'] as const) for (const v of wrong(good[field])) expect(parseSends([{ ...good, [field]: v }, good])).toEqual([good]);
    const signed = { ...good, kind: 'signed' as const };
    for (const field of ['seq', 'deadline'] as const) for (const v of wrong('5')) expect(parseSends([{ ...signed, sponsored: { seq: '3', deadline: '1', [field]: v } }])).toEqual([signed]);
    for (const v of wrong('5')) expect(parseSends([{ ...signed, sponsored: { seq: '3', deadline: '1', block: v }, until: v, payer: v }])).toEqual([{ ...signed, sponsored: { seq: '3', deadline: '1' } }]);
  });
});

describe('D155: a 「手数料はお店」 signature keeps its number and deadline', () => {
  const base = { hash: `0x${'1'.repeat(64)}`, network: 'ethereum', tokenId: 't', from: `0x${'a'.repeat(40)}`, to: `0x${'b'.repeat(40)}`, amount: '5', at: 1, status: 'confirmed', kind: 'signed' };
  it('read back as written; anything else in its place is dropped, not the record', () => {
    expect(parseSends([{ ...base, sponsored: { seq: '3', deadline: '1800000600' } }])[0].sponsored).toEqual({ seq: '3', deadline: '1800000600' });
    expect(parseSends([{ ...base, sponsored: { seq: '3', deadline: '1', block: '24000000' } }])[0].sponsored).toEqual({ seq: '3', deadline: '1', block: '24000000' });
    expect(parseSends([{ ...base, sponsored: { seq: '3', deadline: '1', block: 5 } }])[0].sponsored).toEqual({ seq: '3', deadline: '1' });
    expect(parseSends([{ ...base, sponsored: { seq: '-1', deadline: '1' } }])[0].sponsored).toBeUndefined();
    expect(parseSends([{ ...base, sponsored: 'x' }])[0]).toMatchObject({ amount: '5' });
    // Until when a site may use a signature given to it (audit A4 C278).
    expect(parseSends([{ ...base, until: '1800000600' }])[0].until).toBe('1800000600');
    for (const until of ['x', '-1', 5]) expect(parseSends([{ ...base, until }])[0]).not.toHaveProperty('until');
    expect(parseSends([{ ...base, kind: undefined, until: '1800000600' }])[0]).not.toHaveProperty('until');
    expect(parseSends([{ ...base, kind: undefined, sponsored: { seq: '3', deadline: '1' } }])[0].sponsored).toBeUndefined();
  });
});
