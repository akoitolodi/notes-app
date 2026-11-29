/**
 * imageTileOcr — High-Resolution Auto-Tiling, Contrast Boost, Scanned PDF Rendering,
 * Overlap Line Deduplication & Truncated-JSON Recovery for Dense School Calendars & Timetables.
 */
import { enhancePixelsRgba } from './imageEnhance';

/**
 * Compute overlapping high-res horizontal or vertical crops so free Vision AI models
 * never downsample dense calendar dates or schedules into unreadable blur.
 */
export function computeImageTiles(width, height, { maxTileDim = 1800, overlapRatio = 0.12 } = {}) {
  const w = Math.round(Number(width) || 0);
  const h = Math.round(Number(height) || 0);
  if (w <= 0 || h <= 0) return [];

  const ratioH = h / w;
  const ratioW = w / h;

  // Vertical slicing for tall portrait posters / full academic year calendars
  if (h >= 1200 && (ratioH >= 1.15 || h >= 1900)) {
    const numTiles = ratioH < 1.85 && h < 2600 ? 2 : 3;
    const step = h / numTiles;
    const pad = Math.round(step * overlapRatio);
    const tiles = [];
    for (let i = 0; i < numTiles; i++) {
      const sy = Math.max(0, Math.round(i * step - (i > 0 ? pad : 0)));
      const ey = Math.min(h, Math.round((i + 1) * step + (i < numTiles - 1 ? pad : 0)));
      const sh = Math.max(1, ey - sy);
      if (sh <= maxTileDim * 1.4 || numTiles === 3) {
        tiles.push({ sx: 0, sy, sw: w, sh, label: `Section ${i + 1}/${numTiles}` });
      }
    }
    if (tiles.length > 0) return tiles;
  }

  // Horizontal slicing for wide 3-column semester tables / GEC matrices
  if (w >= 1400 && ratioW >= 1.25) {
    const numTiles = ratioW < 2.0 && w < 2600 ? 2 : 3;
    const step = w / numTiles;
    const pad = Math.round(step * overlapRatio);
    const tiles = [];
    for (let i = 0; i < numTiles; i++) {
      const sx = Math.max(0, Math.round(i * step - (i > 0 ? pad : 0)));
      const ex = Math.min(w, Math.round((i + 1) * step + (i < numTiles - 1 ? pad : 0)));
      const sw = Math.max(1, ex - sx);
      tiles.push({ sx, sy: 0, sw, sh: h, label: `Column ${i + 1}/${numTiles}` });
    }
    if (tiles.length > 0) return tiles;
  }

  return [{ sx: 0, sy: 0, sw: w, sh: h, label: 'Full page' }];
}

/**
 * Slice a dense photo/screenshot into crisp high-res enhanced JPEG tiles for Vision AI.
 * Safely passes through unchanged in Node/Vitest when Canvas2D is unavailable.
 */
export async function prepareHighResOcrTiles(
  dataUrl,
  { enhance = true, maxTileDim = 1800, overlapRatio = 0.12 } = {}
) {
  if (!dataUrl || typeof document === 'undefined' || typeof Image === 'undefined') {
    return dataUrl ? [{ dataUrl, label: 'Full page' }] : [];
  }

  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        const specs = computeImageTiles(w, h, { maxTileDim, overlapRatio });
        if (specs.length === 0) {
          resolve([{ dataUrl, label: 'Full page' }]);
          return;
        }

        const out = [];
        for (const t of specs) {
          let tw = t.sw;
          let th = t.sh;
          const maxSide = Math.max(tw, th);
          if (maxSide > maxTileDim) {
            const s = maxTileDim / maxSide;
            tw = Math.max(1, Math.round(tw * s));
            th = Math.max(1, Math.round(th * s));
          } else if (maxSide < 1100) {
            // Gently upscale small crops up to 1.5x so tiny serif dates stay legible to Vision models
            const s = Math.min(1.5, 1350 / Math.max(1, maxSide));
            tw = Math.max(1, Math.round(tw * s));
            th = Math.max(1, Math.round(th * s));
          }

          const canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, tw, th);
          ctx.drawImage(img, t.sx, t.sy, t.sw, t.sh, 0, 0, tw, th);

          if (enhance) {
            try {
              const imgData = ctx.getImageData(0, 0, tw, th);
              enhancePixelsRgba(imgData.data, 'whiteboard');
              ctx.putImageData(imgData, 0, 0);
            } catch {
              // Non-fatal: keep drawn unenhanced tile if getImageData fails
            }
          }

          out.push({
            dataUrl: canvas.toDataURL('image/jpeg', 0.9),
            label: t.label,
          });
        }
        resolve(out.length > 0 ? out : [{ dataUrl, label: 'Full page' }]);
      } catch {
        resolve([{ dataUrl, label: 'Full page' }]);
      }
    };
    img.onerror = () => resolve([{ dataUrl, label: 'Full page' }]);
    img.src = dataUrl;
  });
}

