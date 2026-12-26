import { encodeFunctionData, erc20Abi, keccak256, type Address, type Hex } from 'viem';

import { MAY_ARRIVE_MS } from '@/core/sponsored/payment';

import { addTx, afterRestart, bumpFee, callWhat, cancelsOf, endTx, finished, freeNonce, functionName, inProgress, isCancel, MAX_FINISHED, nextToSend, outWithNumber, parseActivity, patchTx, paymentOf, type TxRecord } from '../activity';

const A = '0x00000000000000000000000000000000000000Aa' as Address;
const B = '0x00000000000000000000000000000000000000bB' as Address;
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;

let seq = 0;
const tx = (p: Partial<TxRecord>): TxRecord => ({ id: `t${++seq}`, network: 'ethereum', from: A, fn: 'approve', site: 'example.org', at: seq, state: 'waiting', hashes: [], ...p });

describe('activity: the list of transactions', () => {
  it('lists the ones sent first, by their number, then the ones waiting, oldest first', () => {
    const w2 = tx({ at: 40 });
    const w1 = tx({ at: 30 });
    const s2 = tx({ state: 'sent', nonce: 8, hashes: [hash(2)], at: 20 });
    const s1 = tx({ state: 'sent', nonce: 7, hashes: [hash(1)], at: 25 });
    const other = tx({ from: B, state: 'sent', nonce: 1, hashes: [hash(3)] });
    const done = tx({ state: 'done', nonce: 6, hashes: [hash(4)] });
    const list = [w2, w1, s2, s1, other, done];
    expect(inProgress(list, A, 'ethereum').map((x) => x.id)).toEqual([s1.id, s2.id, w1.id, w2.id]);
    expect(inProgress(list, A, 'polygon')).toEqual([]);
    expect(finished(list, A, 'ethereum').map((x) => x.id)).toEqual([done.id]);
  });

  it('gives a waiting one its turn only when nothing of that account is on its way', () => {
    const sent = tx({ state: 'sent', nonce: 3, hashes: [hash(1)] });
    const first = tx({ at: 100 });
    const second = tx({ at: 200 });
    const elsewhere = tx({ from: B, at: 300 });
    const list = [second, first, sent, elsewhere];
    // A has one out: its waiting ones stay. B has none out: its one goes.
    expect(nextToSend(list).map((x) => x.id)).toEqual([elsewhere.id]);
    const after = endTx(list, sent.id, 'done', hash(1));
    // One at a time: only the oldest of A's.
    expect(nextToSend(after).map((x) => x.id)).toEqual([first.id, elsewhere.id]);
    // The same account on another network does not hold it back.
    expect(nextToSend([tx({ network: 'polygon', state: 'sent', nonce: 1, hashes: [hash(9)] }), first]).map((x) => x.id)).toEqual([first.id]);
  });

  it('keeps the order two came in when they were approved in the same moment', () => {
    const first = tx({ at: 500 });
    const second = tx({ at: 500 });
    // Newest first, as the list is kept.
    const list = [second, first];
    expect(nextToSend(list).map((x) => x.id)).toEqual([first.id]);
    expect(inProgress(list, A, 'ethereum').map((x) => x.id)).toEqual([first.id, second.id]);
  });

  it('drops what was kept for sending again once a transaction is over', () => {
    const sent = tx({ state: 'sent', nonce: 3, hashes: [hash(1)], call: { to: B, value: '0', data: '0x1234' }, fee: { gas: '21000', maxFeePerGas: '10', maxPriorityFeePerGas: '1' } });
    const [ended] = endTx([sent], sent.id, 'done', hash(1));
    expect(ended).toEqual({ ...sent, state: 'done', mined: hash(1), call: undefined, fee: undefined });
    expect('call' in ended).toBe(false);
  });

  it('keeps what a register\'s payment pays only while its money may still come (audit A4-J185, A4-J186)', () => {
    const pays = { payer: B, token: A, amount: '450' };
    const sent = tx({ state: 'sent', nonce: 3, hashes: [hash(1)], kind: 'shop', pays });
    expect(endTx([sent], sent.id, 'lost')[0]).toEqual({ ...sent, state: 'lost' });
    expect(endTx([{ ...sent, oneSaid: true }], sent.id, 'cancelled', hash(1))[0].pays).toEqual(pays);
    for (const over of ['failed', 'cancelled'] as const) expect(endTx([sent], sent.id, over, hash(1))[0]).not.toHaveProperty('pays');
  });

  it('and once it went through, no longer than it could have come (audit A4-J218)', () => {
    const pays = { payer: B, token: A, amount: '450' };
    const at = Date.now();
    const sent = tx({ state: 'sent', nonce: 3, hashes: [hash(1)], kind: 'shop', pays, at });
    const next = tx({ state: 'sent', nonce: 4, hashes: [hash(2)] });
    const done = endTx([sent, next], sent.id, 'done', hash(1));
    expect(done[0]).toEqual({ ...sent, state: 'done', mined: hash(1) });
    const paid = (l: TxRecord[]) => l.find((x) => x.id === sent.id)?.pays;
    const all = () => [parseActivity(JSON.stringify(done)), addTx(done, tx({})), endTx(done, next.id, 'done', hash(2))].map(paid);
    expect(all()).toEqual([pays, pays, pays]);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(at + MAY_ARRIVE_MS + 1);
    try {
      expect(all()).toEqual([undefined, undefined, undefined]);
      // One the list gave up is not.
      expect(paid(parseActivity(JSON.stringify(endTx([sent], sent.id, 'lost'))))).toEqual(pays);
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps every unfinished one, and only so many finished ones', () => {
    let list: TxRecord[] = [tx({ state: 'waiting', at: 1 })];
    for (let i = 0; i < MAX_FINISHED + 5; i++) list = addTx(list, tx({ state: 'done', hashes: [hash(i + 1)] }));
    expect(list.filter((x) => x.state === 'done')).toHaveLength(MAX_FINISHED);
    expect(list.filter((x) => x.state === 'waiting')).toHaveLength(1);
  });

  it('does not send a waiting one after the app was closed, and goes on looking for one that was sent', () => {
    const waiting = tx({ call: { to: B, value: '1' } });
    const sent = tx({ state: 'sent', nonce: 1, hashes: [hash(1)] });
    const list = afterRestart([waiting, sent]);
    expect(list.map((x) => x.state)).toEqual(['lost', 'sent']);
    expect(list[0].call).toBeUndefined();
    expect(nextToSend(list)).toEqual([]);
  });

  it('patches one record', () => {
    const a = tx({});
    const b = tx({});
    expect(patchTx([a, b], b.id, { state: 'sent', nonce: 4, hashes: [hash(1)] })).toEqual([a, { ...b, state: 'sent', nonce: 4, hashes: [hash(1)] }]);
  });
});

describe('activity: a fee that can take the place of the one before', () => {
  const old = { gas: '50000', maxFeePerGas: '1000', maxPriorityFeePerGas: '100' };

  it('adds at least an eighth to both parts when the price has not moved', () => {
    const f = bumpFee(old, { maxFeePerGas: 900n, maxPriorityFeePerGas: 50n });
    expect(f.maxFeePerGas).toBe(1125n);
    expect(f.maxPriorityFeePerGas).toBe(113n);
    expect(f.gas).toBe(50000n);
    expect(f.maxFee).toBe(50000n * 1125n);
  });

  it("takes the network's price when that is higher still", () => {
    const f = bumpFee(old, { maxFeePerGas: 5000n, maxPriorityFeePerGas: 400n });
    expect(f.maxFeePerGas).toBe(5000n);
    expect(f.maxPriorityFeePerGas).toBe(400n);
  });

  it('never asks for a tip above the whole fee, and takes the gas of a cancel', () => {
    const f = bumpFee({ gas: '90000', maxFeePerGas: '100', maxPriorityFeePerGas: '100' }, { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }, 21000n);
    expect(f.maxFeePerGas >= f.maxPriorityFeePerGas).toBe(true);
    expect(f.gas).toBe(21000n);
  });
});

describe('activity: the name of a call', () => {
  it('names what the wallet reads', () => {
    expect(functionName({ kind: 'send-native', to: B, value: 1n })).toBe('送金');
    expect(functionName({ kind: 'send-token', token: B, to: A, amount: 1n })).toBe('transfer');
    expect(functionName({ kind: 'approve', token: B, spender: A, amount: 1n, unlimited: false })).toBe('approve');
    expect(functionName({ kind: 'approve', token: B, spender: A, amount: 1n, unlimited: false, increase: true })).toBe('increaseAllowance');
    expect(functionName({ kind: 'approve-all', collection: B, operator: A, approved: true })).toBe('setApprovalForAll');
  });

  it('names a few common calls by their first four bytes, and shows the bytes of the rest', () => {
    expect(functionName({ kind: 'contract-call', to: B, value: 0n, selector: '0xa694fc3a' })).toBe('stake');
    expect(functionName({ kind: 'contract-call', to: B, value: 0n, selector: '0x4E71D92D' })).toBe('claim');
    expect(functionName({ kind: 'contract-call', to: B, value: 0n, selector: '0x12345678' })).toBe('0x12345678');
    expect(functionName(undefined)).toBe('不明');
  });
});

describe('activity: reading the saved list', () => {
  const good: TxRecord = { id: 'a', network: 'ethereum', from: A, fn: 'approve', site: 'example.org', at: 5, state: 'sent', nonce: 2, hashes: [hash(1), hash(2)], cancelHash: hash(2), call: { to: B, value: '0', data: '0xabcd' }, fee: { gas: '1', maxFeePerGas: '2', maxPriorityFeePerGas: '3' } };

  it('reads back what was written', () => {
    expect(parseActivity(JSON.stringify([good]))).toEqual([good]);
    expect(parseActivity(JSON.stringify([{ ...good, site: null, state: 'done', mined: hash(1) }]))[0]).toMatchObject({ site: null, mined: hash(1) });
  });

  it('drops what is malformed', () => {
    expect(parseActivity(null)).toEqual([]);
    expect(parseActivity('{')).toEqual([]);
    expect(parseActivity('{"a":1}')).toEqual([]);
    const bad = [
      { ...good, from: '0x12' },
      { ...good, state: 'nope' },
      { ...good, hashes: ['0x1'] },
      { ...good, hashes: [] },
      { ...good, nonce: undefined },
      { ...good, site: 4 },
      null,
      7,
    ];
    expect(parseActivity(JSON.stringify(bad))).toEqual([]);
    // A part that is wrong is left out without losing the record.
    const part = parseActivity(JSON.stringify([{ ...good, call: { to: 'x', value: '0' }, fee: { gas: 'a' }, cancelHash: hash(9), mined: hash(9) }]))[0];
    expect(part.call).toBeUndefined();
    expect(part.fee).toBeUndefined();
    expect(part.cancelHash).toBeUndefined();
    expect(part.mined).toBeUndefined();
  });

  it('keeps the kind, how its sending went, and only bytes that are the bytes of one of its hashes (audit M10)', () => {
    const raw = '0x02f86b0180' as Hex;
    const rawHash = keccak256(raw);
    const out = { ...good, hashes: [rawHash, hash(2)], cancelHash: undefined, kind: 'send', delivery: 'unknown', raws: { [rawHash]: raw } };
    expect(parseActivity(JSON.stringify([out]))[0]).toMatchObject({ kind: 'send', delivery: 'unknown', raws: { [rawHash]: raw } });
    // Bytes under another of its hashes, under a hash it does not have, or that are not hex, are left out.
    const wrong = parseActivity(JSON.stringify([{ ...out, raws: { [hash(2)]: raw, [hash(9)]: raw, [rawHash]: 'zz' } }]))[0];
    expect(wrong.raws).toBeUndefined();
    expect(parseActivity(JSON.stringify([{ ...out, kind: 'nope', delivery: 'maybe' }]))[0]).not.toHaveProperty('kind');
    // Only one that is out is still being delivered, and only one that is out keeps bytes to send.
    const over = parseActivity(JSON.stringify([{ ...out, state: 'done', mined: rawHash }]))[0];
    expect(over).not.toHaveProperty('delivery');
    expect(over).not.toHaveProperty('raws');
  });

  it('reads a record saved before kinds and bytes were kept as it was', () => {
    expect(parseActivity(JSON.stringify([good]))[0]).toEqual(good);
  });

  it('keeps what a register\'s payment pays, only whole and only of such a one; a record without it stays valid (audit A4-J185)', () => {
    const paid = { ...good, kind: 'shop' as const, pays: { payer: B, token: A, amount: '450' } };
    expect(parseActivity(JSON.stringify([paid]))).toEqual([paid]);
    expect(paymentOf(paid)).toEqual({ payer: B, token: A, amount: 450n });
    expect(paymentOf(good)).toBeNull();
    const { pays, ...rest } = paid;
    for (const bad of [{ ...pays, amount: '0' }, { ...pays, amount: '-1' }, { ...pays, amount: 450 }, { ...pays, amount: (2n ** 256n).toString() }, { ...pays, amount: '9'.repeat(79) }, { ...pays, payer: 'x' }, { ...pays, token: undefined }, 'x', null]) {
      expect(parseActivity(JSON.stringify([{ ...paid, pays: bad }]))).toEqual([rest]);
    }
    expect(parseActivity(JSON.stringify([{ ...paid, kind: 'send' }]))[0]).not.toHaveProperty('pays');
  });

  it('keeps every cancel that is one of its hashes, not only the newest (audit A2-L63)', () => {
    const twice = { ...good, hashes: [hash(1), hash(2), hash(3)], cancelHash: hash(3), cancels: [hash(2), hash(3)] };
    expect(parseActivity(JSON.stringify([twice]))[0]).toEqual(twice);
    // One that is not among its hashes, or not a hash, is left out.
    expect(parseActivity(JSON.stringify([{ ...twice, cancels: [hash(9), 'x', hash(2), 7] }]))[0].cancels).toEqual([hash(2)]);
    expect(parseActivity(JSON.stringify([{ ...twice, cancels: 'x' }]))[0]).not.toHaveProperty('cancels');
  });
});

describe('activity: the cancels of a record (audit A2-L63)', () => {
  it('tells each of them, the newest last, also of a record saved with the newest only', () => {
    const twice = { cancelHash: hash(3), cancels: [hash(2), hash(3)] };
    expect(cancelsOf(twice)).toEqual([hash(2), hash(3)]);
    expect([hash(1), hash(2), hash(3)].map((h) => isCancel(twice, h))).toEqual([false, true, true]);
    expect(cancelsOf({ cancelHash: hash(3) })).toEqual([hash(3)]);
    expect(isCancel({ cancelHash: hash(3) }, hash(2))).toBe(false);
    expect(cancelsOf({})).toEqual([]);
    expect(isCancel({}, hash(1))).toBe(false);
  });
});

describe('activity: the numbers held by what is out (docs/security/fixes/clock-send.md §4)', () => {
  it('lists the ones of one account and network that are out with a number', () => {
    const a = tx({ state: 'sent', nonce: 7, hashes: [hash(1)] });
    const list = [a, tx({ state: 'waiting' }), tx({ state: 'done', nonce: 6, hashes: [hash(2)] }), tx({ from: B, state: 'sent', nonce: 7, hashes: [hash(3)] }), tx({ network: 'base', state: 'sent', nonce: 7, hashes: [hash(4)] })];
    expect(outWithNumber(list, A, 'ethereum')).toEqual([a]);
  });

  it('hands out the first number at or after the chain\'s count that none of them holds', () => {
    expect(freeNonce(7, [])).toBe(7);
    expect(freeNonce(7, [7, 8])).toBe(9);
    // One turned away left a gap: it is filled first.
    expect(freeNonce(7, [8])).toBe(7);
    // Numbers below the chain's count are used up already.
    expect(freeNonce(9, [7, 8])).toBe(9);
  });
});

describe('callWhat: what a kept call does, before it is signed again (audit L30)', () => {
  const TO = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as const;
  const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29' as const;
  const ODD = '0x00000000000000000000000000000000000000cc' as const;
  const transfer = (amount: bigint) => encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [TO, amount] });

  it('names the coin sent and to whom', () => {
    expect(callWhat({ to: TO, value: '500000000000000000' }, 'ethereum')).toEqual({ what: '0.5 ETH を送る', to: TO });
  });

  it('names a listed token, and only claims nothing for one it does not list', () => {
    expect(callWhat({ to: JPYC, value: '0', data: transfer(5n * 10n ** 18n) }, 'ethereum')).toEqual({ what: '5 JPYC を送る', to: TO });
    expect(callWhat({ to: ODD, value: '0', data: transfer(5n) }, 'ethereum')).toEqual({ what: 'トークン（0x0000…00cc） を送る', to: TO });
  });

  it('says any other call is a call to a contract, with the coin it carries', () => {
    expect(callWhat({ to: ODD, value: '1000000000000000000', data: '0xa694fc3a' }, 'ethereum')).toEqual({ what: '1 ETH を付けて、コントラクトを呼ぶ（stake）', to: ODD });
  });
});
