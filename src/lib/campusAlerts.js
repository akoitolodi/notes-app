/**
 * campusAlerts — Shared Campus / Department No-Classes & Advisory Feed Engine.
 *
 * Designed for universities where announcements happen primarily on Facebook Pages:
 * - Zero-login public JSON feed (`campus-alerts.json` in repo) fetched & cached silently.
 * - Smart Scope filtering: University-wide (`ALL`), College/Dept (`CCS`, `CON`, `COE`, `CBA`, `CAS`, `CED`, `COL`),
 *   plus auto-inferred department from enrolled course codes & explicit course mentions.
 * - 3 Advisory Types:
 *   1. `no_classes` (full-day suspension -> mutes class alarms + marks Calendar)
 *   2. `online_async` (shifted online/async -> keeps alarms + labels "Online/Async")
 *   3. `partial_suspension` (suspends classes starting at `afterTime`, e.g. "13:00")
 * - Trusted Publisher Broadcast: classmates with a saved GitHub token can 1-tap share from FB,
 *   scan memo photo/text with AI, and commit directly to `campus-alerts.json`.
 */
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { aiText, aiVision } from './aiCore';
import { extractDocument } from './docImporter';
import { localDateKey } from '../store/db';
import { GITHUB_REPO } from './appUpdater';
import { parseJsonObject } from '../../shared/aiParsers.js';

export const CAMPUS_FEED_URL = `https://raw.githubusercontent.com/${GITHUB_REPO}/main/campus-alerts.json`;
export const CAMPUS_ALERTS_CACHE_KEY = 'aicn:campusAlertsCache:v1';
export const CAMPUS_ALERTS_LOCAL_KEY = 'aicn:campusAlertsLocal:v1';
export const CAMPUS_DEPT_KEY = 'aicn:studentDept:v1';
export const CAMPUS_SEEN_IDS_KEY = 'aicn:seenCampusAlertIds:v1';

export const CAMPUS_DEPTS = [
  { code: 'ALL', label: 'All University Only' },
  { code: 'CCS', label: 'CCS · Computer Studies (IT / CS)' },
  { code: 'CON', label: 'CON · Nursing & Allied Health' },
  { code: 'COE', label: 'COE · Engineering & Architecture' },
  { code: 'CBA', label: 'CBA · Business & Accountancy' },
  { code: 'CAS', label: 'CAS · Arts & Sciences' },
  { code: 'CED', label: 'CED · Teacher Education' },
  { code: 'COL', label: 'COL · Law & Criminology' },
];

export const ADVISORY_TYPES = [
  { id: 'no_classes', label: 'No Classes (Suspended)', short: 'NO CLASSES' },
  { id: 'online_async', label: 'Shifted to Online / Async', short: 'ONLINE / ASYNC' },
  { id: 'partial_suspension', label: 'Partial / Afternoon Suspension', short: 'PARTIAL SUSPENSION' },
];

const listeners = new Set();

function notifyCampusListeners(alerts) {
  for (const fn of listeners) {
    try {
      fn(alerts);
    } catch {
      // non-fatal subscriber error
    }
  }
}

export function subscribeCampusAlerts(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  try {
    fn(getCachedCampusAlerts());
  } catch {
    // ignore
  }
  return () => listeners.delete(fn);
}

export function getStudentDepartment() {
  try {
    const raw = (localStorage.getItem(CAMPUS_DEPT_KEY) || 'CCS').trim().toUpperCase();
    return CAMPUS_DEPTS.some(d => d.code === raw) ? raw : 'CCS';
  } catch {
    return 'CCS';
  }
}

export function setStudentDepartment(code) {
  const norm = String(code || 'ALL').trim().toUpperCase();
  const safe = CAMPUS_DEPTS.some(d => d.code === norm) ? norm : 'ALL';
  try {
    localStorage.setItem(CAMPUS_DEPT_KEY, safe);
  } catch {
    // ignore
  }
  notifyCampusListeners(getCachedCampusAlerts());
  return safe;
}