/**
 * Render up to `maxPages` pages of an image-only / scanned PDF to JPEG Data URLs via lazy-loaded pdfjs-dist.
 */
export async function renderScannedPdfToDataUrls(file, { maxPages = 4, scale = 2.0 } = {}) {
  if (!file || typeof document === 'undefined') return [];
  try {
    const pdfjsLib = await import('pdfjs-dist');
    if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
      try {
        const workerMod = await import('pdfjs-dist/build/pdf.worker.min.js?url');
        if (workerMod?.default) pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
      } catch {
        // fallback cleanly
      }
    }

    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({
      data: new Uint8Array(buf),
      disableWorker: typeof window === 'undefined' || !pdfjsLib.GlobalWorkerOptions?.workerSrc,
      useSystemFonts: true,
    }).promise;
    const total = Math.min(pdf.numPages || 1, maxPages);
    const urls = [];

    for (let p = 1; p <= total; p++) {
      const page = await pdf.getPage(p);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      urls.push(canvas.toDataURL('image/jpeg', 0.9));
    }
    return urls;
  } catch {
    return [];
  }
}

/**
 * Parse Vision/Text AI JSON response with graceful recovery if long calendars get truncated mid-array.
 */
export function recoverTruncatedJsonEvents(raw, arrayKey = 'events') {
  const clean = String(raw || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const first = clean.indexOf('{');
  if (first === -1) return null;

  const last = clean.lastIndexOf('}');
  if (last > first) {
    try {
      const full = JSON.parse(clean.slice(first, last + 1));
      if (full && typeof full === 'object') return full;
    } catch {
      // Fall through to truncated-stream recovery
    }
  }

  const slice = clean.slice(first);
  const out = {};
  for (const key of ['schoolName', 'academicYear', 'termLabel']) {
    const m = new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`).exec(slice);
    if (m) out[key] = m[1];
  }
  for (const key of ['startYear', 'endYear']) {
    const m = new RegExp(`"${key}"\\s*:\\s*(\\d{4})`).exec(slice);
    if (m) out[key] = Number(m[1]);
  }

  const arrMatch = new RegExp(`"${arrayKey}"\\s*:\\s*\\[`).exec(slice);
  if (!arrMatch) return null;

  const items = [];
  let inStr = false;
  let escape = false;
  let depth = 0;
  let objStart = -1;

  for (let i = arrMatch.index + arrMatch[0].length; i < slice.length; i++) {
    const ch = slice[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === '\\' && inStr) {
      escape = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;

    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && objStart !== -1) {
        try {
          const parsedObj = JSON.parse(slice.slice(objStart, i + 1));
          if (parsedObj && typeof parsedObj === 'object') items.push(parsedObj);
        } catch {
          // skip malformed trailing object
        }
        objStart = -1;
      }
    } else if (ch === ']' && depth === 0) {
      break;
    }
  }

  if (items.length === 0) return null;
  out[arrayKey] = items;
  return out;
}

/** Merge multi-tile OCR outputs cleanly while removing overlapping strip seam duplicates and Markdown/AI chatter. */
export function dedupeOcrLines(tileTexts = []) {
  const seen = new Set();
  const out = [];
  const metaPreambleRe =
    /^(?:the image (?:is|shows|appears|contains|depicts)|here(?:'s| is)\b|this is an?\b|based on the image\b|i (?:can|could|see|extracted)\b|below is\b|transcribed(?: text)?\s*:|extracted text\s*:|ocr output\s*:)/i;
  for (const block of tileTexts || []) {
    const lines = String(block || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map(l =>
        l
          .trim()
          .replace(/^(?:\s*(?:>|│)\s*)+/, '')
          .replace(/^\s*#{1,6}\s+/, '')
          .trim()
      )
      .filter(l => Boolean(l) && !metaPreambleRe.test(l));
    for (const line of lines) {
      const norm = line.toLowerCase().replace(/\s+/g, ' ');
      // Preserve repeated generic section headers (e.g. "FIRST SEMESTER") only once, and skip overlap dupes
      if (seen.has(norm)) continue;
      seen.add(norm);
      out.push(line);
    }
  }
  return out.join('\n');
}
