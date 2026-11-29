/**
 * azureServices.js — Azure for Students Services ($100 Free Credit / Free F0 Tier):
 * 1. Azure Neural TTS (HD Philippine & Multilingual Voices for Study Commute & 2-Voice Podcasts)
 * 2. Azure AI Document Intelligence OCR (Crisp Prebuilt-Read extraction for dense School Calendars,
 *    Handwritten Notes & Math Equations)
 *
 * Security & Resilience:
 * - Keys are stored strictly in on-device localStorage and NEVER synced to GitHub Gist backups.
 * - Uses native CapacitorHttp on Android APK (zero CORS, zero WebView header stripping).
 * - Always falls back cleanly to on-device Native TTS or Vision LLM when offline or unconfigured.
 */
import { Capacitor, CapacitorHttp } from '@capacitor/core';

export const AZURE_SPEECH_KEY = 'aicn:azureSpeechKey';
export const AZURE_SPEECH_REGION_KEY = 'aicn:azureSpeechRegion';
export const AZURE_VOICE_HOST_KEY = 'aicn:azureVoiceHost';
export const AZURE_VOICE_TUTOR_KEY = 'aicn:azureVoiceTutor';
export const AZURE_OCR_KEY = 'aicn:azureOcrKey';
export const AZURE_OCR_ENDPOINT_KEY = 'aicn:azureOcrEndpoint';

export const AZURE_NEURAL_VOICES = [
  { id: 'en-PH-RosaNeural', label: 'Rosa (PH English — Female)', lang: 'en-PH' },
  { id: 'en-PH-JamesNeural', label: 'James (PH English — Male)', lang: 'en-PH' },
  { id: 'fil-PH-BlessicaNeural', label: 'Blessica (Filipino — Female)', lang: 'fil-PH' },
  { id: 'fil-PH-AngeloNeural', label: 'Angelo (Filipino — Male)', lang: 'fil-PH' },
  { id: 'en-US-AvaMultilingualNeural', label: 'Ava Multilingual (US)', lang: 'en-US' },
  { id: 'en-US-AndrewMultilingualNeural', label: 'Andrew Multilingual (US)', lang: 'en-US' },
];