/** Infer likely College/Department from enrolled course codes (e.g. NET 101A, CCS 105 -> CCS). */
export function inferDepartmentFromCourses(courses = []) {
  const hay = (courses || [])
    .map(c => `${c?.code || ''} ${c?.name || ''}`)
    .join(' ')
    .toUpperCase();
  if (/\b(?:CCS|CS|IT|IPT|NET|HCI|WEB|SYS|DBMS|SE|PROGRAMMING|NETWORKING)\b/.test(hay)) return 'CCS';
  if (/\b(?:NCM|NURS|ANAT|PHARM|MEDSURG|BIOETH)\b/.test(hay)) return 'CON';
  if (/\b(?:CE|ME|EE|ECE|ARCH|ENGR|THERMO|STATICS)\b/.test(hay)) return 'COE';
  if (/\b(?:ACCTG|ACCT|BUS|FIN|MKTG|BM|ECON|ENTREP)\b/.test(hay)) return 'CBA';
  if (/\b(?:EDUC|PED|TEACH|PROFED|PATH\s*FIT)\b/.test(hay)) return 'CED';
  if (/\b(?:LAW|CRIM|CONSTI|OBLICON|POLSCI)\b/.test(hay)) return 'COL';
  return '';
}

function normalizeDateStr(d) {
  const s = String(d || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) return localDateKey(new Date(parsed));
  return localDateKey();
}

export function normalizeCampusAlert(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const date = normalizeDateStr(raw.date);
  const endDate = raw.endDate && /^\d{4}-\d{2}-\d{2}$/.test(String(raw.endDate).trim())
    ? String(raw.endDate).trim()
    : date;
  const type = ['no_classes', 'online_async', 'partial_suspension'].includes(raw.type)
    ? raw.type
    : 'no_classes';
  const afterTime =
    type === 'partial_suspension' && /^\d{1,2}:\d{2}$/.test(String(raw.afterTime || '').trim())
      ? String(raw.afterTime).trim().padStart(5, '0')
      : type === 'partial_suspension'
        ? '12:00'
        : '';
  const scope = String(raw.scope || 'ALL').trim().toUpperCase() || 'ALL';
  const title = String(raw.title || 'Campus Advisory').trim().slice(0, 120);
  const id = String(raw.id || `${date}_${type}_${scope}_${title.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 16)}`);

  return {
    id,
    title,
    type,
    date,
    endDate: endDate < date ? date : endDate,
    afterTime,
    scope,
    summary: String(raw.summary || '').trim().slice(0, 320),
    sourceLabel: String(raw.sourceLabel || 'HNU Official / Department Advisory').trim().slice(0, 80),
    publishedBy: String(raw.publishedBy || '').trim().slice(0, 48),
    createdAt: Number(raw.createdAt) || Date.now(),
  };
}

export function mergeCampusAlerts(remote = [], local = []) {
  const byId = new Map();
  for (const r of [...(remote || []), ...(local || [])]) {
    const norm = normalizeCampusAlert(r);
    if (!norm) continue;
    byId.set(norm.id, norm);
  }
  return [...byId.values()].sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : b.date.localeCompare(a.date)));
}

export function getCachedCampusAlerts() {
  try {
    const rawRemote = localStorage.getItem(CAMPUS_ALERTS_CACHE_KEY);
    const rawLocal = localStorage.getItem(CAMPUS_ALERTS_LOCAL_KEY);
    const remoteList = rawRemote ? JSON.parse(rawRemote)?.alerts || [] : [];
    const localList = rawLocal ? JSON.parse(rawLocal) : [];
    return mergeCampusAlerts(remoteList, localList);
  } catch {
    return [];
  }
}

