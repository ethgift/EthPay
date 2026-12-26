import type { TxRecord } from '@/core/activity/activity';

import { askedOverNotices, currentNotices as notices, currentTxFocus as focus, dropNotice, LIT_FOR, NOTICE_STAYS, openTx, pushNotice, resetTxNotice, setBrowserOpener, setTxNavigator } from '../txNotice';

const tx = (id: string, over: Partial<TxRecord> = {}): TxRecord => ({ id, network: 'ethereum', from: '0x00000000000000000000000000000000000000aa', fn: 'approve', site: 'example.org', at: 1, state: 'done', hashes: [], ...over });

describe('txNotice', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetTxNotice();
  });
  afterEach(() => jest.useRealTimers());

  it('shows a notice for a while, then takes it away', () => {
    pushNotice(tx('a'));
    expect(notices().map((n) => n.record.id)).toEqual(['a']);
    jest.advanceTimersByTime(NOTICE_STAYS - 1);
    expect(notices()).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(notices()).toHaveLength(0);
  });

  it('keeps three at most, the newest last, and one per transaction', () => {
    for (const id of ['a', 'b', 'c', 'd']) pushNotice(tx(id));
    expect(notices().map((n) => n.record.id)).toEqual(['b', 'c', 'd']);
    pushNotice(tx('c', { state: 'failed' }));
    expect(notices().map((n) => `${n.record.id}:${n.record.state}`)).toEqual(['b:done', 'd:done', 'c:failed']);
    dropNotice(notices()[0].key);
    expect(notices().map((n) => n.record.id)).toEqual(['d', 'c']);
  });

  it('opens the history screen when the browser is not the screen in view, and lights the row for a few seconds', () => {
    const go = jest.fn();
    const closeSheet = jest.fn();
    setTxNavigator(go);
    openTx(tx('a'), { closeSheet });
    expect(closeSheet).toHaveBeenCalled();
    expect(go).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(focus()?.id).toBe('a');
    jest.advanceTimersByTime(LIT_FOR);
    expect(focus()).toBeNull();
  });

  it('A4-C318: does nothing while the owner is asked about a transaction whose fee has risen; after the answer it opens', async () => {
    const go = jest.fn();
    const closeSheet = jest.fn();
    setTxNavigator(go);
    let answer = (_yes: boolean) => {};
    const asked = askedOverNotices(() => new Promise<boolean>((ok) => (answer = ok)));
    openTx(tx('a'), { closeSheet });
    expect(closeSheet).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalled();
    expect(focus()).toBeNull();
    answer(true);
    expect(await asked).toBe(true);
    openTx(tx('a'), { closeSheet });
    expect(closeSheet).toHaveBeenCalled();
    expect(go).toHaveBeenCalled();
    // A question that fails holds nothing either.
    await expect(askedOverNotices(() => Promise.reject(new Error('gone')))).rejects.toThrow('gone');
    openTx(tx('b'), { closeSheet });
    expect(go).toHaveBeenCalledTimes(2);
  });

  it('lets the browser show it in its own sheet when it can', () => {
    const go = jest.fn();
    const show = jest.fn();
    setTxNavigator(go);
    setBrowserOpener({ can: () => 'yes', show });
    openTx(tx('a'));
    expect(show).toHaveBeenCalled();
    expect(go).not.toHaveBeenCalled();
    expect(focus()?.id).toBe('a');
  });

  it('goes to the history screen for a transaction the browser\'s sheet does not list', () => {
    const go = jest.fn();
    const show = jest.fn();
    setTxNavigator(go);
    setBrowserOpener({ can: () => 'no', show });
    openTx(tx('a'));
    expect(show).not.toHaveBeenCalled();
    expect(go).toHaveBeenCalled();
  });

  it('does nothing while the browser is waiting for an answer to a request', () => {
    const go = jest.fn();
    const show = jest.fn();
    const closeSheet = jest.fn();
    setTxNavigator(go);
    setBrowserOpener({ can: () => 'busy', show });
    openTx(tx('a'), { closeSheet });
    expect(show).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalled();
    expect(closeSheet).not.toHaveBeenCalled();
    expect(focus()).toBeNull();
  });
});
