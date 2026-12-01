/**
 * webClipper — 1-Tap Web-to-Note Clipper for articles, docs, and syllabus pages.
 * - Android APK: fetches directly via CapacitorHttp (zero CORS).
 * - Web / Desktop: fetches via local SSRF-guarded POST /api/clip relay in server.js.
 * - Strips navigation/chrome/ads, prefers <article>/<main>, converts to clean Markdown.
 */
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { getApiBase } from '../config';
import { htmlToCleanMarkdown } from './htmlToMarkdown';

/** True if the user pasted a single http(s) URL (no whitespace or extra lines). */
export function isClipUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || /\s/.test(s)) return false;
  if (!/^https?:\/\//i.test(s)) return false;
  try {
    const u = new URL(s);
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname);
  } catch {
    return false;
  }
}

function decodeTitleEntities(s) {
  return String(s || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract readable title & clean study Markdown from a raw HTML webpage.
 */
export function extractWebArticle(rawHtml = '', sourceUrl = '') {
  const html = String(rawHtml || '');
  let host = '';
  try {
    host = new URL(sourceUrl).hostname.replace(/^www\./, '');
  } catch {
    host = '';
  }

  // Pull best title: og:title -> <title> -> <h1> -> hostname
  const ogMatch =
    /<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i.exec(html) ||
    /<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']og:title["']/i.exec(html);
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const h1Tag = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);

  const rawTitle = decodeTitleEntities(
    (ogMatch && ogMatch[1]) ||
      (titleTag && titleTag[1].replace(/<[^>]+>/g, '')) ||
      (h1Tag && h1Tag[1].replace(/<[^>]+>/g, '')) ||
      host ||
      'Clipped Web Page'
  );
  const title = rawTitle.slice(0, 88) || 'Clipped Web Page';

  // Prefer <article> or <main> if large enough, otherwise use <body>
  const articleMatch = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html);
  const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html);
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);

  let fragment =
    (articleMatch && articleMatch[1].length > 200 && articleMatch[1]) ||
    (mainMatch && mainMatch[1].length > 200 && mainMatch[1]) ||
    (bodyMatch && bodyMatch[1]) ||
    html;

  // Strip non-content page chrome before converting to Markdown
  fragment = fragment
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, '')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, '')
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, '')
    .replace(/<header\b[\s\S]*?<\/header>/gi, '')
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, '')
    .replace(/<aside\b[\s\S]*?<\/aside>/gi, '')
    .replace(/<form\b[\s\S]*?<\/form>/gi, '');

  const bodyMd = htmlToCleanMarkdown(fragment, '').slice(0, 60000);
  const dateStr = new Date().toLocaleDateString();
  const header = sourceUrl
    ? `> Source: [${host || sourceUrl}](${sourceUrl}) · Clipped ${dateStr}\n\n`
    : '';

  return {
    title,
    host,
    url: sourceUrl,
    markdown: `${header}${bodyMd || '*(No readable article text found on this page.)*'}`.trim(),
  };
}

/**
 * Fetch and clip a web URL into clean Markdown.
 */
export async function clipWebUrl(url, { signal } = {}) {
  const clean = String(url || '').trim();
  if (!isClipUrl(clean)) {
    throw new Error('Enter a valid http:// or https:// web URL.');
  }

  let html = '';
  if (Capacitor.isNativePlatform?.() && CapacitorHttp?.get) {
    const res = await CapacitorHttp.get({
      url: clean,
      headers: {
        Accept: 'text/html, text/plain, application/xhtml+xml, */*',
        'User-Agent': 'Notes-by-Bai/3.7',
      },
      connectTimeout: 20000,
      readTimeout: 25000,
    });
    if (res.status < 200 || res.status >= 400) {
      throw new Error(`Could not fetch webpage (HTTP ${res.status})`);
    }
    html = typeof res.data === 'string' ? res.data : JSON.stringify(res.data || '');
  } else {
    const base = getApiBase();
    const res = await fetch(`${base}/api/clip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: clean }),
      signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || `Web clip failed (HTTP ${res.status})`);
    }
    html = String(data?.body || '');
  }

  return extractWebArticle(html, clean);
}
