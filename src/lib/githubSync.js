/**
 * githubSync.js — GitHub Pro / Student Pack Private Gist Backup, Restore & BaiDrop Short-Link QR Share.
 *
 * Security & Zero-AI Vault Guarantees:
 * - Strictly EXCLUDES locked folders, Hidden Vault folders, Decoy Vault folders, Vault notes,
 *   trashed notes, and all API keys/secrets from every cloud payload.
 * - Uses Private/Secret GitHub Gists (`public: false`) encrypted in transit over HTTPS.
 * - Classmates can import `BAIGIST:<gistId>` codes with ZERO GitHub account needed!
 */
import { db, createFolder } from '../store/db';

export const GITHUB_TOKEN_KEY = 'aicn:githubToken';
export const GITHUB_GIST_ID_KEY = 'aicn:githubBackupGistId';
export const GITHUB_LAST_BACKUP_KEY = 'aicn:githubLastBackupAt';
export const GITHUB_USER_KEY = 'aicn:githubUser';

const BACKUP_FILENAME = 'notes-by-bai-backup.json';
const SHARE_FILENAME = 'share.bai.json';

function readLs(key, fallback = '') {
  try {
    const v = localStorage.getItem(key);
    return v != null ? v : fallback;
  } catch {
    return fallback;
  }
}

function writeLs(key, val) {
  try {
    const clean = String(val ?? '').trim();
    if (clean) localStorage.setItem(key, clean);
    else localStorage.removeItem(key);
  } catch {
    // ignore storage quota
  }
}

export function getGithubConfig() {
  return {
    token: readLs(GITHUB_TOKEN_KEY, '').trim(),
    gistId: readLs(GITHUB_GIST_ID_KEY, '').trim(),
    lastBackupAt: Number(readLs(GITHUB_LAST_BACKUP_KEY, '0')) || 0,
    userLogin: readLs(GITHUB_USER_KEY, '').trim(),
  };
}

export function saveGithubConfig(patch = {}) {
  if ('token' in patch) writeLs(GITHUB_TOKEN_KEY, patch.token);
  if ('gistId' in patch) writeLs(GITHUB_GIST_ID_KEY, patch.gistId);
  if ('lastBackupAt' in patch) {
    writeLs(GITHUB_LAST_BACKUP_KEY, patch.lastBackupAt ? String(patch.lastBackupAt) : '');
  }
  if ('userLogin' in patch) writeLs(GITHUB_USER_KEY, patch.userLogin);
  return getGithubConfig();
}

export function isGithubConfigured() {
  return Boolean(getGithubConfig().token);
}

