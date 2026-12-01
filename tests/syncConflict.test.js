import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { db, ensureSeeded, createNote } from '../src/store/db';
import {
  computeLineDiff,
  hasContentConflict,
  mergeNoteBodies,
  applyConflictResolution,
} from '../src/lib/syncConflict';
import { runLanWifiSync, saveLastLanSyncAt } from '../src/lib/baiDrop';

const memStore = new Map();
globalThis.localStorage = {
  getItem: k => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: k => memStore.delete(k),
  clear: () => memStore.clear(),
};

describe('Sync Conflict Resolver (Phase 1, Feature #2)', () => {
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

  it('computes line-level diff and merges unique lines without duplicating shared lines', () => {
    const local = 'Intro\nPhone bullet\nShared end';
    const remote = 'Intro\nPC bullet\nShared end';
    const diff = computeLineDiff(local, remote);
    expect(diff.stats).toEqual({ same: 2, localOnly: 1, remoteOnly: 1 });
    const merged = mergeNoteBodies(local, remote);
    expect(merged).toContain('Intro');
    expect(merged).toContain('Phone bullet');
    expect(merged).toContain('PC bullet');
    expect(merged.match(/Shared end/g)).toHaveLength(1);
  });

  it('detects concurrent edits after lastSyncedAt, and ignores identical or cleared notes', () => {
    expect(hasContentConflict({ body: 'A', updatedAt: 2000 }, { body: 'B', updatedAt: 2500 }, 1000)).toBe(true);
    expect(hasContentConflict({ body: 'A', updatedAt: 900 }, { body: 'B', updatedAt: 2500 }, 1000)).toBe(false);
    expect(hasContentConflict({ body: 'Same', updatedAt: 2000 }, { body: 'Same', updatedAt: 2500 }, 1000)).toBe(false);
    expect(hasContentConflict({ body: 'Old', updatedAt: 2000 }, { body: '', updatedAt: 2500 }, 1000)).toBe(false);
  });

  it('holds conflicting notes during LAN sync when detectConflicts is true and applies user resolution', async () => {
    const general = (await db.folders.toArray()).find(f => f.name === 'General');
    const local = await createNote(general.id, 'Lecture 1', 'Shared\nEdited on Phone');
    await db.notes.update(local.id, { updatedAt: 5000 });
    saveLastLanSyncAt(3000);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          updatedAt: 7000,
          folders: [{ id: 1, name: 'General', mode: 'study', locked: false }],
          notes: [{ folderId: 1, title: 'Lecture 1', body: 'Shared\nEdited on PC', updatedAt: 6000 }],
          plannerItems: [],
          classSchedule: [],
        }),
      }))
    );

    const res = await runLanWifiSync('http://192.168.1.5:8080', 'CODE', { detectConflicts: true });
    expect(res.conflicts).toHaveLength(1);
    // Local note must NOT be overwritten yet
    expect((await db.notes.get(local.id)).body).toBe('Shared\nEdited on Phone');

    // Resolve by merging both
    await applyConflictResolution(res.conflicts[0], 'merge');
    const mergedNote = await db.notes.get(local.id);
    expect(mergedNote.body).toContain('Edited on Phone');
    expect(mergedNote.body).toContain('Edited on PC');
  });
});
