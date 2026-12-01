/**
 * videoPlayer — Pure 4-tier universal video URL parser & study-player helpers
 * (YouTube, Google Drive, Vimeo, Loom, Dailymotion, Streamable, OneDrive, direct media streams, and VLC-style fallback).
 */

const DIRECT_MEDIA_RE = /\.(mp4|webm|mov|m4v|ogv|ogg|m3u8|mp3|m4a)(?:$|[?#])/i;
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_LIST_RE = /^[A-Za-z0-9_-]{10,}$/;
const KNOWN_VIDEO_PROVIDERS = new Set([
  'youtube',
  'gdrive',
  'vimeo',
  'loom',
  'dailymotion',
  'streamable',
  'onedrive',
]);

/**
 * Parse a timestamp query/hash parameter ("90", "90s", "2m15s", "1h2m3s", "04:12")
 * into non-negative integer seconds.
 */
export function parseTimeParam(raw) {
  const s = String(raw || '').trim();
  if (!s) return 0;

  if (/^\d+$/.test(s)) {
    return Math.max(0, parseInt(s, 10));
  }

  // Colon format: MM:SS or H:MM:SS
  if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(s)) {
    const parts = s.split(':').map(Number);
    if (parts.length === 2) {
      const [m, sec] = parts;
      return sec < 60 ? m * 60 + sec : 0;
    }
    const [h, m, sec] = parts;
    return m < 60 && sec < 60 ? h * 3600 + m * 60 + sec : 0;
  }

  // HMS format: 1h2m3s / 2m15s / 45s
  const hms = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i.exec(s);
  if (hms && (hms[1] || hms[2] || hms[3])) {
    const h = Number(hms[1] || 0);
    const m = Number(hms[2] || 0);
    const sec = Number(hms[3] || 0);
    return h * 3600 + m * 60 + sec;
  }

  return 0;
}

function extractYoutubeId(parsed) {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if (host === 'youtu.be') {
    const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
    return YOUTUBE_ID_RE.test(seg) ? seg : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = parsed.searchParams.get('v');
    if (v && YOUTUBE_ID_RE.test(v)) return v;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (
      parts.length >= 2 &&
      (parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'embed' || parts[0] === 'v') &&
      YOUTUBE_ID_RE.test(parts[1])
    ) {
      return parts[1];
    }
  }
  return null;
}

function extractYoutubePlaylistId(parsed) {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com' && host !== 'youtu.be') return null;
  const list = parsed.searchParams.get('list');
  return list && YOUTUBE_LIST_RE.test(list) ? list : null;
}

function extractDriveId(parsed) {
  if (!/^(?:drive|docs)\.google\.com$/i.test(parsed.hostname)) return null;
  const m = /\/file\/d\/([A-Za-z0-9_-]{10,})/.exec(parsed.pathname);
  if (m) return m[1];
  const id = parsed.searchParams.get('id');
  return id && /^[A-Za-z0-9_-]{10,}$/.test(id) ? id : null;
}

function extractVimeoId(parsed) {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 'vimeo.com' && host !== 'player.vimeo.com') return null;
  const parts = parsed.pathname.split('/').filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    if (/^\d{5,}$/.test(parts[i])) return parts[i];
  }
  return null;
}

function extractLoomId(parsed) {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 'loom.com') return null;
  const m = /^\/(?:share|embed)\/([A-Za-z0-9]+)/.exec(parsed.pathname);
  return m ? m[1] : null;
}

function extractDailymotionId(parsed) {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'dai.ly') {
    const seg = parsed.pathname.split('/').filter(Boolean)[0];
    return seg || null;
  }
  if (host === 'dailymotion.com') {
    const m = /\/video\/([A-Za-z0-9]+)/.exec(parsed.pathname);
    return m ? m[1] : null;
  }
  return null;
}

function extractStreamableId(parsed) {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 'streamable.com') return null;
  const parts = parsed.pathname.split('/').filter(Boolean);
  const seg = parts[0] === 'e' ? parts[1] : parts[0];
  return seg && /^[A-Za-z0-9]+$/.test(seg) ? seg : null;
}

/**
 * Parse any user-pasted video URL into a safe, normalized source descriptor.
 * Rejects unsafe schemes (javascript:, data:, file:, etc.). Returns null if invalid.
 */