export function alertAppliesToStudent(alert, studentDept = getStudentDepartment(), courses = []) {
  if (!alert) return false;
  const scope = String(alert.scope || 'ALL').trim().toUpperCase();
  if (!scope || scope === 'ALL' || scope === 'UNIVERSITY' || scope === 'HNU') return true;

  const userDept = String(studentDept || 'ALL').trim().toUpperCase();
  const inferred = inferDepartmentFromCourses(courses);
  const myDepts = new Set([userDept, inferred].filter(d => d && d !== 'ALL'));

  const tokens = scope.split(/[\s,/|]+/).map(t => t.trim()).filter(Boolean);
  for (const tk of tokens) {
    if (myDepts.has(tk)) return true;
  }

  // Also check explicit course code mentions in scope or title (e.g. "NET 101A")
  const hay = `${scope} ${alert.title || ''}`.toUpperCase();
  for (const c of courses || []) {
    const code = String(c?.code || '').trim().toUpperCase();
    if (code && code.length >= 3 && hay.includes(code)) return true;
  }

  return false;
}

function parseTimeMinutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Determine whether a class meeting at (dateKey, startMin) should be muted or flagged Online/Async. */
export function evaluateCampusAdvisoryForClass(
  alerts = [],
  { dateKey, startMin = null, studentDept = getStudentDepartment(), courses = [] } = {}
) {
  if (!dateKey || !Array.isArray(alerts) || alerts.length === 0) {
    return { action: 'none', alert: null };
  }
  for (const alert of alerts) {
    if (!alert || !alertAppliesToStudent(alert, studentDept, courses)) continue;
    const start = alert.date;
    const end = alert.endDate || alert.date;
    if (dateKey < start || dateKey > end) continue;

    if (alert.type === 'no_classes') {
      return { action: 'mute', alert };
    }
    if (alert.type === 'partial_suspension') {
      const cutoffMin = parseTimeMinutes(alert.afterTime || '12:00');
      if (cutoffMin == null || startMin == null || startMin >= cutoffMin) {
        return { action: 'mute', alert };
      }
      continue;
    }
    if (alert.type === 'online_async') {
      return { action: 'online', alert };
    }
  }
  return { action: 'none', alert: null };
}

export function getTodayAndUpcomingCampusAlerts(
  alerts = getCachedCampusAlerts(),
  studentDept = getStudentDepartment(),
  courses = [],
  todayKey = localDateKey()
) {
  const relevant = (alerts || []).filter(a => a && alertAppliesToStudent(a, studentDept, courses));
  const todayAlert =
    relevant.find(a => todayKey >= a.date && todayKey <= (a.endDate || a.date)) || null;
  const upcomingAlerts = relevant
    .filter(a => (a.endDate || a.date) >= todayKey && a.id !== todayAlert?.id)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 6);
  return { todayAlert, upcomingAlerts, relevant };
}

