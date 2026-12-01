/**
 * whiteboardOcr — Shared engine for:
 * - Feature #9A: Whiteboard / notebook photo -> clean editable KaTeX ($...$/$$...$$) & Markdown tables
 * - Feature #9B: Stylus Palm Rejection + cropping handwritten StrokeLayer ink -> typed text / math
 */
import { aiVision } from './aiCore';
import { enhanceWhiteboardImage } from './imageEnhance';

export const STYLUS_ONLY_KEY = 'aicn:stylusOnly';

export function getStylusOnlyPref() {
  try {
    return localStorage.getItem(STYLUS_ONLY_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setStylusOnlyPref(enabled) {
  try {
    localStorage.setItem(STYLUS_ONLY_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
}

/**
 * Palm Rejection rule for StrokeLayer PointerEvents:
 * - When stylusOnly is true, ignore finger/palm touches ('touch') so you can rest your hand on a tablet,
 *   while always accepting stylus ('pen') and PC mouse ('mouse').
 */
export function shouldAcceptPointerEvent(e, stylusOnly = false) {
  if (!stylusOnly) return true;
  const pt = String(e?.pointerType || '').toLowerCase();
  if (!pt) return true;
  return pt !== 'touch';
}

/**
 * Compute the vertical midpoint across the first two active touch pointers for two-finger scrolling.
 * Returns null if fewer than two pointers are active.
 */
export function computeTwoFingerMidY(pointerMap) {
  if (!pointerMap || pointerMap.size < 2) return null;
  const iter = pointerMap.values();
  const p1 = iter.next().value;
  const p2 = iter.next().value;
  if (!p1 || !p2 || !Number.isFinite(p1.clientY) || !Number.isFinite(p2.clientY)) return null;
  return (p1.clientY + p2.clientY) / 2;
}

/**
 * Heuristic to distinguish a resting palm from an intentional fingertip touch using PointerEvent contact size.
 * Returns true for touch events whose width or height is >= 28px.
 */
export function isLikelyPalmTouch(e) {
  if (String(e?.pointerType || '').toLowerCase() !== 'touch') return false;
  const w = Number(e?.width) || 0;
  const h = Number(e?.height) || 0;
  return w >= 28 || h >= 28;
}

/** Normalize vision-model LaTeX delimiters and strip stray outer markdown code fences. */
export function normalizeWhiteboardMathOutput(raw = '') {
  let s = String(raw || '').trim();
  if (!s) return '';
  s = s.replace(/^```(?:markdown|md|latex|tex)?\s*\n([\s\S]*?)\n```$/i, '$1').trim();
  // Convert \[ ... \] -> $$ ... $$ and \( ... \) -> $ ... $
  s = s.replace(/\\\[([\s\S]*?)\\\]/g, (_, inner) => `$$\n${inner.trim()}\n$$`);
  s = s.replace(/\\\(([^\n]+?)\\\)/g, (_, inner) => `$${inner.trim()}$`);
  s = s.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return s;
}

/** Compute tight bounding box across drawable strokes (returns null if no ink). */
export function computeStrokesBounds(strokes = []) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let count = 0;

  for (const st of strokes || []) {
    if (!st || st.tool === 'eraser' || !Array.isArray(st.points)) continue;
    for (const p of st.points) {
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
      count += 1;
    }
  }
  if (count === 0) return null;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Render handwritten StrokeLayer strokes onto a crisp white offscreen canvas (dark ink)
 * so vision models read handwritten letters, numbers, and equations with high accuracy.
 */
export function renderStrokesToInkDataUrl(strokes = [], { padding = 28, maxDim = 1400 } = {}) {
  if (typeof document === 'undefined') return '';
  const box = computeStrokesBounds(strokes);
  if (!box) return '';

  const rawW = box.width + padding * 2;
  const rawH = box.height + padding * 2;
  const scale = Math.min(2, maxDim / Math.max(rawW, rawH));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(64, Math.round(rawW * scale));
  canvas.height = Math.max(64, Math.round(rawH * scale));
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-box.minX + padding, -box.minY + padding);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const st of strokes || []) {
    if (!st || st.tool === 'eraser' || st.tool === 'highlighter' || !Array.isArray(st.points) || st.points.length === 0) {
      continue;
    }
    ctx.strokeStyle = '#111111';
    ctx.fillStyle = '#111111';
    if (st.tool === 'text' && st.text) {
      ctx.font = `${st.fontSize || 20}px sans-serif`;
      ctx.fillText(st.text, st.points[0].x, st.points[0].y + (st.fontSize || 20));
      continue;
    }
    ctx.lineWidth = Math.max(2.5, st.width || 4);
    ctx.beginPath();
    ctx.moveTo(st.points[0].x, st.points[0].y);
    for (let i = 1; i < st.points.length; i += 1) {
      ctx.lineTo(st.points[i].x, st.points[i].y);
    }
    if (st.points.length === 1) {
      ctx.arc(st.points[0].x, st.points[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.stroke();
    }
  }
  ctx.restore();
  return canvas.toDataURL('image/png');
}

/**
 * Convert a whiteboard photo OR handwritten stylus canvas into clean editable Markdown + KaTeX.
 */
export async function ocrWhiteboardToKatex(dataUrl, { signal, mode = 'whiteboard' } = {}) {
  if (!dataUrl) throw new Error('No image or handwriting strokes to read.');
  const prepared =
    mode === 'whiteboard' ? await enhanceWhiteboardImage(dataUrl, 'whiteboard', 1600) : dataUrl;

  const systemPrompt =
    'You are an exact handwriting, whiteboard, and math-to-Markdown transcriber for a student notes app. ' +
    'Output ONLY the transcribed clean Markdown. Do NOT add commentary or wrap the whole reply in code fences. ' +
    'Rules: ' +
    '1) Convert every math expression, fraction, exponent, integral, matrix, or formula into valid KaTeX using $...$ for inline math and $$...$$ for display equations. ' +
    '2) Convert any grid or tabular data into a clean GitHub-flavored Markdown table. ' +
    '3) Preserve exact letters, numbers, headings, and bullet points as written.';

  const userPrompt =
    mode === 'ink'
      ? 'Transcribe this handwritten stylus ink accurately into clean editable text, numbers, and KaTeX math ($...$ / $$...$$).'
      : 'Transcribe this whiteboard or notebook photo into clean editable Markdown with KaTeX equations ($...$ / $$...$$) and Markdown tables.';

  const raw = await aiVision({
    dataUrl: prepared,
    systemPrompt,
    userPrompt,
    signal,
  });
  return normalizeWhiteboardMathOutput(raw);
}