export function parseVideoSource(rawInput, { forceDirect = false, startSeconds = null } = {}) {
  const clean = String(rawInput || '').trim();
  if (!clean) return null;

  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  let start = 0;
  if (typeof startSeconds === 'number' && Number.isFinite(startSeconds) && startSeconds >= 0) {
    start = Math.floor(startSeconds);
  } else {
    const qTime = parsed.searchParams.get('t') || parsed.searchParams.get('start') || '';
    const hMatch = /(?:^|[&#])t=([^&]+)/i.exec(parsed.hash || '');
    start = parseTimeParam(qTime || (hMatch ? hMatch[1] : ''));
  }

  if (forceDirect) {
    return {
      kind: 'direct',
      provider: 'stream',
      url: clean,
      embedUrl: clean,
      externalUrl: clean,
      startSeconds: start,
      supportsCustomControls: true,
      supportsFrameCapture: true,
      supportsPostMessage: false,
    };
  }

  // Tier 1: Known platform embeds
  const ytId = extractYoutubeId(parsed);
  const ytListId = extractYoutubePlaylistId(parsed);
  if (ytId) {
    const embedUrl = `https://www.youtube-nocookie.com/embed/${ytId}?enablejsapi=1&rel=0&modestbranding=1&playsinline=1${
      ytListId ? `&list=${encodeURIComponent(ytListId)}` : ''
    }${start > 0 ? `&start=${start}` : ''}`;
    return {
      kind: 'iframe',
      provider: 'youtube',
      videoId: ytId,
      ...(ytListId ? { playlistId: ytListId } : {}),
      url: clean,
      embedUrl,
      externalUrl: clean,
      startSeconds: start,
      supportsCustomControls: false,
      supportsFrameCapture: false,
      supportsPostMessage: true,
    };
  }
  if (ytListId && parsed.pathname.toLowerCase().startsWith('/playlist')) {
    return {
      kind: 'iframe',
      provider: 'youtube',
      videoId: null,
      playlistId: ytListId,
      url: clean,
      embedUrl: `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(
        ytListId
      )}&enablejsapi=1&rel=0&modestbranding=1&playsinline=1`,
      externalUrl: clean,
      startSeconds: start,
      supportsCustomControls: false,
      supportsFrameCapture: false,
      supportsPostMessage: true,
    };
  }

  const driveId = extractDriveId(parsed);
  if (driveId) {
    return {
      kind: 'iframe',
      provider: 'gdrive',
      videoId: driveId,
      url: clean,
      embedUrl: `https://drive.google.com/file/d/${driveId}/preview`,
      externalUrl: clean,
      startSeconds: start,
      supportsCustomControls: false,
      supportsFrameCapture: false,
      supportsPostMessage: false,
    };
  }

  const vimeoId = extractVimeoId(parsed);
  if (vimeoId) {
    return {
      kind: 'iframe',
      provider: 'vimeo',
      videoId: vimeoId,
      url: clean,
      embedUrl: `https://player.vimeo.com/video/${vimeoId}${start > 0 ? `#t=${start}s` : ''}`,
      externalUrl: clean,
      startSeconds: start,
      supportsCustomControls: false,
      supportsFrameCapture: false,
      supportsPostMessage: false,
    };
  }

  const loomId = extractLoomId(parsed);
  if (loomId) {
    return {
      kind: 'iframe',
      provider: 'loom',
      videoId: loomId,
      url: clean,
      embedUrl: `https://www.loom.com/embed/${loomId}`,
      externalUrl: clean,
      startSeconds: start,
      supportsCustomControls: false,
      supportsFrameCapture: false,
      supportsPostMessage: false,
    };
  }

  const dmId = extractDailymotionId(parsed);
  if (dmId) {
    return {
      kind: 'iframe',
      provider: 'dailymotion',
      videoId: dmId,
      url: clean,
      embedUrl: `https://www.dailymotion.com/embed/video/${dmId}`,
      externalUrl: clean,
      startSeconds: start,
      supportsCustomControls: false,
      supportsFrameCapture: false,
      supportsPostMessage: false,
    };
  }

  const stId = extractStreamableId(parsed);
  if (stId) {
    return {
      kind: 'iframe',
      provider: 'streamable',
      videoId: stId,
      url: clean,
      embedUrl: `https://streamable.com/e/${stId}`,
      externalUrl: clean,
      startSeconds: start,
      supportsCustomControls: false,
      supportsFrameCapture: false,
      supportsPostMessage: false,
    };
  }

  const hostLower = parsed.hostname.toLowerCase();
  if (hostLower === '1drv.ms' || hostLower.endsWith('.1drv.ms') || hostLower === 'onedrive.live.com' || hostLower.endsWith('.sharepoint.com')) {
    return {
      kind: 'iframe',
      provider: 'onedrive',
      url: clean,
      embedUrl: clean,
      externalUrl: clean,
      startSeconds: start,
      supportsCustomControls: false,
      supportsFrameCapture: false,
      supportsPostMessage: false,
    };
  }

  // Tier 2: Direct network media streams
  if (DIRECT_MEDIA_RE.test(parsed.pathname)) {
    return {
      kind: 'direct',
      provider: 'stream',
      url: clean,
      embedUrl: clean,
      externalUrl: clean,
      startSeconds: start,
      supportsCustomControls: true,
      supportsFrameCapture: true,
      supportsPostMessage: false,
    };
  }

  // Tier 3: Generic https:// fallback
  return {
    kind: 'iframe',
    provider: 'web',
    url: clean,
    embedUrl: clean,
    externalUrl: clean,
    startSeconds: start,
    supportsCustomControls: false,
    supportsFrameCapture: false,
    supportsPostMessage: false,
  };
}

/** Build an embed URL that starts playback at `seconds` (when supported by provider). */
export function buildSeekEmbedUrl(parsed, seconds) {
  if (!parsed) return '';
  const sec = Math.max(0, Math.floor(Number(seconds) || 0));
  if (parsed.provider === 'youtube' && parsed.videoId) {
    return `https://www.youtube-nocookie.com/embed/${parsed.videoId}?enablejsapi=1&rel=0&modestbranding=1&playsinline=1&start=${sec}&autoplay=1`;
  }
  if (parsed.provider === 'vimeo' && parsed.videoId) {
    return `https://player.vimeo.com/video/${parsed.videoId}#t=${sec}s`;
  }
  return parsed.embedUrl || '';
}

/** Build a YouTube iframe postMessage command payload. */
export function buildYoutubeCommand(func, args = []) {
  return JSON.stringify({ event: 'command', func, args });
}

/** Build the YouTube IFrame API listening handshake so the embed emits infoDelivery time updates. */
export function buildYoutubeListeningHandshake() {
  return JSON.stringify({ event: 'listening', id: 1, channel: 'widget' });
}

function formatVideoLabel(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    const tail = u.pathname && u.pathname !== '/' ? u.pathname.slice(0, 24) : '';
    return `${host}${tail}`;
  } catch {
    return String(url || '').slice(0, 32);
  }
}

/**
 * Parse a multi-line or whitespace-separated paste of video URLs into deduplicated queue items.
 */
export function parseVideoBatchInput(rawText = '', { forceDirect = false } = {}) {
  const tokens = String(rawText || '')
    .split(/\s+/)
    .map(t => t.replace(/^<+|>+$/g, '').replace(/[.,);]+$/g, '').trim())
    .filter(Boolean);

  const seen = new Set();
  const out = [];
  for (const tok of tokens) {
    const source = parseVideoSource(tok, { forceDirect });
    if (!source || seen.has(source.url)) continue;
    seen.add(source.url);
    out.push({
      url: source.url,
      label: formatVideoLabel(source.url),
      forceDirect: Boolean(forceDirect),
      source,
    });
  }
  return out;
}

