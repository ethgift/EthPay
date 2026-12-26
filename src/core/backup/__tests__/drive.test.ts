import { backupName, backupsIn, CloudError, isBackupName, MAX_BACKUP_BYTES, replaceBackup, type CloudStore } from '../cloudStore';
import { createDriveStore, DRIVE_MAX_PAGES, type DriveRequest } from '../drive';

type Answer = { status: number; body: string } | Error;

function drive(answers: Answer[], tokens = ['t1', 't2']) {
  const sent: DriveRequest[] = [];
  const forgot: string[] = [];
  let n = 0;
  const store = createDriveStore(
    async (req) => {
      sent.push(req);
      const a = answers.shift();
      if (!a) throw new Error('no answer prepared');
      if (a instanceof Error) throw a;
      return { status: a.status, text: async () => a.body };
    },
    {
      token: async () => tokens[Math.min(n++, tokens.length - 1)],
      forget: async (t) => void forgot.push(t),
    },
  );
  return { store, sent, forgot };
}

const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof CloudError ? e.code : `other: ${String(e)}`));

describe('Google Drive, the app folder only', () => {
  it('lists the app folder, with the token in a header and nothing else of the Drive asked', async () => {
    const files = [
      { id: 'a1', name: 'ethpay-backup-w1.json', modifiedTime: '2026-12-17T01:02:03.000Z', size: '412' },
      { id: 'b2', name: 'ethpay-backup-w2.json', modifiedTime: 'not a date' },
    ];
    const { store, sent } = drive([{ status: 200, body: JSON.stringify({ files }) }]);
    expect(await store.list()).toEqual([
      { id: 'a1', name: 'ethpay-backup-w1.json', at: Date.parse('2026-12-17T01:02:03.000Z') },
      { id: 'b2', name: 'ethpay-backup-w2.json', at: 0 },
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0].method).toBe('GET');
    expect(sent[0].url.startsWith('https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&')).toBe(true);
    expect(sent[0].headers.Authorization).toBe('Bearer t1');
    expect(sent[0].url).not.toContain('t1');
  });

  it('reads the list to its last page, also when the first is empty (audit A4-L34)', async () => {
    const page = (files: object[], next?: string) => ({ status: 200, body: JSON.stringify({ files, nextPageToken: next }) });
    const { store, sent } = drive([page([], 'n+1/=='), { status: 200, body: JSON.stringify({ nextPageToken: 'n2' }) }, page([{ id: 'a1', name: 'ethpay-backup-w1.json' }])]);
    expect((await store.list()).map((e) => e.id)).toEqual(['a1']);
    expect(sent.map((r) => new URL(r.url).searchParams.get('pageToken'))).toEqual([null, 'n+1/==', 'n2']);
    expect(sent[0].url).toContain('fields=nextPageToken%2Cfiles(');
  });

  it('a file that is on two pages of the list is listed once', async () => {
    const file = (id: string, day: number) => ({ id, name: 'ethpay-backup-w1.json', modifiedTime: `2026-12-0${day}T00:00:00Z` });
    const page = (files: object[], next?: string) => ({ status: 200, body: JSON.stringify({ files, nextPageToken: next }) });
    const { store } = drive([page([file('a1', 9), file('a2', 8)], 'n1'), page([file('a2', 8), file('a3', 7)])]);
    expect((await store.list()).map((e) => e.id)).toEqual(['a1', 'a2', 'a3']);
  });

  it('part of a list never passes for all of it (audit A4-L34)', async () => {
    const more = { status: 200, body: JSON.stringify({ files: [], nextPageToken: 'n' }) };
    expect(await code(drive([more, new TypeError('Network request failed')]).store.list())).toBe('offline');
    expect(await code(drive([more, { status: 200, body: 'not json' }]).store.list())).toBe('failed');
    expect(await code(drive([{ status: 200, body: JSON.stringify({ files: [], nextPageToken: 7 }) }]).store.list())).toBe('failed');
    const endless = drive(Array.from({ length: DRIVE_MAX_PAGES + 5 }, () => more));
    expect(await code(endless.store.list())).toBe('failed');
    expect(endless.sent).toHaveLength(DRIVE_MAX_PAGES);
  });

  it('does not list what cannot be a backup: an id that is no Drive id, a file too large', async () => {
    const files = [
      { id: '../x', name: 'ethpay-backup-w1.json' },
      { id: 'big', name: 'ethpay-backup-w1.json', size: String(MAX_BACKUP_BYTES + 1) },
      { id: 'ok', name: 'ethpay-backup-w1.json', size: String(MAX_BACKUP_BYTES) },
      null,
      { name: 'no id' },
    ];
    const { store } = drive([{ status: 200, body: JSON.stringify({ files }) }]);
    expect((await store.list()).map((e) => e.id)).toEqual(['ok']);
  });

  it('saves into the app folder in one request, and says what Drive called it', async () => {
    const { store, sent } = drive([{ status: 200, body: JSON.stringify({ id: 'n9', name: 'ethpay-backup-w1.json', modifiedTime: '2026-12-17T00:00:00Z' }) }]);
    const text = '{"format":"ethpay-backup","v":1}';
    expect(await store.save('ethpay-backup-w1.json', text)).toEqual({ id: 'n9', name: 'ethpay-backup-w1.json', at: Date.parse('2026-12-17T00:00:00Z') });
    const req = sent[0];
    expect(req.method).toBe('POST');
    expect(req.url.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart')).toBe(true);
    const boundary = /boundary=(\w+)/.exec(req.headers['Content-Type'])?.[1] ?? '';
    expect(boundary.length).toBeGreaterThan(20);
    const parts = (req.body ?? '').split(`--${boundary}`);
    expect(parts).toHaveLength(4);
    expect(JSON.parse(parts[1].split('\r\n\r\n')[1])).toEqual({ name: 'ethpay-backup-w1.json', parents: ['appDataFolder'], mimeType: 'application/json' });
    expect(parts[2].split('\r\n\r\n')[1]).toBe(`${text}\r\n`);
    expect(parts[3]).toBe('--');
  });

  it('reads one file, asking for no more than a backup is long; an id that is no Drive id asks nothing', async () => {
    const { store, sent } = drive([{ status: 206, body: 'the text' }]);
    expect(await store.read('a1')).toBe('the text');
    expect(sent[0].url).toBe('https://www.googleapis.com/drive/v3/files/a1?alt=media');
    expect(sent[0].headers.Range).toBe(`bytes=0-${MAX_BACKUP_BYTES}`);
    expect(await code(store.read('a1/../../about'))).toBe('not-found');
    expect(await code(store.remove('a1?x=1'))).toBe('not-found');
    expect(sent).toHaveLength(1);
  });

  it('an answer longer than a backup is not handed on', async () => {
    const { store } = drive([{ status: 200, body: 'x'.repeat(MAX_BACKUP_BYTES + 1) }]);
    expect(await code(store.read('a1'))).toBe('failed');
  });

  it('says whose Drive it is by the address alone, and nothing when Google leaves it out', async () => {
    const { store, sent } = drive([
      { status: 200, body: JSON.stringify({ user: { emailAddress: 'someone@example.com' } }) },
      { status: 200, body: JSON.stringify({ user: {} }) },
      { status: 200, body: JSON.stringify({ user: { emailAddress: 'a\nb@example.com' } }) },
      { status: 200, body: 'not json' },
    ]);
    expect(await store.account!()).toBe('someone@example.com');
    expect(sent[0]).toMatchObject({ method: 'GET', url: 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)' });
    for (let i = 0; i < 3; i++) expect(await store.account!()).toBeNull();
  });

  it('removes one file', async () => {
    const { store, sent } = drive([{ status: 204, body: '' }]);
    await store.remove('a1');
    expect([sent[0].method, sent[0].url]).toEqual(['DELETE', 'https://www.googleapis.com/drive/v3/files/a1']);
  });

  it('a token Google refuses is forgotten and one more is asked for, once', async () => {
    const { store, sent, forgot } = drive([{ status: 401, body: '' }, { status: 200, body: '{"files":[]}' }]);
    expect(await store.list()).toEqual([]);
    expect(forgot).toEqual(['t1']);
    expect(sent.map((r) => r.headers.Authorization)).toEqual(['Bearer t1', 'Bearer t2']);
    const again = drive([{ status: 401, body: '' }, { status: 401, body: '' }]);
    expect(await code(again.store.list())).toBe('failed');
    expect(again.sent).toHaveLength(2);
  });

  it('says why it could not: not through, storage full, gone, anything else', async () => {
    expect(await code(drive([new TypeError('Network request failed')]).store.list())).toBe('offline');
    const full = JSON.stringify({ error: { code: 403, errors: [{ reason: 'storageQuotaExceeded' }] } });
    expect(await code(drive([{ status: 403, body: full }]).store.save('ethpay-backup-w1.json', '{}'))).toBe('full');
    expect(await code(drive([{ status: 404, body: '' }]).store.read('a1'))).toBe('not-found');
    // The operator's project has the Drive API off: the app is not set up, the owner of the phone can do nothing.
    const off = JSON.stringify({ error: { code: 403, errors: [{ reason: 'accessNotConfigured' }] } });
    expect(await code(drive([{ status: 403, body: off }]).store.list())).toBe('setup');
    expect(await code(drive([{ status: 403, body: 'not json' }]).store.list())).toBe('failed');
    expect(await code(drive([{ status: 500, body: '' }]).store.list())).toBe('failed');
    expect(await code(drive([{ status: 200, body: 'not json' }]).store.list())).toBe('failed');
    expect(await code(drive([{ status: 200, body: '{}' }]).store.save('ethpay-backup-w1.json', '{}'))).toBe('failed');
  });

  it("a failure to get a token is the caller's error, and nothing is sent", async () => {
    const sent: DriveRequest[] = [];
    const store = createDriveStore(
      async (req) => {
        sent.push(req);
        return { status: 200, text: async () => '{}' };
      },
      { token: async () => Promise.reject(new CloudError('cancelled')), forget: async () => {} },
    );
    expect(await code(store.list())).toBe('cancelled');
    expect(sent).toEqual([]);
  });
});

/** A cloud in memory, with the same face. */
function memory(opts: { corrupt?: boolean; failRemove?: boolean } = {}) {
  const files: { id: string; name: string; at: number; text: string }[] = [];
  let n = 0;
  const store: CloudStore = {
    kind: 'google',
    list: async () => files.map(({ id, name, at }) => ({ id, name, at })),
    save: async (name, text) => {
      const f = { id: `f${++n}`, name, at: n, text: opts.corrupt ? `${text} ` : text };
      files.push(f);
      return { id: f.id, name, at: f.at };
    },
    read: async (id) => files.find((f) => f.id === id)?.text ?? Promise.reject(new CloudError('not-found')),
    remove: async (id) => {
      if (opts.failRemove) throw new CloudError('offline');
      const i = files.findIndex((f) => f.id === id);
      if (i >= 0) files.splice(i, 1);
    },
  };
  return { store, files };
}

describe('one wallet, one backup file', () => {
  it('names a file after the wallet id only, and knows its own files', () => {
    expect(backupName('w_1-A')).toBe('ethpay-backup-w_1-A.json');
    expect(() => backupName('a/b')).toThrow();
    expect(() => backupName('')).toThrow();
    expect(isBackupName('ethpay-backup-w1.json')).toBe(true);
    expect(isBackupName('ethpay-backup-w1.json.bak')).toBe(false);
    expect(isBackupName('notes.txt')).toBe(false);
    expect(backupsIn([{ id: '1', name: 'x', at: 9 }, { id: '2', name: 'ethpay-backup-a.json', at: 1 }, { id: '3', name: 'ethpay-backup-b.json', at: 5 }]).map((e) => e.id)).toEqual(['3', '2']);
  });

  it('saving again replaces the wallet\'s earlier file, and leaves another wallet\'s', async () => {
    const { store, files } = memory();
    await replaceBackup(store, 'w1', 'first');
    await replaceBackup(store, 'w2', 'other');
    const { saved, oldLeft } = await replaceBackup(store, 'w1', 'second');
    expect(oldLeft).toBe(false);
    expect(files.map((f) => [f.name, f.text])).toEqual([
      ['ethpay-backup-w2.json', 'other'],
      ['ethpay-backup-w1.json', 'second'],
    ]);
    expect(saved.id).toBe(files[1].id);
  });

  it('what is read back differs: not saved, and the earlier file stays', async () => {
    const good = memory();
    await replaceBackup(good.store, 'w1', 'first');
    const bad = memory({ corrupt: true });
    bad.files.push({ id: 'old', name: 'ethpay-backup-w1.json', at: 0, text: 'first' });
    await expect(replaceBackup(bad.store, 'w1', 'second')).rejects.toMatchObject({ code: 'unsure' });
    expect(bad.files.some((f) => f.id === 'old')).toBe(true);
  });

  it('the earlier file cannot be removed: tried again, still saved, and said (audit A4-L21)', async () => {
    const old = { id: 'old', name: 'ethpay-backup-w1.json', at: 0, text: 'first' };
    const { store, files } = memory({ failRemove: true });
    files.push(old);
    const remove = jest.spyOn(store, 'remove');
    await expect(replaceBackup(store, 'w1', 'second', [1, 1])).resolves.toMatchObject({ saved: { name: 'ethpay-backup-w1.json' }, oldLeft: true });
    expect(remove).toHaveBeenCalledTimes(3);
    expect(files).toHaveLength(2);
    // The second try goes through; a file that is not there any more is gone.
    const once = memory();
    once.files.push(old);
    jest.spyOn(once.store, 'remove').mockRejectedValueOnce(new CloudError('offline'));
    await expect(replaceBackup(once.store, 'w1', 'second', [1, 1])).resolves.toMatchObject({ oldLeft: false });
    expect(once.files).toHaveLength(1);
    const gone = memory();
    gone.files.push(old);
    const asked = jest.spyOn(gone.store, 'remove').mockRejectedValue(new CloudError('not-found'));
    await expect(replaceBackup(gone.store, 'w1', 'second', [1, 1])).resolves.toMatchObject({ oldLeft: false });
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('a text too long to be a backup is not sent', async () => {
    const { store, files } = memory();
    await expect(replaceBackup(store, 'w1', 'x'.repeat(MAX_BACKUP_BYTES + 1))).rejects.toMatchObject({ code: 'failed' });
    expect(files).toEqual([]);
  });
});
