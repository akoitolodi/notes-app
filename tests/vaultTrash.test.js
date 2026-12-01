import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  clearVaultPin,
  setupVaultPin,
  lockVault,
  unlockVaultSession,
  unlockDecoyVaultSession,
  enableDecoyVault,
} from '../src/lib/vault';
import {
  db,
  ensureSeeded,
  ensureDecoyVaultSeeded,
  createFolder,
  createNote,
  deleteNote,
  deleteFolder,
  restoreNote,
  getTrash,
  getTrashCount,
  emptyTrash,
} from '../src/store/db';

// Minimal localStorage shim for Node Vitest environment
const memStore = new Map();
globalThis.localStorage = {
  getItem: k => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: k => memStore.delete(k),
  clear: () => memStore.clear(),
};

describe('Trash keeps vault notes isolated (locked / decoy / real sessions)', () => {
  beforeEach(async () => {
    memStore.clear();
    clearVaultPin();
    lockVault();
    await db.folders.clear();
    await db.notes.clear();
    await ensureSeeded();
    await setupVaultPin('2580');
  });

  it('hides a trashed vault note while the vault is locked, and shows it again once unlocked', async () => {
    const secretFolderId = await createFolder('Real Secret Exam', { locked: true, mode: 'vault' });
    const secret = await createNote(secretFolderId, 'Answer Key', 'super secret');
    await deleteNote(secret.id);

    lockVault();
    expect(await getTrash()).toHaveLength(0);
    expect(await getTrashCount()).toBe(0);

    unlockVaultSession();
    const trash = await getTrash();
    expect(trash.map(n => n.title)).toEqual(['Answer Key']);
    expect(await getTrashCount()).toBe(1);
  });

  it('does not destroy hidden vault notes when an unlocked-out user empties the trash', async () => {
    const secretFolderId = await createFolder('Real Secret Exam', { locked: true, mode: 'vault' });
    const secret = await createNote(secretFolderId, 'Answer Key', 'super secret');
    const general = (await db.folders.toArray()).find(f => f.name === 'General');
    const plain = await createNote(general.id, 'Plain note', 'hello');
    await deleteNote(secret.id);
    await deleteNote(plain.id);

    lockVault();
    expect((await getTrash()).map(n => n.title)).toEqual(['Plain note']);
    await emptyTrash();

    expect(await db.notes.get(plain.id)).toBeUndefined();
    expect(await db.notes.get(secret.id)).toBeTruthy(); // still safe in the vault's trash
  });

  it('keeps decoy-vault trash out of the real session and the reverse', async () => {
    enableDecoyVault('7');
    await ensureDecoyVaultSeeded();
    const decoyFolder = (await db.folders.toArray()).find(f => f.isDecoyVault);
    const decoyNote = (await db.notes.where('folderId').equals(decoyFolder.id).toArray())[0];
    const secretFolderId = await createFolder('Real Secret Exam', { locked: true, mode: 'vault' });
    const realNote = await createNote(secretFolderId, 'Real secret', 'x');

    unlockDecoyVaultSession();
    await deleteNote(decoyNote.id);
    expect((await getTrash()).map(n => n.id)).toEqual([decoyNote.id]);

    lockVault();
    unlockVaultSession();
    await deleteNote(realNote.id);
    expect((await getTrash()).map(n => n.id)).toEqual([realNote.id]);
  });

  it('restores an orphaned vault note back into the vault, never into the public General folder', async () => {
    const secretFolderId = await createFolder('Real Secret Exam', { locked: true, mode: 'vault' });
    const secret = await createNote(secretFolderId, 'Answer Key', 'super secret');

    await deleteFolder(secretFolderId); // soft delete: note is trashed, folder row is gone
    unlockVaultSession();
    expect((await getTrash()).map(n => n.id)).toEqual([secret.id]);

    await restoreNote(secret.id);

    const restored = await db.notes.get(secret.id);
    const home = await db.folders.get(restored.folderId);
    expect(restored.trashed).toBe(false);
    expect(home.isSystemVault).toBe(true);
    expect(home.name).not.toBe('General');
  });

  it('still restores ordinary notes from a deleted folder into General', async () => {
    const bioId = await createFolder('Biology');
    const note = await createNote(bioId, 'Cell Theory', 'cells');
    await deleteFolder(bioId);
    lockVault();
    expect((await getTrash()).map(n => n.id)).toEqual([note.id]); // ordinary notes stay visible

    await restoreNote(note.id);
    const restored = await db.notes.get(note.id);
    expect((await db.folders.get(restored.folderId)).name).toBe('General');
  });
});
