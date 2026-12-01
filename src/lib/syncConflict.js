/**
 * syncConflict — Line-level diffing, two-sided conflict detection, and safe merge helpers
 * for BaiDrop LAN Sync & Cloud Backup. Reuses shared/lineDiff.js (zero extra dependencies).
 */
import { matchUnchangedLines } from '../../shared/lineDiff.js';
import { db } from '../store/db';

/**
 * Compute an ordered line diff between localBody and remoteBody.
 * Returns { rows: Array<{ type: 'same'|'local'|'remote', text: string }>, stats }.
 */
export function computeLineDiff(localBody = '', remoteBody = '') {
  const localLines = String(localBody || '').replace(/\r\n/g, '\n').split('\n');
  const remoteLines = String(remoteBody || '').replace(/\r\n/g, '\n').split('\n');

  const oldToNew = matchUnchangedLines(localLines, remoteLines);
  const pairs = [...oldToNew.entries()].sort((a, b) => a[0] - b[0]);

  const rows = [];
  let li = 0;
  let ri = 0;
  let same = 0;
  let localOnly = 0;
  let remoteOnly = 0;

  for (const [matchL, matchR] of pairs) {
    while (li < matchL) {
      rows.push({ type: 'local', text: localLines[li++] });
      localOnly += 1;
    }
    while (ri < matchR) {
      rows.push({ type: 'remote', text: remoteLines[ri++] });
      remoteOnly += 1;
    }
    rows.push({ type: 'same', text: localLines[matchL] });
    same += 1;
    li = matchL + 1;
    ri = matchR + 1;
  }

  while (li < localLines.length) {
    rows.push({ type: 'local', text: localLines[li++] });
    localOnly += 1;
  }
  while (ri < remoteLines.length) {
    rows.push({ type: 'remote', text: remoteLines[ri++] });
    remoteOnly += 1;
  }

  return { rows, stats: { same, localOnly, remoteOnly } };
}

/**
 * Decide whether an incoming remote note conflicts with a local note instead of being
 * a clean one-sided update.
 * - Identical bodies -> never a conflict.
 * - Intentionally cleared empty body ("") on the newer side -> clean update, not a conflict.
 * - Both edited since lastSyncedAt (or differing non-empty notes on first-ever sync) -> conflict.
 */
export function hasContentConflict(localNote, remoteNote, lastSyncedAt = 0) {
  if (!localNote || !remoteNote) return false;
  const localBody = String(localNote.body ?? '');
  const remoteBody = typeof remoteNote.body === 'string' ? remoteNote.body : localBody;
  if (localBody === remoteBody) return false;

  const localTs = Number(localNote.updatedAt || 0);
  const remoteTs = Number(remoteNote.updatedAt || 0);

  // Intentional clear on the newer side should sync without prompting
  if (remoteBody.trim() === '' && remoteTs > localTs) return false;
  if (localBody.trim() === '' && localTs >= remoteTs) return false;

  if (lastSyncedAt > 0) {
    return localTs > lastSyncedAt && remoteTs > lastSyncedAt;
  }
  // First sync between two devices that already have differing non-empty notes with the same title
  return localBody.trim().length > 0 && remoteBody.trim().length > 0;
}

/** Merge two note bodies by preserving shared lines once and keeping unique lines from both devices. */
export function mergeNoteBodies(localBody = '', remoteBody = '') {
  const { rows } = computeLineDiff(localBody, remoteBody);
  return rows.map(r => r.text).join('\n');
}

function unionByJson(a = [], b = []) {
  const seen = new Set();
  const out = [];
  for (const item of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
    const key = JSON.stringify(item);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

/**
 * Apply a user's resolution choice ('local' | 'remote' | 'merge') to Dexie.
 * Returns the updated note body and timestamp.
 */
export async function applyConflictResolution(conflict, choice) {
  const { localNote, remoteNote } = conflict || {};
  if (!localNote?.id) throw new Error('Invalid conflict record');
  const now = Date.now();
  const maxTs = Math.max(Number(localNote.updatedAt || 0), Number(remoteNote?.updatedAt || 0), now);

  if (choice === 'local') {
    await db.notes.update(localNote.id, { updatedAt: maxTs + 1 });
    return { choice: 'local', body: localNote.body, updatedAt: maxTs + 1 };
  }

  if (choice === 'remote') {
    const nextBody = typeof remoteNote?.body === 'string' ? remoteNote.body : localNote.body;
    await db.notes.update(localNote.id, {
      body: nextBody,
      flashcards: remoteNote?.flashcards || localNote.flashcards || [],
      quiz: remoteNote?.quiz || localNote.quiz || [],
      updatedAt: maxTs + 1,
    });
    return { choice: 'remote', body: nextBody, updatedAt: maxTs + 1 };
  }

  if (choice === 'merge') {
    const mergedBody = mergeNoteBodies(localNote.body, remoteNote?.body ?? '');
    await db.notes.update(localNote.id, {
      body: mergedBody,
      flashcards: unionByJson(localNote.flashcards, remoteNote?.flashcards),
      quiz: unionByJson(localNote.quiz, remoteNote?.quiz),
      updatedAt: maxTs + 1,
    });
    return { choice: 'merge', body: mergedBody, updatedAt: maxTs + 1 };
  }

  throw new Error(`Unknown resolution choice: ${choice}`);
}
