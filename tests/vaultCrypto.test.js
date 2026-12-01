import { webcrypto } from 'node:crypto';
if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  clearVaultPin,
  setupVaultPin,
  verifyVaultPin,
  lockVault,
  hasVaultCryptoKey,
  isEncryptedVaultText,
  VAULT_ENC_PREFIX,
} from '../src/lib/vault';
import {
  db,
  ensureSeeded,
  ensureDecoyVaultSeeded,
  createFolder,
  createNote,
  getNote,
  updateNote,
  getNotesInFolder,
  searchNotes,
  moveNote,
  duplicateNote,
  exportBackup,
  importBackup,
  migratePlaintextVaultNotes,
} from '../src/store/db';

const memStore = new Map();
globalThis.localStorage = {
  getItem: k => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: k => memStore.delete(k),
  clear: () => memStore.clear(),
};

describe('Hidden Vault AES-256-GCM Encryption (Phase 1, Feature #3)', () => {
  beforeEach(async () => {
    memStore.clear();
    clearVaultPin();
    lockVault();
    await db.folders.clear();
    await db.notes.clear();
    await ensureSeeded();
  });

  it('encrypts vault note bodies at rest in IndexedDB and decrypts transparently when unlocked', async () => {
    await setupVaultPin('2580');
    expect(hasVaultCryptoKey()).toBe(true);

    const vaultFid = await createFolder('Passwords & Secrets', { locked: true, mode: 'vault' });
    const created = await createNote(vaultFid, 'Bank PIN', 'My secret recovery phrase 9988');
    expect(created.body).toBe('My secret recovery phrase 9988');

    // Raw row in IndexedDB must be ciphertext, never plaintext
    const rawRow = await db.notes.get(created.id);
    expect(rawRow.body.startsWith(VAULT_ENC_PREFIX)).toBe(true);
    expect(rawRow.body).not.toContain('recovery phrase');

    // App readers decrypt transparently while unlocked
    expect((await getNote(created.id)).body).toBe('My secret recovery phrase 9988');
    expect((await getNotesInFolder(vaultFid))[0].body).toBe('My secret recovery phrase 9988');
    expect((await searchNotes('recovery', vaultFid)).map(n => n.id)).toEqual([created.id]);

    // Locking wipes the in-memory AES key so raw ciphertext stays unreadable
    lockVault();
    expect(hasVaultCryptoKey()).toBe(false);
    expect(isEncryptedVaultText((await getNote(created.id)).body)).toBe(true);

    // Unlocking with the right PIN restores plaintext access
    expect(await verifyVaultPin('2580')).toBe(true);
    expect((await getNote(created.id)).body).toBe('My secret recovery phrase 9988');
  });

  it('preserves readability of encrypted vault notes across a PIN change', async () => {
    await setupVaultPin('1234');
    const vaultFid = await createFolder('Private Diary', { locked: true, mode: 'vault' });
    const note = await createNote(vaultFid, 'Entry 1', 'Before PIN change');
    await updateNote(note.id, { body: 'Updated secret text' });

    // Change PIN while unlocked (same flow as PinLockSheet)
    await setupVaultPin('9876');
    lockVault();

    expect(await verifyVaultPin('1234')).toBe(false);
    expect(await verifyVaultPin('9876')).toBe(true);
    expect((await getNote(note.id)).body).toBe('Updated secret text');
  });

  it('migrates legacy plaintext vault notes without encrypting public or decoy notes', async () => {
    const general = (await db.folders.toArray()).find(f => f.name === 'General');
    const publicNote = await createNote(general.id, 'Biology', 'Mitochondria');
    const vaultFid = await createFolder('Old Vault', { locked: true, mode: 'vault' });
    // Simulate a legacy plaintext note written before encryption existed
    const legacy = await createNote(vaultFid, 'Legacy Secret', 'Old plaintext password');
    await ensureDecoyVaultSeeded();
    const decoyFolder = (await db.folders.toArray()).find(f => f.isDecoyVault);

    expect(isEncryptedVaultText((await db.notes.get(legacy.id)).body)).toBe(false);

    await setupVaultPin('4321');
    const migratedCount = await migratePlaintextVaultNotes();
    expect(migratedCount).toBe(1);

    // Legacy vault note is now encrypted at rest, readable when unlocked
    expect(isEncryptedVaultText((await db.notes.get(legacy.id)).body)).toBe(true);
    expect((await getNote(legacy.id)).body).toBe('Old plaintext password');

    // Public and decoy notes stay plaintext
    expect(isEncryptedVaultText((await db.notes.get(publicNote.id)).body)).toBe(false);
    const decoyNotes = await db.notes.where('folderId').equals(decoyFolder.id).toArray();
    expect(decoyNotes.every(n => !isEncryptedVaultText(n.body))).toBe(true);
  });

  it('re-encrypts/decrypts on moveNote across vault boundaries and returns decrypted duplicateNote', async () => {
    await setupVaultPin('2468');
    const general = (await db.folders.toArray()).find(f => f.name === 'General');
    const vaultFid = await createFolder('Secrets', { locked: true, mode: 'vault' });

    const pub = await createNote(general.id, 'Temp Secret', 'Move me to vault');
    await moveNote(pub.id, vaultFid);
    expect(isEncryptedVaultText((await db.notes.get(pub.id)).body)).toBe(true);
    expect((await getNote(pub.id)).body).toBe('Move me to vault');

    const dup = await duplicateNote(pub.id);
    expect(dup.body).toBe('Move me to vault');
    expect(isEncryptedVaultText((await db.notes.get(dup.id)).body)).toBe(true);

    // Moving out while locked must fail cleanly rather than leaking ciphertext
    lockVault();
    await expect(moveNote(pub.id, general.id)).rejects.toThrow(/Unlock your Hidden Vault/i);

    // Unlocking and moving out decrypts back to plaintext
    expect(await verifyVaultPin('2468')).toBe(true);
    await moveNote(pub.id, general.id);
    expect((await db.notes.get(pub.id)).body).toBe('Move me to vault');
    expect(isEncryptedVaultText((await db.notes.get(pub.id)).body)).toBe(false);
  });

  it('exports vaultPin in backups so encrypted vault notes remain decryptable after replace-restore', async () => {
    await setupVaultPin('7391');
    const vaultFid = await createFolder('Keys', { locked: true, mode: 'vault' });
    const secret = await createNote(vaultFid, 'SSH Key', 'ssh-ed25519 AAAA...');

    const backup = await exportBackup();
    expect(backup.vaultPin?.wrappedDek).toBeTruthy();

    // Simulate clean device wipe
    memStore.clear();
    clearVaultPin();
    lockVault();
    await db.notes.clear();
    await db.folders.clear();

    await importBackup(backup, { mode: 'replace' });
    expect(hasVaultCryptoKey()).toBe(false);

    // Unlocking with the original PIN unwraps the restored DEK and decrypts the note
    expect(await verifyVaultPin('7391')).toBe(true);
    const restored = (await db.notes.toArray()).find(n => n.title === 'SSH Key');
    expect((await getNote(restored.id)).body).toBe('ssh-ed25519 AAAA...');
    expect(isEncryptedVaultText(restored.body)).toBe(true);
    expect(restored.id).not.toBe(secret.id); // fresh ID on replace import
  });
});
