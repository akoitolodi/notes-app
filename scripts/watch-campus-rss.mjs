/**
 * Automated HNU Campus RSS Watcher (runs in GitHub Actions every 30 min or manually).
 * Reads RSS.app / FetchRSS XML feeds configured in `campus-feeds.json` or `CAMPUS_RSS_URLS`,
 * inspects new posts + attached memo images with AI, and updates `campus-alerts.json`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT_DIR = process.cwd();
const FEEDS_FILE = path.join(ROOT_DIR, 'campus-feeds.json');
const ALERTS_FILE = path.join(ROOT_DIR, 'campus-alerts.json');

// A post is retried on later runs (every ~30 min) if the AI call fails, up to this many attempts.
const MAX_CLASSIFY_ATTEMPTS = 6;

const ADVISORY_KEYWORD_RE =
  /\b(?:no\s+class(?:es)?|suspend(?:ed|ing)?|suspension|memorandum|memo|advisory|online\s+(?:class|modality|learning)|asynchronous|async|typhoon|weather|storm|signal\s+#?\d|earthquake|holiday|shift(?:ed|ing)?\s+to\s+online|modular|classes|campus|cancellation|cancelled|walay\s+klase)\b/i;

export function decodeEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : '';
    })
    .replace(/&amp;/gi, '&');
}

function stripTags(html) {
  return decodeEntities(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isUsefulImageUrl(url) {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) return false;
  if (/\b(?:1x1|spacer|pixel|emoji\.php|blank\.gif)\b/i.test(u)) return false;
  return true;
}

export function extractFeedImageUrls(itemXml = '', rawHtml = '') {
  const seen = new Set();
  const out = [];
  const pushUrl = raw => {
    const clean = decodeEntities(String(raw || '').trim()).replace(/&amp;/g, '&');
    if (!isUsefulImageUrl(clean) || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };

  // <enclosure url="..." type="image/..." />
  const encRe = /<enclosure\b([^>]*)>/gi;
  let m;
  while ((m = encRe.exec(itemXml)) !== null) {
    const attrs = m[1];
    const url = (/url=["']([^"']+)["']/i.exec(attrs) || [])[1];
    const type = (/type=["']([^"']+)["']/i.exec(attrs) || [])[1] || '';
    if (url && (!type || /^image\//i.test(type) || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url))) {
      pushUrl(url);
    }
  }

  // <media:content url="..." /> or <media:thumbnail url="..." />
  const mediaRe = /<media:(?:content|thumbnail)\b([^>]*)>/gi;
  while ((m = mediaRe.exec(itemXml)) !== null) {
    const attrs = m[1];
    const url = (/url=["']([^"']+)["']/i.exec(attrs) || [])[1];
    const type = (/type=["']([^"']+)["']/i.exec(attrs) || [])[1] || '';
    if (url && (!type || /^image\//i.test(type) || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url))) {
      pushUrl(url);
    }
  }

  // <img src="..." /> inside decoded HTML
  const decodedHtml = decodeEntities(rawHtml || itemXml);
  const imgRe = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  while ((m = imgRe.exec(decodedHtml)) !== null) {
    pushUrl(m[1]);
  }

  return out.slice(0, 4);
}

export function parseRssFeedItems(xmlText, feedMeta = {}) {
  const xml = String(xmlText || '');
  const headerPart = xml.split(/<(?:item|entry)\b/i)[0] || xml;
  const feedTitleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(headerPart);
  const feedTitle = feedMeta.label || (feedTitleMatch ? stripTags(feedTitleMatch[1]).slice(0, 64) : 'HNU Official FB');
  const defaultScope = String(feedMeta.defaultScope || '').trim().toUpperCase();

  const items = [];
  const blockRe = /<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi;
  let m;
  while ((m = blockRe.exec(xml)) !== null) {
    const block = m[1];
    const title = stripTags((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(block) || [])[1] || '');
    const rawHtml =
      (/<(?:content:encoded|content|description|summary)[^>]*>([\s\S]*?)<\/(?:content:encoded|content|description|summary)>/i.exec(block) || [])[1] || '';
    const text = stripTags(rawHtml);
    const linkMatch =
      /<link[^>]+href=["']([^"']+)["']/i.exec(block) || /<link[^>]*>([\s\S]*?)<\/link>/i.exec(block);
    const link = linkMatch ? stripTags(linkMatch[1]) : '';
    const guid = stripTags((/<(?:guid|id)[^>]*>([\s\S]*?)<\/(?:guid|id)>/i.exec(block) || [])[1] || '');
    const dateRaw = stripTags(
      (/<(?:published|pubDate|updated|dc:date)[^>]*>([\s\S]*?)<\/(?:published|pubDate|updated|dc:date)>/i.exec(block) || [])[1] || ''
    );
    const parsedDate = dateRaw ? new Date(dateRaw) : new Date();
    const publishedAt = Number.isNaN(parsedDate.getTime()) ? Date.now() : parsedDate.getTime();
    const images = extractFeedImageUrls(block, rawHtml);
    const id = guid || link || `rss:${title.slice(0, 48)}:${publishedAt}`;
    if (!id) continue;
    items.push({
      id,
      title: title || text.split('\n')[0]?.slice(0, 90) || 'HNU Post',
      text,
      link,
      publishedAt,
      images,
      sourceLabel: feedTitle,
      defaultScope,
    });
  }
  return items;
}

export function shouldInspectPost(item, nowMs = Date.now()) {
  if (!item) return false;
  const ageMs = nowMs - (Number(item.publishedAt) || nowMs);
  if (ageMs > 10 * 86400000) return false; // ignore old posts > 10 days
  const combined = `${item.title || ''}\n${item.text || ''}`.trim();
  if (ADVISORY_KEYWORD_RE.test(combined)) return true;
  if (Array.isArray(item.images) && item.images.length > 0 && combined.length < 360) {
    return true;
  }
  return false;
}

export function mergeWatcherAlerts(existingAlerts = [], newAlerts = [], nowMs = Date.now()) {
  const cutoffMs = nowMs - 45 * 86400000;
  const byId = new Map();
  for (const a of [...(existingAlerts || []), ...(newAlerts || [])]) {
    if (!a || !a.id || !a.date) continue;
    const createdAt = Number(a.createdAt) || nowMs;
    if (createdAt < cutoffMs) continue;
    byId.set(String(a.id), { ...a, createdAt });
  }
  return [...byId.values()]
    .sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : String(b.date).localeCompare(String(a.date))))
    .slice(0, 40);
}

function loadConfiguredFeeds() {
  const feeds = [];
  const seen = new Set();
  const addFeed = entry => {
    if (!entry) return;
    const obj = typeof entry === 'string' ? { url: entry } : entry;
    const url = String(obj.url || '').trim();
    if (!/^https?:\/\//i.test(url) || seen.has(url)) return;
    seen.add(url);
    feeds.push({
      url,
      label: String(obj.label || '').trim(),
      defaultScope: String(obj.defaultScope || '').trim().toUpperCase(),
    });
  };

  if (fs.existsSync(FEEDS_FILE)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(FEEDS_FILE, 'utf8'));
      for (const f of cfg?.feeds || []) addFeed(f);
    } catch (err) {
      console.warn('Could not parse campus-feeds.json:', err.message);
    }
  }

  const envFeeds = String(process.env.CAMPUS_RSS_URLS || '')
    .split(/[\n,]+/)
    .map(s => s.trim())
    .filter(Boolean);
  for (const u of envFeeds) addFeed(u);

  return feeds;
}

function sanitizeRetryCounts(raw) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [id, n] of Object.entries(raw)) {
      const count = Math.floor(Number(n));
      if (id && Number.isFinite(count) && count > 0) out[id] = count;
    }
  }
  return out;
}

function parseJsonSafe(raw) {
  const s = String(raw || '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  const candidate = fenced ? fenced[1].trim() : s;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('AI response did not contain valid JSON');
  }
}

async function classifyPostWithAI(item, todayStr) {
  const azureEndpoint = String(process.env.AZURE_AI_ENDPOINT || '').trim().replace(/\/+$/, '');
  const azureKey = String(process.env.AZURE_AI_KEY || '').trim();
  const azureModel = String(process.env.AZURE_AI_MODEL || 'gpt-4.1-mini').trim();
  const ghToken = String(process.env.GITHUB_TOKEN || '').trim();

  let url = '';
  const headers = { 'Content-Type': 'application/json' };
  let model = 'openai/gpt-4.1-mini';

  if (azureEndpoint && azureKey) {
    url = `${azureEndpoint}/models/chat/completions?api-version=2024-05-01-preview`;
    headers['api-key'] = azureKey;
    model = azureModel;
  } else if (ghToken) {
    url = 'https://models.github.ai/inference/chat/completions';
    headers.Authorization = `Bearer ${ghToken}`;
  } else {
    throw new Error('No AI credentials available (AZURE_AI_KEY or GITHUB_TOKEN).');
  }

  const sys = `You monitor Holy Name University (HNU, Tagbilaran) official and college Facebook posts.
Today's date is ${todayStr}.
Decide whether this post (and any attached memo image) announces an actual class suspension, shift to online/asynchronous classes, campus closure, or partial/afternoon class cancellation affecting HNU students.
Ignore enrollment promos, sports congratulations, events without class suspension, and generic greetings ("isCampusAdvisory": false).

Valid HNU scopes: "ALL", "COECS", "CHS", "CBA", "CAS", "COED", "COL", "GS", "IBED" (or specific program tags like "BSCS", "BSN", "CRIM").
${item.defaultScope ? `Default college hint for this page: ${item.defaultScope}` : ''}

OUTPUT ONLY VALID JSON:
{
  "isCampusAdvisory": true,
  "alert": {
    "title": "Short clear headline",
    "type": "no_classes" | "online_async" | "partial_suspension",
    "date": "YYYY-MM-DD",
    "endDate": "YYYY-MM-DD",
    "afterTime": "HH:MM or empty",
    "scope": "ALL",
    "summary": "1-2 concise sentences",
    "sourceLabel": "${item.sourceLabel || 'HNU Official FB'}"
  }
}`;

  const textBody = `Feed: ${item.sourceLabel}\nTitle: ${item.title}\nPost Text:\n${item.text.slice(0, 3000)}`;
  const images = (item.images || []).slice(0, 3);

  const sendRequest = async withImages => {
    const content =
      withImages && images.length > 0
        ? [{ type: 'text', text: textBody }, ...images.map(u => ({ type: 'image_url', image_url: { url: u } }))]
        : textBody;
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 700,
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content },
        ],
      }),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      throw new Error(`AI HTTP ${res.status}: ${errTxt.slice(0, 140)}`);
    }
    const data = await res.json();
    const raw = data?.choices?.[0]?.message?.content || '';
    return parseJsonSafe(raw);
  };

  try {
    return await sendRequest(true);
  } catch (err) {
    if (images.length > 0) {
      // Fallback to text-only if remote image URL couldn't be fetched by provider
      return await sendRequest(false);
    }
    throw err;
  }
}

async function main() {
  const feeds = loadConfiguredFeeds();
  if (feeds.length === 0) {
    console.log('No RSS feeds configured in campus-feeds.json or CAMPUS_RSS_URLS yet — skipping.');
    return;
  }

  let currentData = { version: 1, school: 'HNU', updatedAt: new Date().toISOString(), alerts: [], processedFeedIds: [], retryCounts: {} };
  if (fs.existsSync(ALERTS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(ALERTS_FILE, 'utf8'));
      currentData = {
        ...currentData,
        ...parsed,
        alerts: Array.isArray(parsed?.alerts) ? parsed.alerts : [],
        processedFeedIds: Array.isArray(parsed?.processedFeedIds) ? parsed.processedFeedIds : [],
        retryCounts: sanitizeRetryCounts(parsed?.retryCounts),
      };
    } catch {
      // keep default
    }
  }

  const processedSet = new Set(currentData.processedFeedIds);
  const retryCounts = { ...currentData.retryCounts };
  const retryBefore = JSON.stringify(currentData.retryCounts);
  const newlyFoundAlerts = [];
  const todayStr = new Date().toISOString().slice(0, 10);
  let inspectedCount = 0;

  for (const feed of feeds) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(feed.url, { signal: controller.signal, headers: { 'User-Agent': 'NotesByBai-CampusWatcher/1.0' } });
      clearTimeout(timer);
      if (!res.ok) {
        console.warn(`Feed ${feed.url} returned HTTP ${res.status}`);
        continue;
      }
      const xml = await res.text();
      const items = parseRssFeedItems(xml, feed);

      for (const item of items) {
        if (processedSet.has(item.id)) continue;
        if (!shouldInspectPost(item)) {
          // Too old or not advisory-like: nothing to classify, so it never needs a retry.
          processedSet.add(item.id);
          delete retryCounts[item.id];
          continue;
        }

        inspectedCount += 1;
        try {
          const verdict = await classifyPostWithAI(item, todayStr);
          // Only mark the post as processed once the AI actually answered, so an outage retries next run.
          processedSet.add(item.id);
          delete retryCounts[item.id];
          if (verdict?.isCampusAdvisory && verdict?.alert) {
            const a = verdict.alert;
            const date = /^\d{4}-\d{2}-\d{2}$/.test(String(a.date || '')) ? a.date : todayStr;
            const endDate = /^\d{4}-\d{2}-\d{2}$/.test(String(a.endDate || '')) && a.endDate >= date ? a.endDate : date;
            const type = ['no_classes', 'online_async', 'partial_suspension'].includes(a.type) ? a.type : 'no_classes';
            const scope = String(a.scope || feed.defaultScope || 'ALL').trim().toUpperCase() || 'ALL';
            const title = String(a.title || item.title || 'HNU Campus Advisory').trim().slice(0, 120);
            newlyFoundAlerts.push({
              id: `rss_${Buffer.from(item.id).toString('base64url').slice(0, 24)}`,
              title,
              type,
              date,
              endDate,
              afterTime: type === 'partial_suspension' ? String(a.afterTime || '13:00').trim() : '',
              scope,
              summary: String(a.summary || item.text || '').trim().slice(0, 320),
              sourceLabel: String(a.sourceLabel || item.sourceLabel || 'HNU Official FB').trim().slice(0, 80),
              publishedBy: 'RSS Watcher',
              createdAt: Date.now(),
            });
          }
        } catch (err) {
          const attempts = (Number(retryCounts[item.id]) || 0) + 1;
          if (attempts >= MAX_CLASSIFY_ATTEMPTS) {
            processedSet.add(item.id);
            delete retryCounts[item.id];
            console.warn(`AI classification failed ${attempts}x for ${item.id}, giving up:`, err.message);
          } else {
            retryCounts[item.id] = attempts;
            console.warn(
              `AI classification failed for ${item.id} (attempt ${attempts}/${MAX_CLASSIFY_ATTEMPTS}), will retry next run:`,
              err.message
            );
          }
        }
      }
    } catch (err) {
      console.warn(`Failed fetching feed ${feed.url}:`, err.message);
    }
  }

  const nextProcessed = [...processedSet].slice(-250);
  const nextAlerts = mergeWatcherAlerts(currentData.alerts, newlyFoundAlerts);

  // Drop retry entries that finished, and keep the pending list small.
  for (const id of Object.keys(retryCounts)) {
    if (processedSet.has(id)) delete retryCounts[id];
  }
  const retryIds = Object.keys(retryCounts);
  for (const id of retryIds.slice(0, Math.max(0, retryIds.length - 50))) delete retryCounts[id];
  const retryChanged = JSON.stringify(retryCounts) !== retryBefore;

  const changed =
    newlyFoundAlerts.length > 0 ||
    retryChanged ||
    nextProcessed.length !== currentData.processedFeedIds.length ||
    nextAlerts.length !== currentData.alerts.length;

  if (!changed) {
    console.log(`Checked ${feeds.length} feed(s), inspected ${inspectedCount} new post(s) — no changes.`);
    return;
  }

  const outPayload = {
    version: 1,
    school: 'HNU',
    updatedAt: new Date().toISOString(),
    alerts: nextAlerts,
    processedFeedIds: nextProcessed,
    ...(Object.keys(retryCounts).length > 0 ? { retryCounts } : {}),
  };
  fs.writeFileSync(ALERTS_FILE, `${JSON.stringify(outPayload, null, 2)}\n`, 'utf8');
  console.log(`Updated campus-alerts.json: +${newlyFoundAlerts.length} advisory(ies), ${nextAlerts.length} total.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
