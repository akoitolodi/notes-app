import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { db, ensureSeeded, createFolder, createNote } from '../src/store/db';
import { runLanWifiSync } from '../src/lib/baiDrop';

// Minimal localStorage shim for Node Vitest environment
const memStore = new Map();
globalThis.localStorage = {
  getItem: k => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: k => memStore.delete(k),
  clear: () => memStore.clear(),
};

const URL_ = 'http://192.168.1.5:3000';

/** Pretend the PC server answered with `bundle`; returns the fetch mock so calls can be inspected. */
function mockServer(bundle) {
  const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => bundle }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('BaiDrop LAN sync merge', () => {
  beforeEach(async () => {
    memStore.clear();
    await db.folders.clear();
    await db.notes.clear();
    await db.plannerItems.clear();
    await db.classSchedule.clear();
    await ensureSeeded();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('never merges a remote folder or note into a local locked folder with the same name', async () => {
    const lockedId = await createFolder('Exams', { locked: true, mode: 'vault' });
    const secret = await createNote(lockedId, 'Midterm answers', 'private body');
    mockServer({
      folders: [{ id: 50, name: 'Exams', mode: 'study', locked: false }],
      notes: [
        {
          folderId: 50,
          title: 'Midterm answers',
          body: 'remote text',
          createdAt: Date.now(),
          updatedAt: Date.now() + 60_000,
        },
      ],
      plannerItems: [],
      classSchedule: [],
    });

    await runLanWifiSync(URL_, 'CODE');

    const untouched = await db.notes.get(secret.id);
    expect(untouched.body).toBe('private body');
    expect(untouched.folderId).toBe(lockedId);
    const arrived = (await db.notes.toArray()).find(n => n.body === 'remote text');
    expect(arrived).toBeTruthy();
    expect(arrived.folderId).not.toBe(lockedId);
  });

  it('syncs a note that was intentionally cleared to an empty body', async () => {
    const general = (await db.folders.toArray()).find(f => f.name === 'General');
    const local = await createNote(general.id, 'Draft', 'old text');
    await db.notes.update(local.id, { updatedAt: 1000 });
    mockServer({
      folders: [{ id: 9, name: 'General', mode: 'study', locked: false }],
      notes: [{ folderId: 9, title: 'Draft', body: '', createdAt: 1, updatedAt: 5000 }],
      plannerItems: [],
      classSchedule: [],
    });

    await runLanWifiSync(URL_, 'CODE');

    expect((await db.notes.get(local.id)).body).toBe('');
  });

  it('merges class schedule rows from other devices without duplicating existing ones', async () => {
    await db.classSchedule.add({ dayOfWeek: 1, startTime: '08:00', endTime: '09:00', subject: 'IT 204' });
    mockServer({
      folders: [],
      notes: [],
      plannerItems: [],
      classSchedule: [
        { id: 1, dayOfWeek: 1, startTime: '08:00', endTime: '09:00', subject: 'IT 204' },
        { id: 2, dayOfWeek: 3, startTime: '13:00', endTime: '16:00', subject: 'IT 204L' },
      ],
    });

    const res = await runLanWifiSync(URL_, 'CODE');

    const rows = await db.classSchedule.toArray();
    expect(rows).toHaveLength(2);
    expect(res.mergedSchedule).toBe(1);
  });

  it('sends the pairing code as the X-BaiDrop-Token header and remembers it', async () => {
    const fetchMock = mockServer({ folders: [], notes: [], plannerItems: [], classSchedule: [] });

    await runLanWifiSync(URL_, 'ABCD2345');

    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers['X-BaiDrop-Token']).toBe('ABCD2345');
    expect(memStore.get('aicn:lanSyncToken')).toBe('ABCD2345');
  });
});
