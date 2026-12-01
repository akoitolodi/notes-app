/**
 * appUpdater.js — In-App GitHub Release Update Checker for Notes by Bai.
 */

export const APP_VERSION = '4.0.1';
export const GITHUB_REPO = 'akoitolodi/notes-app';
export const UPDATE_CACHE_KEY = 'aicn:lastUpdateCheck:v1';
export const UPDATE_DISMISS_KEY = 'aicn:dismissedUpdateTag:v1';

/** Compare two semantic versions (`"2.7.1"`, `"v3.0.0"`). Returns `-1`, `0`, or `1`. */
export function compareSemver(a, b) {
  const parse = v =>
    String(v || '')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map(n => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

/** Check GitHub Releases `/latest` for a newer signed APK build. */
export async function checkForAppUpdate({
  currentVersion = APP_VERSION,
  repo = GITHUB_REPO,
  token = '',
  fetchImpl = fetch,
} = {}) {
  const headers = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${String(token).trim()}`;

  const res = await fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
    method: 'GET',
    headers,
  });
  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? 'No published release found yet (add a GitHub token if repo is private).'
        : `Update check failed (HTTP ${res.status})`
    );
  }
  const rel = await res.json();
  const latestTag = String(rel?.tag_name || '').trim();
  const latestVersion = latestTag.replace(/^v/i, '') || currentVersion;
  const assets = Array.isArray(rel?.assets) ? rel.assets : [];
  const apkAsset =
    assets.find(a => /\.apk$/i.test(a?.name || '')) ||
    assets.find(a => a?.browser_download_url) ||
    null;

  return {
    hasUpdate: compareSemver(latestVersion, currentVersion) > 0,
    currentVersion,
    latestVersion,
    tagName: latestTag || `v${latestVersion}`,
    releaseName: String(rel?.name || latestTag || `v${latestVersion}`),
    notes: String(rel?.body || '').trim(),
    downloadUrl: apkAsset?.browser_download_url || rel?.html_url || '',
    releaseUrl: rel?.html_url || `https://github.com/${repo}/releases`,
    publishedAt: rel?.published_at || '',
  };
}

/** Read cached release check result, re-evaluating hasUpdate against current APP_VERSION. */
export function getCachedUpdateInfo(currentVersion = APP_VERSION) {
  try {
    const raw = localStorage.getItem(UPDATE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.latestVersion) return null;
    return {
      ...parsed,
      currentVersion,
      hasUpdate: compareSemver(parsed.latestVersion, currentVersion) > 0,
    };
  } catch {
    return null;
  }
}

export function dismissUpdateVersion(version) {
  try {
    localStorage.setItem(UPDATE_DISMISS_KEY, String(version || '').replace(/^v/i, '').trim());
  } catch {
    // ignore
  }
}

export function isUpdateDismissed(version) {
  try {
    const clean = String(version || '').replace(/^v/i, '').trim();
    if (!clean) return false;
    return localStorage.getItem(UPDATE_DISMISS_KEY) === clean;
  } catch {
    return false;
  }
}

/**
 * Silent cached startup update checker (defaults to checking GitHub Releases at most once every 6 hours).
 * Never throws so offline or private-repo startup stays clean.
 */
export async function checkForAppUpdateAuto({
  maxAgeMs = 6 * 3600 * 1000,
  currentVersion = APP_VERSION,
  repo = GITHUB_REPO,
  token = '',
  fetchImpl = fetch,
} = {}) {
  const cached = getCachedUpdateInfo(currentVersion);
  if (cached && cached.checkedAt && Date.now() - Number(cached.checkedAt) < maxAgeMs) {
    return cached;
  }
  try {
    const res = await checkForAppUpdate({ currentVersion, repo, token, fetchImpl });
    const stamped = { ...res, checkedAt: Date.now() };
    try {
      localStorage.setItem(UPDATE_CACHE_KEY, JSON.stringify(stamped));
    } catch {
      // non-fatal
    }
    return stamped;
  } catch {
    return cached;
  }
}
