/**
 * bugReporter — Zero-Server Diagnostic Capture, Install Tracking & GitHub Issue Reporter.
 * Never collects Vault data, private notes, or API keys (auto-redacts token patterns).
 */
import { APP_VERSION, GITHUB_REPO } from './appUpdater';

export const INSTALL_ID_KEY = 'aicn:installId:v1';
export const REPORTER_NAME_KEY = 'aicn:reporterName:v1';
const MAX_ERRORS = 15;

const errorRing = [];
let _capturedInstalled = false;

export function sanitizeDiagnosticText(str = '') {
  return String(str || '')
    .replace(/\b(sk-[a-zA-Z0-9_-]{8,}|ghp_[a-zA-Z0-9]{10,}|github_pat_[a-zA-Z0-9_]{10,}|gsk_[a-zA-Z0-9_-]{8,}|AIza[a-zA-Z0-9_-]{12,}|csk-[a-zA-Z0-9_-]{8,}|nvapi-[a-zA-Z0-9_-]{8,})\b/g, '[REDACTED_KEY]')
    .replace(/(Bearer\s+)[a-zA-Z0-9._-]{8,}/gi, '$1[REDACTED]')
    .trim();
}

export function getOrCreateInstallId() {
  try {
    const existing = (localStorage.getItem(INSTALL_ID_KEY) || '').trim();
    if (existing) return existing;
    const suffix = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
    const id = `BAI-${suffix}`;
    localStorage.setItem(INSTALL_ID_KEY, id);
    return id;
  } catch {
    return 'BAI-0000';
  }
}

export function getReporterName() {
  try {
    return (localStorage.getItem(REPORTER_NAME_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setReporterName(name) {
  try {
    localStorage.setItem(REPORTER_NAME_KEY, String(name || '').trim().slice(0, 48));
  } catch {
    // non-fatal
  }
}

export function recordAppError(errorLike, context = 'Runtime') {
  const rawMsg =
    errorLike && typeof errorLike === 'object'
      ? errorLike.message || String(errorLike)
      : String(errorLike || 'Unknown error');
  const rawStack =
    errorLike && typeof errorLike === 'object' && errorLike.stack
      ? String(errorLike.stack).split('\n').slice(0, 6).join('\n')
      : '';
  const entry = {
    at: new Date().toISOString(),
    context: String(context || 'Runtime').slice(0, 60),
    message: sanitizeDiagnosticText(rawMsg).slice(0, 320),
    stack: sanitizeDiagnosticText(rawStack).slice(0, 500),
  };
  errorRing.push(entry);
  if (errorRing.length > MAX_ERRORS) errorRing.shift();
  return entry;
}

export function getRecentAppErrors() {
  return [...errorRing];
}

export function clearAppErrors() {
  errorRing.length = 0;
}

export function installGlobalErrorCapture() {
  if (_capturedInstalled || typeof window === 'undefined') return;
  _capturedInstalled = true;
  window.addEventListener('error', ev => {
    recordAppError(ev?.error || ev?.message || 'Window error', ev?.filename ? `error:${ev.filename.split('/').pop()}:${ev.lineno}` : 'window.error');
  });
  window.addEventListener('unhandledrejection', ev => {
    recordAppError(ev?.reason || 'Unhandled promise rejection', 'unhandledrejection');
  });
}

export function buildBugReportMarkdown({
  title = '',
  description = '',
  screen = '',
  extraError = null,
} = {}) {
  const installId = getOrCreateInstallId();
  const reporter = getReporterName() || 'Anonymous Friend';
  const ua =
    typeof navigator !== 'undefined' ? String(navigator.userAgent || '').slice(0, 140) : 'Node/Test';
  const errors = [...errorRing];
  if (extraError) {
    errors.push(
      typeof extraError === 'string'
        ? { at: new Date().toISOString(), context: 'Crash', message: sanitizeDiagnosticText(extraError).slice(0, 320), stack: '' }
        : {
            at: new Date().toISOString(),
            context: extraError.context || 'Crash',
            message: sanitizeDiagnosticText(extraError.message || String(extraError)).slice(0, 320),
            stack: sanitizeDiagnosticText(extraError.stack || '').slice(0, 400),
          }
    );
  }
  const recentBlock =
    errors.length > 0
      ? errors
          .slice(-5)
          .map(
            (e, i) =>
              `[${i + 1}] (${e.at}) [${e.context}] ${e.message}${e.stack ? `\n    ${e.stack.replace(/\n/g, '\n    ')}` : ''}`
          )
          .join('\n')
      : '(No runtime errors recorded in this session)';

  return [
    `**Reporter:** ${reporter} (\`${installId}\`)`,
    `**App Version:** v${APP_VERSION}`,
    screen ? `**Screen / Feature:** ${screen}` : null,
    `**Environment:** \`${ua}\``,
    '',
    '### What happened',
    sanitizeDiagnosticText(description || title || '(Describe what happened here)'),
    '',
    '### Diagnostic Error Log',
    '```text',
    recentBlock,
    '```',
  ]
    .filter(line => line !== null)
    .join('\n');
}

export function buildGitHubIssueUrl({
  title = '',
  description = '',
  screen = '',
  extraError = null,
  repo = GITHUB_REPO,
} = {}) {
  const installId = getOrCreateInstallId();
  const cleanTitle = sanitizeDiagnosticText(
    title || (extraError ? `Crash: ${String(extraError.message || extraError).slice(0, 60)}` : 'Bug report from Notes by Bai')
  ).slice(0, 90);
  const fullTitle = `[v${APP_VERSION} · ${installId}] ${cleanTitle}`;
  const body = buildBugReportMarkdown({ title, description, screen, extraError }).slice(0, 3200);
  return `https://github.com/${repo}/issues/new?labels=bug&title=${encodeURIComponent(fullTitle)}&body=${encodeURIComponent(body)}`;
}

export async function shareOrCopyBugReport(opts = {}) {
  const title = `[Notes by Bai v${APP_VERSION}] Bug Report (${getOrCreateInstallId()})`;
  const text = buildBugReportMarkdown(opts);
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      return 'shared';
    } catch {
      // fall through to clipboard if user dismissed or WebView declined share
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(`${title}\n\n${text}`);
    return 'copied';
  }
  throw new Error('Could not access clipboard or share sheet.');
}
