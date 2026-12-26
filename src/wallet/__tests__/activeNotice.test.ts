import { getSettingsStore } from '@/store/settings';

import { activeNotice, changeLine, MAX_CHANGES } from '../activeNotice';

// The app's database: rows that outlive a start.
const mockRows = new Map<string, string>();
jest.mock('../appDriver', () => ({
  appDriver: () => ({ get: (k: string) => mockRows.get(k) ?? null, set: (k: string, v: string) => void mockRows.set(k, v), delete: (k: string) => void mockRows.delete(k) }),
  driverPersists: () => true,
}));

// Audit R2-M3: the address in use changed; after the next unlock the owner is told once.
describe('activeNotice', () => {
  beforeEach(() => {
    if (activeNotice.get()) activeNotice.answered();
    getSettingsStore().set('activeChanged', false);
  });

  it('nothing to tell: an unlock raises nothing', () => {
    activeNotice.raise();
    expect(activeNotice.get()).toBe(false);
  });

  it('a change is told after the next unlock, once, and kept until answered', () => {
    activeNotice.mark();
    expect(activeNotice.get()).toBe(false);
    activeNotice.raise();
    expect(activeNotice.get()).toBe(true);
    // Not answered (the app was closed): still told after the next unlock.
    expect(getSettingsStore().get('activeChanged')).toBe(true);
    activeNotice.answered();
    expect(activeNotice.get()).toBe(false);
    activeNotice.raise();
    expect(activeNotice.get()).toBe(false);
  });
});

// Audit R2-L8: a wallet added, the address in use changed, an address taken out of use: a short record goes with it.
describe('activeNotice: the record of what changed', () => {
  beforeEach(() => {
    activeNotice.raise();
    activeNotice.answered();
  });

  it('keeps what changed until the owner has seen it', () => {
    activeNotice.note({ kind: 'added', how: 'key', name: 'アドレス 3', address: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' });
    activeNotice.note({ kind: 'active', name: 'アドレス 3', address: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' });
    expect(getSettingsStore().get('activeChanged')).toBe(true);
    expect(activeNotice.changes().map((c) => c.kind)).toEqual(['added', 'active']);
    for (let i = 0; i < 10; i++) activeNotice.note({ kind: 'removed', name: `アドレス ${i}`, address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' });
    // None of what came in or went is pushed out (audit A4-I107).
    expect(activeNotice.changes().map((c) => c.kind)).toEqual(['added', 'active', ...Array(10).fill('removed')]);
    expect(activeNotice.changes().at(-1)).toMatchObject({ kind: 'removed', name: 'アドレス 9' });
    activeNotice.raise();
    activeNotice.answered();
    expect(activeNotice.changes()).toEqual([]);
  });

  // Audit A4-I107: switching asks for nothing, and six switches pushed the line of a key read in out of the record.
  it('switches push out nothing that came in or went: in a row they are one line, and the oldest go first', () => {
    const address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
    activeNotice.note({ kind: 'added', how: 'key', name: 'もらった鍵', address });
    for (let i = 1; i <= 9; i++) activeNotice.note({ kind: 'active', name: `アドレス ${i}`, address });
    expect(activeNotice.changes().map((c) => [c.kind, c.name])).toEqual([
      ['added', 'もらった鍵'],
      ['active', 'アドレス 9'],
    ]);
    for (let i = 1; i <= 5; i++) {
      activeNotice.note({ kind: 'removed', name: `前 ${i}`, address });
      activeNotice.note({ kind: 'active', name: `次 ${i}`, address });
    }
    // Seven lines with the latest switch: more than MAX_CHANGES only because none of the others may go.
    expect(activeNotice.changes().map((c) => c.name)).toEqual(['もらった鍵', '前 1', '前 2', '前 3', '前 4', '前 5', '次 5']);
    expect(MAX_CHANGES).toBe(6);
  });

  it('the same rule when the record is read again', () => {
    const address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
    const rows = [{ kind: 'added', how: 'key', at: 1, name: 'もらった鍵', address }, ...Array.from({ length: 9 }, (_, i) => ({ kind: 'active', at: 2 + i, name: `アドレス ${i}`, address }))];
    mockRows.set('walletChanges.v1', JSON.stringify(rows));
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fresh = (require('../activeNotice') as typeof import('../activeNotice')).activeNotice;
      expect(fresh.changes().map((c) => c.name)).toEqual(['もらった鍵', 'アドレス 8']);
    });
  });

  it('says each change in one line', () => {
    const at = new Date(2026, 11, 10, 9, 5).getTime();
    const address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
    expect(changeLine({ kind: 'added', how: 'key', at, name: 'もらった鍵', address })).toBe('12/10 9:05　「もらった鍵」を鍵から読み込みました（0x3C44CdDd…FA4293BC）');
    expect(changeLine({ kind: 'added', how: 'words', at, name: 'A', address })).toContain('「A」をひみつの言葉から読み込みました');
    expect(changeLine({ kind: 'added', how: 'created', at, name: 'A', address })).toContain('「A」を新しく作りました');
    expect(changeLine({ kind: 'active', at, name: 'A', address })).toContain('「A」を使いはじめました');
    expect(changeLine({ kind: 'removed', at, name: 'A', address })).toContain('「A」を使うのをやめました');
  });
});
