import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { buildKnowledgeGraph } from '../src/lib/wikiLinks';
import { db, ensureSeeded, createFolder, createNote, getHiddenLockedFolderIds } from '../src/store/db';
import { unlockVaultSession, lockVault } from '../src/lib/vault';

describe('Interactive [[Wiki-Link]] Knowledge Graph (Phase 2, Feature #6)', () => {
  it('builds nodes, directed edges, hub degrees, orphans, and unresolved links', () => {
    const folders = [
      { id: 1, name: 'Algorithms', mode: 'study', locked: false },
      { id: 2, name: 'Vault', mode: 'vault', locked: true, isSystemVault: true },
    ];
    const notes = [
      { id: 10, folderId: 1, title: 'Sorting', body: 'See [[Binary Search]] and [[Big O|Complexity]] and [[Missing Topic]].' },
      { id: 11, folderId: 1, title: 'Binary Search', body: 'Requires [[Sorting]] first.' },
      { id: 12, folderId: 1, title: 'Big O', body: 'Asymptotic notation.' },
      { id: 13, folderId: 1, title: 'Isolated Note', body: 'No links here.' },
      { id: 14, folderId: 1, title: 'Deleted Note', body: 'Links [[Sorting]]', trashed: true },
      { id: 15, folderId: 2, title: 'Secret Passwords', body: 'Links [[Sorting]]' },
    ];

    const g = buildKnowledgeGraph(notes, folders, new Set([2]));
    expect(g.nodes.map(n => n.title).sort()).toEqual(['Big O', 'Binary Search', 'Isolated Note', 'Sorting']);
    expect(g.nodes.some(n => n.title === 'Secret Passwords')).toBe(false);
    expect(g.nodes.some(n => n.title === 'Deleted Note')).toBe(false);

    expect(g.edges).toEqual([
      { source: 10, target: 11 },
      { source: 10, target: 12 },
      { source: 11, target: 10 },
    ]);
    expect(g.stats.orphanCount).toBe(1);
    expect(g.unresolved).toEqual([{ fromId: 10, fromTitle: 'Sorting', targetTitle: 'Missing Topic' }]);

    for (const nd of g.nodes) {
      expect(Number.isFinite(nd.x)).toBe(true);
      expect(Number.isFinite(nd.y)).toBe(true);
    }
  });

  it('excludes real vault notes even when the vault is currently unlocked', async () => {
    await db.folders.clear();
    await db.notes.clear();
    await ensureSeeded();
    unlockVaultSession();

    const general = (await db.folders.toArray()).find(f => f.name === 'General');
    const sysVault = (await db.folders.toArray()).find(f => f.isSystemVault);
    const customLocked = await createFolder('Diary', { locked: true, mode: 'vault' });

    await createNote(general.id, 'Public Topic', 'Mentions [[Secret Key]]');
    await createNote(sysVault.id, 'Secret Key', 'Private token');
    await createNote(customLocked, 'Diary Entry', 'Links [[Public Topic]]');

    // KnowledgeGraphScreen uses forceAll: true so unlocked vault folders stay hidden
    const hidden = await getHiddenLockedFolderIds({ forceAll: true });
    const allFolders = await db.folders.toArray();
    const allNotes = await db.notes.toArray();
    const g = buildKnowledgeGraph(allNotes, allFolders, hidden);

    expect(g.nodes.map(n => n.title)).toEqual(['Public Topic']);
    lockVault();
  });
});