/**
 * Extract known video URLs and direct media links from a Markdown note body.
 * Excludes generic non-video web links.
 */
export function extractVideoLinksFromMarkdown(markdown = '') {
  const str = String(markdown || '');
  const candidates = [];

  const mdLinkRe = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi;
  let m;
  while ((m = mdLinkRe.exec(str)) !== null) {
    candidates.push({ label: m[1].trim(), url: m[2].trim() });
  }

  const bareRe = /(^|[\s(>])(https?:\/\/[^\s)<>"']+)/gi;
  while ((m = bareRe.exec(str)) !== null) {
    candidates.push({ label: '', url: m[2].replace(/[.,);]+$/g, '').trim() });
  }

  const seen = new Set();
  const out = [];
  for (const cand of candidates) {
    const source = parseVideoSource(cand.url);
    if (!source) continue;
    if (source.kind !== 'direct' && !KNOWN_VIDEO_PROVIDERS.has(source.provider)) continue;
    if (seen.has(source.url)) continue;
    seen.add(source.url);
    out.push({
      url: source.url,
      label: cand.label || formatVideoLabel(source.url),
      forceDirect: false,
      source,
    });
  }
  return out;
}

/** Normalize and validate an A-B loop range (minimum 0.5s span). */
export function clampLoopRange(a, b, duration = Infinity) {
  const numA = Number(a);
  const numB = Number(b);
  if (!Number.isFinite(numA) || !Number.isFinite(numB)) return null;
  const maxDur = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  const start = Math.max(0, Math.min(numA, maxDur));
  const end = Math.max(0, Math.min(numB, maxDur));
  if (end - start < 0.5) return null;
  return { start, end };
}

/**
 * Capture the current frame of an HTMLVideoElement into a scaled JPEG dataUrl.
 * Throws a clear error if the stream is CORS-tainted.
 */
export function captureVideoFrameDataUrl(videoEl, maxWidth = 1400) {
  if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) {
    throw new Error('Wait for the video frame to load before capturing.');
  }
  const scale = Math.min(1, maxWidth / videoEl.videoWidth);
  const w = Math.max(1, Math.round(videoEl.videoWidth * scale));
  const h = Math.max(1, Math.round(videoEl.videoHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(videoEl, 0, 0, w, h);
  try {
    return canvas.toDataURL('image/jpeg', 0.88);
  } catch {
    throw new Error(
      'Cannot capture frames from a cross-origin video stream. Download or open it locally to snap frames.'
    );
  }
}