function readLs(key, fallback = '') {
  try {
    const v = localStorage.getItem(key);
    return v != null && v !== '' ? v : fallback;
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

/** Normalize friendly Azure region names ("East Asia", "Japan East") to canonical slug ("eastasia", "japaneast"). */
export function normalizeAzureRegion(raw = '') {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return cleaned || 'southeastasia';
}

export function getAzureSpeechConfig() {
  return {
    key: readLs(AZURE_SPEECH_KEY, '').trim(),
    region: normalizeAzureRegion(readLs(AZURE_SPEECH_REGION_KEY, 'southeastasia')),
    voiceHost: readLs(AZURE_VOICE_HOST_KEY, 'en-PH-RosaNeural').trim() || 'en-PH-RosaNeural',
    voiceTutor: readLs(AZURE_VOICE_TUTOR_KEY, 'en-PH-JamesNeural').trim() || 'en-PH-JamesNeural',
  };
}

export function saveAzureSpeechConfig(patch = {}) {
  if ('key' in patch) writeLs(AZURE_SPEECH_KEY, patch.key);
  if ('region' in patch) writeLs(AZURE_SPEECH_REGION_KEY, normalizeAzureRegion(patch.region));
  if ('voiceHost' in patch) writeLs(AZURE_VOICE_HOST_KEY, patch.voiceHost || 'en-PH-RosaNeural');
  if ('voiceTutor' in patch) writeLs(AZURE_VOICE_TUTOR_KEY, patch.voiceTutor || 'en-PH-JamesNeural');
  return getAzureSpeechConfig();
}

export function isAzureSpeechConfigured() {
  const cfg = getAzureSpeechConfig();
  return Boolean(cfg.key && cfg.region);
}

export function getAzureOcrConfig() {
  return {
    key: readLs(AZURE_OCR_KEY, '').trim(),
    endpoint: readLs(AZURE_OCR_ENDPOINT_KEY, '').trim().replace(/\/+$/, ''),
  };
}

export function saveAzureOcrConfig(patch = {}) {
  if ('key' in patch) writeLs(AZURE_OCR_KEY, patch.key);
  if ('endpoint' in patch) {
    writeLs(AZURE_OCR_ENDPOINT_KEY, String(patch.endpoint || '').trim().replace(/\/+$/, ''));
  }
  return getAzureOcrConfig();
}

export function isAzureOcrConfigured() {
  const cfg = getAzureOcrConfig();
  return Boolean(cfg.key && /^https?:\/\//i.test(cfg.endpoint));
}

function escapeXml(str = '') {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Build valid Microsoft Speech SSML with safe XML escaping & clamped playback rate. */
export function buildAzureSsml({ text = '', voice = 'en-PH-RosaNeural', rate = 1 } = {}) {
  const safeRate = Math.max(0.5, Math.min(2.0, Number(rate) || 1));
  const pct = Math.round((safeRate - 1) * 100);
  const rateAttr = pct >= 0 ? `+${pct}%` : `${pct}%`;
  const langMatch = /^([a-z]{2,3}-[A-Z]{2})/.exec(String(voice || ''));
  const lang = langMatch ? langMatch[1] : 'en-US';
  const cleanVoice = String(voice || 'en-PH-RosaNeural').replace(/[^a-zA-Z0-9-]/g, '');
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${lang}"><voice name="${cleanVoice}"><prosody rate="${rateAttr}">${escapeXml(
    text
  )}</prosody></voice></speak>`;
}

/** Synthesize MP3 audio via Azure Neural TTS REST API (uses CapacitorHttp natively on Android APK to bypass CORS). */
export async function synthesizeAzureSpeech({
  text = '',
  speaker = 'Narrator',
  rate = 1,
  config = null,
  signal = null,
  fetchImpl = fetch,
} = {}) {
  const cfg = config || getAzureSpeechConfig();
  if (!cfg?.key || !cfg?.region) {
    return { ok: false, error: 'Azure Speech not configured' };
  }
  const cleanText = String(text || '').trim();
  if (!cleanText) return { ok: false, error: 'Empty speech text' };

  const voice = /tutor|teacher|answer/i.test(String(speaker || '')) ? cfg.voiceTutor : cfg.voiceHost;
  const ssml = buildAzureSsml({ text: cleanText, voice, rate });
  const region = normalizeAzureRegion(cfg.region);
  const url = `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`;
  const headers = {
    'Ocp-Apim-Subscription-Key': cfg.key,
    'Content-Type': 'application/ssml+xml',
    'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
  };

  if (fetchImpl === fetch && Capacitor.isNativePlatform?.() && CapacitorHttp?.post) {
    const res = await CapacitorHttp.post({
      url,
      headers: { ...headers, 'User-Agent': 'NotesByBai-Android' },
      data: ssml,
      responseType: 'arraybuffer',
    });
    if (res.status < 200 || res.status >= 300) {
      const msg = typeof res.data === 'string' ? res.data : '';
      return {
        ok: false,
        status: res.status,
        error: msg || `Azure Speech HTTP ${res.status} (check Key & Region "${region}")`,
      };
    }
    const base64Audio = typeof res.data === 'string' ? res.data.replace(/\s+/g, '') : '';
    if (!base64Audio) {
      return { ok: false, error: 'Azure Speech returned empty audio' };
    }
    return {
      ok: true,
      audioDataUrl: `data:audio/mpeg;base64,${base64Audio}`,
      voice,
    };
  }

  const res = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: ssml,
    signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    return {
      ok: false,
      status: res.status,
      error: errText || `Azure Speech HTTP ${res.status} (check Key & Region "${region}")`,
    };
  }

  const blob = await res.blob();
  return { ok: true, blob, voice };
}

function extractRawBase64(dataUrl = '') {
  const str = String(dataUrl || '').trim();
  const comma = str.indexOf(',');
  return (comma !== -1 ? str.slice(comma + 1) : str).replace(/\s+/g, '');
}

function getHeaderCI(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') {
    return headers.get(name) || headers.get(name.toLowerCase()) || '';
  }
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (String(k).toLowerCase() === want) return String(v || '');
  }
  return '';
}

function sleepMs(ms, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Cancelled'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new Error('Cancelled'));
      },
      { once: true }
    );
  });
}

function extractLinesFromAzureAnalyzeResult(analyzeResult) {
  if (!analyzeResult || typeof analyzeResult !== 'object') return '';
  if (Array.isArray(analyzeResult.pages) && analyzeResult.pages.length > 0) {
    const pageTexts = analyzeResult.pages
      .map(p =>
        Array.isArray(p?.lines)
          ? p.lines
              .map(l => String(l?.content || '').trim())
              .filter(Boolean)
              .join('\n')
          : ''
      )
      .filter(Boolean);
    if (pageTexts.length > 0) return pageTexts.join('\n\n');
  }
  return String(analyzeResult.content || '').trim();
}

/**
 * Run Azure AI Document Intelligence (`prebuilt-read`) OCR on an image Data URL.
 * Sends JSON `{ base64Source }` and uses CapacitorHttp on Android APK (zero CORS).
 * Automatically tries modern `/documentintelligence` API first, then legacy `/formrecognizer` on 404.
 */
export async function ocrImageWithAzure(
  imageDataUrl,
  { config = null, signal = null, fetchImpl = fetch, pollIntervalMs = 550 } = {}
) {
  const cfg = config || getAzureOcrConfig();
  if (!cfg?.key || !cfg?.endpoint) {
    throw new Error('Azure Document Intelligence is not configured');
  }
  const base64Source = extractRawBase64(imageDataUrl);
  if (!base64Source) throw new Error('Empty image bytes');

  const base = cfg.endpoint.replace(/\/+$/, '');
  const paths = [
    `${base}/documentintelligence/documentModels/prebuilt-read:analyze?api-version=2024-11-30`,
    `${base}/formrecognizer/documentModels/prebuilt-read:analyze?api-version=2023-07-31`,
  ];
  const useNativeHttp = fetchImpl === fetch && Capacitor.isNativePlatform?.() && CapacitorHttp?.post;

  let opLoc = '';
  let lastStatus = 0;
  let lastBody = '';
  for (const url of paths) {
    if (useNativeHttp) {
      const startRes = await CapacitorHttp.post({
        url,
        headers: {
          'Ocp-Apim-Subscription-Key': cfg.key,
          'Content-Type': 'application/json',
        },
        data: { base64Source },
      });
      if (startRes.status === 404) {
        lastStatus = 404;
        continue;
      }
      if (startRes.status < 200 || startRes.status >= 300) {
        lastStatus = startRes.status;
        lastBody = typeof startRes.data === 'string' ? startRes.data : JSON.stringify(startRes.data || '');
        throw new Error(`Azure OCR error ${lastStatus}: ${lastBody.slice(0, 140)}`);
      }
      opLoc = getHeaderCI(startRes.headers, 'operation-location');
      break;
    }

    const startRes = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': cfg.key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ base64Source }),
      signal,
    });
    if (startRes.status === 404) {
      lastStatus = 404;
      continue;
    }
    if (!startRes.ok) {
      lastStatus = startRes.status;
      lastBody = await startRes.text().catch(() => '');
      throw new Error(`Azure OCR error ${lastStatus}: ${lastBody.slice(0, 140)}`);
    }
    opLoc = getHeaderCI(startRes.headers, 'operation-location');
    break;
  }

  if (!opLoc) {
    throw new Error(`Azure OCR did not return Operation-Location (HTTP ${lastStatus || 0})`);
  }

  for (let i = 0; i < 16; i++) {
    await sleepMs(pollIntervalMs, signal);
    let data = null;
    if (useNativeHttp && CapacitorHttp?.get) {
      const pollRes = await CapacitorHttp.get({
        url: opLoc,
        headers: { 'Ocp-Apim-Subscription-Key': cfg.key },
      });
      if (pollRes.status < 200 || pollRes.status >= 300) {
        throw new Error(`Azure OCR poll failed (${pollRes.status})`);
      }
      data = typeof pollRes.data === 'string' ? JSON.parse(pollRes.data) : pollRes.data;
    } else {
      const pollRes = await fetchImpl(opLoc, {
        method: 'GET',
        headers: { 'Ocp-Apim-Subscription-Key': cfg.key },
        signal,
      });
      if (!pollRes.ok) {
        throw new Error(`Azure OCR poll failed (${pollRes.status})`);
      }
      data = await pollRes.json();
    }
    const st = String(data?.status || '').toLowerCase();
    if (st === 'succeeded') {
      return extractLinesFromAzureAnalyzeResult(data.analyzeResult);
    }
    if (st === 'failed') {
      throw new Error(data?.error?.message || 'Azure Document Intelligence analyze failed');
    }
  }

  throw new Error('Azure Document Intelligence timed out waiting for result');
}