/** Deterministic offline FB memo parser fallback (handles suspension, online shift, afternoon cutoff, depts). */
export function parseCampusMemoOffline(text = '', now = new Date()) {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim();
  const lower = clean.toLowerCase();

  let type = 'no_classes';
  let afterTime = '';
  if (/\b(?:afternoon|evening)\s+class(?:es)?\b|\bstarting\s+(?:\d{1,2}(?::\d{2})?\s*(?:pm|a\.m\.|p\.m\.)|noon|12:00)\b|\bfrom\s+\d{1,2}(?::\d{2})?\s*pm\b/i.test(clean)) {
    type = 'partial_suspension';
    const tm = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)\b/i.exec(clean);
    if (tm) {
      let hr = Number(tm[1]);
      const min = Number(tm[2] || 0);
      const isPm = /pm|p\.m\./i.test(tm[3]);
      if (isPm && hr < 12) hr += 12;
      if (!isPm && hr === 12) hr = 0;
      afterTime = `${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    } else {
      afterTime = '13:00';
    }
  } else if (/\b(?:shift(?:ed|ing)?\s+to\s+online|online\s+class(?:es)?|asynchronous|async|work[- ]from[- ]home|virtual\s+modality|modular)\b/i.test(clean)) {
    type = 'online_async';
  }

  let scope = 'ALL';
  if (/\b(?:CCS|college\s+of\s+computer|BSIT|BSCS|IT\s+dept)\b/i.test(clean)) scope = 'CCS';
  else if (/\b(?:CON|college\s+of\s+nursing|BSN)\b/i.test(clean)) scope = 'CON';
  else if (/\b(?:COE|college\s+of\s+engineering)\b/i.test(clean)) scope = 'COE';
  else if (/\b(?:CBA|college\s+of\s+business|accountancy)\b/i.test(clean)) scope = 'CBA';
  else if (/\b(?:CED|college\s+of\s+education)\b/i.test(clean)) scope = 'CED';
  else if (/\b(?:CAS|college\s+of\s+arts)\b/i.test(clean)) scope = 'CAS';
  else if (/\b(?:COL|college\s+of\s+law|criminology)\b/i.test(clean)) scope = 'COL';

  let date = localDateKey(now);
  if (/\btomorrow\b/i.test(lower)) {
    const tom = new Date(now.getTime() + 86400000);
    date = localDateKey(tom);
  } else {
    const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(clean);
    if (iso) {
      date = iso[1];
    } else {
      const mNames = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec';
      const dm = new RegExp(`\\b(${mNames})\\.?\\s+(\\d{1,2})(?:\\s*,?\\s*(\\d{4}))?\\b`, 'i').exec(clean);
      if (dm) {
        const y = dm[3] ? Number(dm[3]) : now.getFullYear();
        const candidate = Date.parse(`${dm[1]} ${dm[2]}, ${y}`);
        if (Number.isFinite(candidate)) date = localDateKey(new Date(candidate));
      }
    }
  }

  const firstLine = clean.split('\n').map(l => l.trim()).find(Boolean) || '';
  const defaultTitle =
    type === 'online_async'
      ? 'Classes Shifted to Online / Async'
      : type === 'partial_suspension'
        ? `Classes Suspended Starting ${afterTime || '13:00'}`
        : 'Suspension of Classes / No Classes';

  return normalizeCampusAlert({
    title: firstLine.length >= 8 && firstLine.length <= 90 ? firstLine : defaultTitle,
    type,
    date,
    endDate: date,
    afterTime,
    scope,
    summary: clean.slice(0, 260),
    sourceLabel: 'Facebook Memo',
  });
}

/** Parse a Facebook memo photo, PDF, or text post into a structured Campus Alert. */
export async function parseCampusMemoWithAI({
  file = null,
  imageDataUrl = '',
  pastedText = '',
  signal = null,
} = {}) {
  const todayStr = localDateKey();
  let imgUrl = String(imageDataUrl || '').trim();
  let text = String(pastedText || '').trim();

  if (file) {
    const fname = file.name || '';
    if (/^image\//i.test(file.type || '') || /\.(png|jpe?g|webp|gif|heic)$/i.test(fname)) {
      imgUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || ''));
        r.onerror = () => reject(new Error('Could not read memo image.'));
        r.readAsDataURL(file);
      });
    } else {
      const doc = await extractDocument(file);
      text = String(doc?.markdown || '').trim();
    }
  }

  if (!imgUrl && !text) {
    throw new Error('Attach a memo photo/file or paste the Facebook post text first.');
  }

  const sys = `You extract official university/college Facebook memos into a structured Campus Advisory JSON object.
Today's date is ${todayStr}.
Rules:
1. "type":
   - "no_classes" for full-day class suspension, holiday, or campus closure.
   - "online_async" if in-person classes shift to online, virtual, or asynchronous modality.
   - "partial_suspension" if only afternoon/evening classes or classes after a specific time are suspended (set "afterTime" in 24h HH:MM e.g. "13:00").
2. "scope": "ALL" if university-wide, or department code ("CCS", "CON", "COE", "CBA", "CAS", "CED", "COL") if only for one college/department.
3. Resolve relative dates ("today", "tomorrow", "Monday") relative to ${todayStr} into YYYY-MM-DD.

OUTPUT ONLY VALID JSON:
{
  "title": "Short clear headline (e.g. Typhoon Class Suspension)",
  "type": "no_classes",
  "date": "${todayStr}",
  "endDate": "${todayStr}",
  "afterTime": "",
  "scope": "ALL",
  "summary": "1-2 concise sentences explaining who is affected and instructions",
  "sourceLabel": "HNU Official / Department FB"
}`;

  try {
    const raw = imgUrl
      ? await aiVision({
          system: sys,
          user: text
            ? `Read this official memo image and accompanying post text:\n${text.slice(0, 2000)}`
            : 'Read this official school/department Facebook memo image and extract the advisory JSON.',
          imageDataUrl: imgUrl,
          maxTokens: 900,
          signal,
        })
      : await aiText({
          system: sys,
          user: `Facebook Post / Memo Text:\n---\n${text.slice(0, 4000)}\n---`,
          maxTokens: 900,
          task: 'fast',
          signal,
        });
    const parsed = parseJsonObject(raw);
    const normalized = normalizeCampusAlert(parsed);
    if (normalized) return normalized;
  } catch (err) {
    if (err?.isCancelled) throw err;
    if (!text) throw err;
  }

  return parseCampusMemoOffline(text);
}

/** Save a personal campus alert locally and trigger calendar + alarm updates. */
export async function saveLocalCampusAlert(alert) {
  const norm = normalizeCampusAlert(alert);
  if (!norm) throw new Error('Invalid campus alert.');
  let current = [];
  try {
    current = JSON.parse(localStorage.getItem(CAMPUS_ALERTS_LOCAL_KEY) || '[]');
    if (!Array.isArray(current)) current = [];
  } catch {
    current = [];
  }
  const filtered = current.filter(a => a && a.id !== norm.id);
  const nextLocal = [norm, ...filtered].slice(0, 30);
  try {
    localStorage.setItem(CAMPUS_ALERTS_LOCAL_KEY, JSON.stringify(nextLocal));
  } catch {
    // ignore
  }
  const merged = getCachedCampusAlerts();
  notifyCampusListeners(merged);
  return norm;
}

async function fetchJsonText(url) {
  if (Capacitor.isNativePlatform?.() && CapacitorHttp?.get) {
    const res = await CapacitorHttp.get({ url, connectTimeout: 8000, readTimeout: 8000 });
    if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
    return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  }
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.text();
}

/** Fetch public `campus-alerts.json` silently, merge with local alerts, cache & detect newly posted advisories. */
export async function syncCampusAlertsFeed({
  force = false,
  maxAgeMs = 30 * 60 * 1000,
  feedUrl = CAMPUS_FEED_URL,
  fetchTextImpl = fetchJsonText,
} = {}) {
  let cachedObj = null;
  try {
    const raw = localStorage.getItem(CAMPUS_ALERTS_CACHE_KEY);
    cachedObj = raw ? JSON.parse(raw) : null;
  } catch {
    cachedObj = null;
  }

  if (!force && cachedObj?.syncedAt && Date.now() - Number(cachedObj.syncedAt) < maxAgeMs) {
    return { alerts: getCachedCampusAlerts(), newAlerts: [], fromCache: true };
  }

  const txt = await fetchTextImpl(feedUrl);
  const parsed = JSON.parse(txt);
  const remoteAlerts = Array.isArray(parsed?.alerts)
    ? parsed.alerts.map(normalizeCampusAlert).filter(Boolean)
    : [];

  let seenSet = new Set();
  try {
    const seenArr = JSON.parse(localStorage.getItem(CAMPUS_SEEN_IDS_KEY) || '[]');
    if (Array.isArray(seenArr)) seenSet = new Set(seenArr);
  } catch {
    seenSet = new Set();
  }

  const newAlerts = remoteAlerts.filter(a => !seenSet.has(a.id));
  remoteAlerts.forEach(a => seenSet.add(a.id));

  try {
    localStorage.setItem(
      CAMPUS_ALERTS_CACHE_KEY,
      JSON.stringify({ syncedAt: Date.now(), alerts: remoteAlerts })
    );
    localStorage.setItem(CAMPUS_SEEN_IDS_KEY, JSON.stringify([...seenSet].slice(-200)));
  } catch {
    // non-fatal
  }

  const merged = getCachedCampusAlerts();
  notifyCampusListeners(merged);
  return { alerts: merged, newAlerts, fromCache: false };
}

/** Broadcast a scanned memo directly to `campus-alerts.json` in GitHub so all classmates auto-sync. */
export async function publishCampusAlertToGitHub(
  alert,
  { token, repo = GITHUB_REPO, branch = 'main', fetchImpl = fetch } = {}
) {
  const cleanTok = String(token || '').trim();
  if (!cleanTok) {
    throw new Error('Add a GitHub Token in Settings to broadcast campus memos to classmates.');
  }
  const norm = normalizeCampusAlert(alert);
  if (!norm) throw new Error('Invalid campus alert data.');

  const apiUrl = `https://api.github.com/repos/${repo}/contents/campus-alerts.json`;
  const headers = {
    Authorization: `Bearer ${cleanTok}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };

  let existingAlerts = [];
  let sha = undefined;
  const getRes = await fetchImpl(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
  if (getRes.ok) {
    const fileMeta = await getRes.json();
    sha = fileMeta.sha;
    try {
      const b64 = String(fileMeta.content || '').replace(/\s+/g, '');
      const decoded = atob(b64);
      const bytes = Uint8Array.from(decoded, c => c.charCodeAt(0));
      const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes));
      if (Array.isArray(parsed?.alerts)) {
        existingAlerts = parsed.alerts.map(normalizeCampusAlert).filter(Boolean);
      }
    } catch {
      existingAlerts = [];
    }
  } else if (getRes.status !== 404) {
    throw new Error(`Could not read campus-alerts.json (HTTP ${getRes.status})`);
  }

  const cutoffMs = Date.now() - 45 * 86400000;
  const nextAlerts = [
    norm,
    ...existingAlerts.filter(a => a.id !== norm.id && (a.createdAt || Date.now()) >= cutoffMs),
  ].slice(0, 40);

  const payloadObj = {
    version: 1,
    school: 'HNU',
    updatedAt: new Date().toISOString(),
    alerts: nextAlerts,
  };
  const jsonStr = JSON.stringify(payloadObj, null, 2);
  const utf8Bytes = new TextEncoder().encode(jsonStr);
  let bin = '';
  for (let i = 0; i < utf8Bytes.length; i++) bin += String.fromCharCode(utf8Bytes[i]);
  const encodedContent = btoa(bin);

  const putRes = await fetchImpl(apiUrl, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: `Campus Advisory (${norm.date}): ${norm.title}`,
      content: encodedContent,
      branch,
      ...(sha ? { sha } : {}),
    }),
  });
  if (!putRes.ok) {
    const errText = await putRes.text().catch(() => '');
    throw new Error(
      putRes.status === 403 || putRes.status === 401
        ? 'GitHub token lacks write access to repository contents.'
        : `Broadcast failed (HTTP ${putRes.status}): ${errText.slice(0, 120)}`
    );
  }

  // Also cache locally immediately so the publisher sees it right away
  try {
    localStorage.setItem(
      CAMPUS_ALERTS_CACHE_KEY,
      JSON.stringify({ syncedAt: Date.now(), alerts: nextAlerts })
    );
  } catch {
    // ignore
  }
  await saveLocalCampusAlert(norm);
  return { alert: norm, totalPublished: nextAlerts.length };
}
