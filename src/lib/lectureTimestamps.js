/**
 * lectureTimestamps — Pure helpers for timestamped lecture bookmarks ([MM:SS] / [H:MM:SS]),
 * outline extraction, and merging timestamp markers into saved lecture Markdown notes.
 */

export function formatTimestamp(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(rem).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Parse "[04:12]", "04:12", or "[1:02:05]" into integer seconds, or null if invalid. */
export function parseTimestampToSeconds(raw) {
  const clean = String(raw || '').trim().replace(/^\[|\]$/g, '');
  const parts = clean.split(':');
  if (parts.length !== 2 && parts.length !== 3) return null;
  if (!parts.every(p => /^\d{1,2}$/.test(p))) return null;
  const nums = parts.map(Number);
  if (parts.length === 2) {
    const [m, s] = nums;
    if (s >= 60) return null;
    return m * 60 + s;
  }
  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) return null;
  return h * 3600 + m * 60 + s;
}

/** Extract ordered timestamp markers from any Markdown note body. */
export function extractTimestampsFromMarkdown(markdown = '') {
  const lines = String(markdown || '').split(/\r?\n/);
  const out = [];
  const re = /\[(\d{1,2}:\d{2}(?::\d{2})?)\]/;
  for (let i = 0; i < lines.length; i += 1) {
    const m = re.exec(lines[i]);
    if (!m) continue;
    const seconds = parseTimestampToSeconds(m[1]);
    if (seconds == null) continue;
    const lineText = lines[i]
      .replace(/^[-*•]\s+/, '')
      .replace(re, '')
      .replace(/\s+/g, ' ')
      .trim();
    out.push({
      label: formatTimestamp(seconds),
      seconds,
      lineIndex: i,
      lineText: lineText || `Marker at ${formatTimestamp(seconds)}`,
    });
  }
  return out;
}

/**
 * Append a clean "## Lecture Timeline" section to a formatted lecture note if markers were stamped.
 */
export function appendTimestampMarkersToNotes(noteBody = '', markers = []) {
  const base = String(noteBody || '').trim();
  const valid = (markers || [])
    .filter(m => m && Number.isFinite(Number(m.seconds)))
    .sort((a, b) => Number(a.seconds) - Number(b.seconds));
  if (valid.length === 0) return base;

  const lines = valid.map(m => {
    const tag = formatTimestamp(m.seconds);
    const label = String(m.label || 'Key moment').trim();
    return `- [${tag}] ${label}`;
  });

  if (/^##\s+Lecture Timeline\b/im.test(base)) {
    return `${base}\n${lines.join('\n')}`;
  }
  return `${base}\n\n## Lecture Timeline\n${lines.join('\n')}`;
}