function githubHeaders(token = '') {
  const headers = {
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

/** Verify a GitHub Personal Access Token (`gist` scope) via GET /user. */
export async function verifyGithubToken(token, { fetchImpl = fetch } = {}) {
  const clean = String(token || '').trim();
  if (!clean) throw new Error('Paste a GitHub Personal Access Token (gist scope) first.');
  const res = await fetchImpl('https://api.github.com/user', {
    method: 'GET',
    headers: githubHeaders(clean),
  });
  if (!res.ok) {
    throw new Error(
      res.status === 401
        ? 'Invalid or expired GitHub token.'
        : `GitHub returned HTTP ${res.status}`
    );
  }
  const data = await res.json();
  const login = String(data?.login || '').trim();
  saveGithubConfig({ token: clean, userLogin: login });
  return { ok: true, login, avatarUrl: data?.avatar_url || '' };
}

/**
 * Pure payload sanitizer for Private Cloud Backup.
 * STRICTLY strips locked folders, Hidden Vault, Decoy Vault, `mode === 'vault'` items,
 * and trashed notes so private entries NEVER leave the device.
 */
export function buildSafeCloudBackupPayload({
  folders = [],
  notes = [],
  plannerItems = [],
  courses = [],
  syllabi = [],
  schoolCalendars = [],
  gecSchedules = [],
  customTemplates = [],
} = {}) {
  const vaultFolderIds = new Set(
    (folders || [])
      .filter(f => !f || f.locked || f.isSystemVault || f.isDecoyVault || f.mode === 'vault')
      .map(f => f?.id)
      .filter(id => id != null)
  );

  const safeFolders = (folders || [])
    .filter(f => f && !f.locked && !f.isSystemVault && !f.isDecoyVault && f.mode !== 'vault')
    .map(({ id, name, mode, createdAt }) => ({
      id,
      name,
      mode: mode || 'study',
      createdAt: createdAt || Date.now(),
    }));

  const safeNotes = (notes || [])
    .filter(
      n =>
        n &&
        !n.trashed &&
        n.mode !== 'vault' &&
        !vaultFolderIds.has(n.folderId)
    )
    .map(n => ({
      folderId: n.folderId,
      title: n.title || 'Untitled',
      body: String(n.body || ''),
      subject: n.subject || 'General',
      blocks: Array.isArray(n.blocks) ? n.blocks : [],
      flashcards: Array.isArray(n.flashcards) ? n.flashcards : [],
      quiz: Array.isArray(n.quiz) ? n.quiz : [],
      pinned: Boolean(n.pinned),
      createdAt: n.createdAt || Date.now(),
      updatedAt: n.updatedAt || Date.now(),
    }));

  const safeCourses = (courses || [])
    .filter(c => c && !c.archived && !vaultFolderIds.has(c.folderId))
    .map(({ archived: _a, ...rest }) => ({ ...rest, archived: false }));

  return {
    format: 'notes-by-bai-cloud-backup',
    version: 3,
    exportedAt: Date.now(),
    folders: safeFolders,
    notes: safeNotes,
    plannerItems: Array.isArray(plannerItems) ? plannerItems : [],
    courses: safeCourses,
    syllabi: Array.isArray(syllabi) ? syllabi : [],
    schoolCalendars: Array.isArray(schoolCalendars) ? schoolCalendars : [],
    gecSchedules: Array.isArray(gecSchedules) ? gecSchedules : [],
    customTemplates: Array.isArray(customTemplates) ? customTemplates : [],
  };
}

/** Back up safe study data to a private (unlisted) GitHub Gist (`public: false`). */
export async function pushCloudBackupToGist({
  token = null,
  gistId = null,
  fetchImpl = fetch,
} = {}) {
  const cfg = getGithubConfig();
  const useToken = String(token ?? cfg.token).trim();
  if (!useToken) throw new Error('Save your GitHub token first.');

  const [
    folders,
    notes,
    plannerItems,
    courses,
    syllabi,
    schoolCalendars,
    gecSchedules,
    customTemplates,
  ] = await Promise.all([
    db.folders.toArray().catch(() => []),
    db.notes.toArray().catch(() => []),
    db.plannerItems.toArray().catch(() => []),
    db.courses.toArray().catch(() => []),
    db.syllabi.toArray().catch(() => []),
    db.schoolCalendars.toArray().catch(() => []),
    db.gecSchedules.toArray().catch(() => []),
    db.customTemplates.toArray().catch(() => []),
  ]);

  const payload = buildSafeCloudBackupPayload({
    folders,
    notes,
    plannerItems,
    courses,
    syllabi,
    schoolCalendars,
    gecSchedules,
    customTemplates,
  });

  const body = JSON.stringify({
    description: 'Notes by Bai — Private Study Backup (Vault excluded)',
    public: false,
    files: {
      [BACKUP_FILENAME]: { content: JSON.stringify(payload) },
    },
  });

  const targetGistId = String(gistId ?? cfg.gistId).trim();
  let res;
  if (targetGistId) {
    res = await fetchImpl(`https://api.github.com/gists/${encodeURIComponent(targetGistId)}`, {
      method: 'PATCH',
      headers: githubHeaders(useToken),
      body,
    });
    if (res.status === 404) {
      res = await fetchImpl('https://api.github.com/gists', {
        method: 'POST',
        headers: githubHeaders(useToken),
        body,
      });
    }
  } else {
    res = await fetchImpl('https://api.github.com/gists', {
      method: 'POST',
      headers: githubHeaders(useToken),
      body,
    });
  }

  if (!res.ok) {
    throw new Error(`GitHub Gist backup failed (HTTP ${res.status})`);
  }
  const data = await res.json();
  const now = Date.now();
  saveGithubConfig({
    gistId: data.id || targetGistId,
    lastBackupAt: now,
  });

  return {
    gistId: data.id || targetGistId,
    backedUpNotes: payload.notes.length,
    backedUpFolders: payload.folders.length,
    backedUpAt: now,
  };
}

/** Restore non-vault study data from the user's private GitHub backup Gist cleanly. */
export async function restoreCloudBackupFromGist({
  token = null,
  gistId = null,
  fetchImpl = fetch,
} = {}) {
  const cfg = getGithubConfig();
  const useToken = String(token ?? cfg.token).trim();
  if (!useToken) throw new Error('Enter your GitHub token first.');

  let useGistId = String(gistId ?? cfg.gistId).trim();
  if (!useGistId) {
    const listRes = await fetchImpl('https://api.github.com/gists?per_page=30', {
      method: 'GET',
      headers: githubHeaders(useToken),
    });
    if (!listRes.ok) throw new Error(`Could not list Gists (HTTP ${listRes.status})`);
    const list = await listRes.json();
    const found = (Array.isArray(list) ? list : []).find(
      g => g?.files && g.files[BACKUP_FILENAME]
    );
    if (!found) {
      throw new Error('No Notes by Bai backup Gist found on this GitHub account yet.');
    }
    useGistId = found.id;
  }

  const res = await fetchImpl(`https://api.github.com/gists/${encodeURIComponent(useGistId)}`, {
    method: 'GET',
    headers: githubHeaders(useToken),
  });
  if (!res.ok) {
    throw new Error(`Could not fetch backup Gist (HTTP ${res.status})`);
  }
  const gist = await res.json();
  const fileObj = gist?.files?.[BACKUP_FILENAME];
  if (!fileObj?.content) {
    throw new Error('Backup file is missing or empty inside that Gist.');
  }
  const payload = JSON.parse(fileObj.content);
  if (payload?.format !== 'notes-by-bai-cloud-backup') {
    throw new Error('Invalid Notes by Bai cloud backup format.');
  }

  const safe = buildSafeCloudBackupPayload(payload);
  const localFolders = await db.folders.toArray();
  const folderByName = new Map(localFolders.map(f => [String(f.name || '').toLowerCase(), f]));
  const remoteToLocalFolder = new Map();

  for (const rf of safe.folders) {
    const existing = folderByName.get(String(rf.name || '').toLowerCase());
    if (existing) {
      remoteToLocalFolder.set(rf.id, existing.id);
    } else if (rf.name) {
      const fid = await createFolder(rf.name, { mode: rf.mode || 'study', locked: false });
      const created = await db.folders.get(fid);
      folderByName.set(created.name.toLowerCase(), created);
      remoteToLocalFolder.set(rf.id, fid);
    }
  }

  const localNotes = await db.notes.toArray();
  const noteKeyMap = new Map(
    localNotes.map(n => [`${n.folderId}::${String(n.title || '').trim().toLowerCase()}`, n])
  );
  const fallbackFolder = localFolders.find(f => !f.locked && f.mode !== 'vault') || null;
  let restoredNotes = 0;

  for (const rn of safe.notes) {
    const targetFid = remoteToLocalFolder.get(rn.folderId) ?? fallbackFolder?.id;
    if (targetFid == null) continue;
    const key = `${targetFid}::${String(rn.title || '').trim().toLowerCase()}`;
    const existing = noteKeyMap.get(key);
    if (!existing) {
      await db.notes.add({
        folderId: targetFid,
        title: rn.title || 'Restored Note',
        body: rn.body || '',
        subject: rn.subject || 'General',
        blocks: rn.blocks || [],
        flashcards: rn.flashcards || [],
        quiz: rn.quiz || [],
        pinned: Boolean(rn.pinned),
        trashed: false,
        createdAt: rn.createdAt || Date.now(),
        updatedAt: rn.updatedAt || Date.now(),
      });
      restoredNotes += 1;
    } else if ((rn.updatedAt || 0) > (existing.updatedAt || 0)) {
      await db.notes.update(existing.id, {
        body: rn.body,
        blocks: rn.blocks,
        flashcards: rn.flashcards,
        quiz: rn.quiz,
        updatedAt: rn.updatedAt,
      });
      restoredNotes += 1;
    }
  }

  const existingPlanner = await db.plannerItems.toArray().catch(() => []);
  const plannerKeys = new Set(
    existingPlanner.map(p => p.externalUid || `${p.dateKey}::${String(p.title || '').toLowerCase()}`)
  );
  for (const rp of safe.plannerItems) {
    const pk = rp.externalUid || `${rp.dateKey}::${String(rp.title || '').toLowerCase()}`;
    if (!plannerKeys.has(pk)) {
      const { id: _id, ...rest } = rp;
      await db.plannerItems.add(rest).catch(() => {});
      plannerKeys.add(pk);
    }
  }

  // Restore Courses (mapping remote folderId -> local folderId)
  const existingCourses = await db.courses.toArray().catch(() => []);
  const courseByKey = new Set(
    existingCourses.map(c => `${String(c.code || '').trim().toLowerCase()}::${String(c.name || '').trim().toLowerCase()}`)
  );
  const remoteToLocalCourse = new Map();
  let restoredCourses = 0;
  for (const rc of safe.courses || []) {
    const ck = `${String(rc.code || '').trim().toLowerCase()}::${String(rc.name || '').trim().toLowerCase()}`;
    const existingMatch = existingCourses.find(
      c => `${String(c.code || '').trim().toLowerCase()}::${String(c.name || '').trim().toLowerCase()}` === ck
    );
    if (existingMatch) {
      if (rc.id != null) remoteToLocalCourse.set(rc.id, existingMatch.id);
      continue;
    }
    if (!courseByKey.has(ck)) {
      const { id: oldCid, folderId: oldFid, ...rest } = rc;
      const newCid = await db.courses
        .add({
          ...rest,
          folderId: oldFid != null ? remoteToLocalFolder.get(oldFid) ?? null : null,
        })
        .catch(() => null);
      if (newCid != null && oldCid != null) remoteToLocalCourse.set(oldCid, newCid);
      courseByKey.add(ck);
      restoredCourses += 1;
    }
  }

  // Restore Syllabi, School Calendars, GEC Schedules & Custom Templates idempotently
  if (Array.isArray(safe.syllabi) && safe.syllabi.length > 0) {
    const curSyl = await db.syllabi.toArray().catch(() => []);
    const sylKeys = new Set(curSyl.map(s => `${String(s.code || '').toLowerCase()}::${String(s.name || '').toLowerCase()}`));
    for (const rs of safe.syllabi) {
      const sk = `${String(rs.code || '').toLowerCase()}::${String(rs.name || '').toLowerCase()}`;
      if (!sylKeys.has(sk)) {
        const { id: _id, courseId: oldCid, folderId: oldFid, ...rest } = rs;
        await db.syllabi
          .add({
            ...rest,
            courseId: oldCid != null ? remoteToLocalCourse.get(oldCid) ?? null : null,
            folderId: oldFid != null ? remoteToLocalFolder.get(oldFid) ?? null : null,
          })
          .catch(() => {});
        sylKeys.add(sk);
      }
    }
  }

  if (Array.isArray(safe.schoolCalendars) && safe.schoolCalendars.length > 0) {
    const curCals = await db.schoolCalendars.toArray().catch(() => []);
    if (curCals.length === 0) {
      for (const cal of safe.schoolCalendars) {
        const { id: _id, ...rest } = cal;
        await db.schoolCalendars.add(rest).catch(() => {});
      }
    }
  }

  if (Array.isArray(safe.gecSchedules) && safe.gecSchedules.length > 0) {
    const curGec = await db.gecSchedules.toArray().catch(() => []);
    if (curGec.length === 0) {
      for (const gec of safe.gecSchedules) {
        const { id: _id, ...rest } = gec;
        await db.gecSchedules.add(rest).catch(() => {});
      }
    }
  }

  if (Array.isArray(safe.customTemplates) && safe.customTemplates.length > 0) {
    const curTpls = await db.customTemplates.toArray().catch(() => []);
    const tplNames = new Set(curTpls.map(t => String(t.name || '').trim().toLowerCase()));
    for (const rt of safe.customTemplates) {
      const tn = String(rt.name || '').trim().toLowerCase();
      if (tn && !tplNames.has(tn)) {
        const { id: _id, ...rest } = rt;
        await db.customTemplates.add(rest).catch(() => {});
        tplNames.add(tn);
      }
    }
  }

  saveGithubConfig({ gistId: useGistId });
  return { gistId: useGistId, restoredNotes, restoredCourses, folderCount: safe.folders.length };
}

/** Publish a single BaiDrop share bundle as a compact unlisted GitHub Gist (`BAIGIST:<id>`). */
export async function publishBaiDropGist(bundle, { token = null, fetchImpl = fetch } = {}) {
  const cfg = getGithubConfig();
  const useToken = String(token ?? cfg.token).trim();
  if (!useToken) throw new Error('Add your GitHub token in Settings to create short Gist QR links.');
  if (!bundle || bundle.format !== 'notes-by-bai' || !bundle.note) {
    throw new Error('Invalid BaiDrop bundle.');
  }

  const res = await fetchImpl('https://api.github.com/gists', {
    method: 'POST',
    headers: githubHeaders(useToken),
    body: JSON.stringify({
      description: `Notes by Bai Share: ${String(bundle.note.title || 'Study Note').slice(0, 60)}`,
      public: false,
      files: {
        [SHARE_FILENAME]: { content: JSON.stringify(bundle) },
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Could not create share Gist (HTTP ${res.status})`);
  }
  const data = await res.json();
  const gistId = String(data?.id || '').trim();
  if (!gistId) throw new Error('GitHub returned an empty Gist ID.');
  return {
    gistId,
    code: `BAIGIST:${gistId}`,
    htmlUrl: data.html_url || `https://gist.github.com/${gistId}`,
  };
}

/** Parse a `BAIGIST:<id>` code or Gist URL and download its `.bai.json` string (no auth needed!). */
export async function fetchBaiDropGist(rawCodeOrUrl, { fetchImpl = fetch } = {}) {
  const raw = String(rawCodeOrUrl || '').trim();
  const match = /^(?:BAIGIST:|https?:\/\/gist\.github\.com\/(?:[^/]+\/)?)([a-f0-9]{10,64})/i.exec(raw);
  const gistId = match ? match[1] : /^[a-f0-9]{16,64}$/i.test(raw) ? raw : '';
  if (!gistId) throw new Error('Not a valid BAIGIST: code or Gist link.');

  const cfg = getGithubConfig();
  const res = await fetchImpl(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
    method: 'GET',
    headers: githubHeaders(cfg.token || ''),
  });
  if (!res.ok) {
    throw new Error(`Could not fetch shared Gist (HTTP ${res.status})`);
  }
  const gist = await res.json();
  const files = gist?.files ? Object.values(gist.files) : [];
  const target =
    gist?.files?.[SHARE_FILENAME] ||
    files.find(f => /\.bai\.json$/i.test(f?.filename || '')) ||
    files[0];
  if (!target?.content) {
    throw new Error('Shared Gist does not contain a readable .bai.json note.');
  }
  return target.content;
}
