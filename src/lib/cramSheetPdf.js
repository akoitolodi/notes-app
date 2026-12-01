/**
 * cramSheetPdf — 100% offline 1-Page Printable 2-Column Cram Sheet PDF Generator.
 * Compresses an entire course or folder (formulas, definitions, flashcards, and key bullets)
 * onto a single US Letter (8.5" x 11") cheat sheet.
 */
import { jsPDF } from 'jspdf';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

function cleanForPdf(str) {
  return String(str || '')
    .replace(/\r/g, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, '-')
    .replace(/•/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[\[([^\[\]|]+)(?:\|([^\[\]]+))?\]\]/g, (_, t, a) => a || t)
    .replace(/\s+/g, ' ')
    .trim();
}

function dedupePush(arr, seen, raw, maxLen = 170) {
  const clean = cleanForPdf(raw).slice(0, maxLen);
  if (!clean || clean.length < 4) return;
  const key = clean.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 64);
  if (!key || seen.has(key)) return;
  seen.add(key);
  arr.push(clean);
}

/**
 * Extract high-signal Formulas, Definitions/Terms, Flashcard Q&As, and Key Bullets
 * from an array of notes (100% offline, deterministic).
 */
export function extractCramSheetSections(notes = [], { title = 'Study Cram Sheet' } = {}) {
  const formulas = [];
  const definitions = [];
  const takeaways = [];
  const seenF = new Set();
  const seenD = new Set();
  const seenT = new Set();

  const validNotes = (notes || []).filter(n => n && !n.trashed);

  for (const note of validNotes) {
    const body = String(note.body || '').replace(/```[\s\S]*?```/g, '\n');

    // 1. Pull KaTeX inline/block formulas
    const mathMatches = body.match(/\$\$[^$]+\$\$|\$[^$\n]{2,90}\$/g) || [];
    for (const m of mathMatches) {
      const expr = m.replace(/^\$+|\$+$/g, '').trim();
      if (expr.length >= 3) dedupePush(formulas, seenF, expr, 120);
    }

    // 2. Scan lines for equations, bold definitions, and concise bullets
    const lines = body.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('![')) continue;

      // Equation line (e.g. "F = m * a" or "v = d / t")
      if (
        !line.startsWith('#') &&
        line.length <= 95 &&
        /[A-Za-z0-9)]\s*=\s*[^=]/.test(line) &&
        /[+\-*/^()√∑]/.test(line)
      ) {
        dedupePush(formulas, seenF, line.replace(/^[-*•]\s+/, ''), 110);
        continue;
      }

      // Bold term definition: "- **Term**: explanation" or "**Term** - explanation"
      const defMatch = line.match(/^(?:[-*•]\s+)?\*\*([^*]{2,50})\*\*\s*[:\-—–]\s*(.+)$/);
      if (defMatch) {
        dedupePush(definitions, seenD, `${defMatch[1].trim()}: ${defMatch[2].trim()}`, 160);
        continue;
      }

      // Plain "Term: short definition" bullet
      const colonBullet = line.match(/^[-*•]\s+([A-Za-z0-9 ()/_-]{2,36}):\s+(.{8,140})$/);
      if (colonBullet) {
        dedupePush(definitions, seenD, `${colonBullet[1].trim()}: ${colonBullet[2].trim()}`, 160);
        continue;
      }

      // High-signal bullets & headings
      if (/^[-*•]\s+/.test(line)) {
        const txt = line.replace(/^[-*•]\s+(?:\[[ xX]\]\s+)?/, '');
        if (txt.length >= 10) dedupePush(takeaways, seenT, txt, 150);
      }
    }

    // 3. Pull AI-extracted terms from note blocks
    for (const b of note.blocks || []) {
      for (const t of b?.terms || []) {
        if (t?.term && t?.meaning) {
          dedupePush(definitions, seenD, `${t.term}: ${t.meaning}`, 160);
        }
      }
    }

    // 4. Pull flashcards as ultra-compact Q -> A definitions
    for (const fc of note.flashcards || []) {
      if (fc?.q && fc?.a) {
        dedupePush(definitions, seenD, `${fc.q} -> ${fc.a}`, 165);
      }
    }
  }

  return {
    title: cleanForPdf(title) || 'Study Cram Sheet',
    noteCount: validNotes.length,
    formulas: formulas.slice(0, 22),
    definitions: definitions.slice(0, 36),
    takeaways: takeaways.slice(0, 32),
  };
}

/**
 * Render a strictly 1-page, 2-column US Letter Cram Sheet PDF.
 */
export function buildCramSheetPDF({ title = 'Study Cram Sheet', notes = [] } = {}) {
  const data = extractCramSheetSections(notes, { title });
  const doc = new jsPDF({ unit: 'mm', format: 'letter' });
  const pageW = doc.internal.pageSize.getWidth();   // 215.9 mm
  const pageH = doc.internal.pageSize.getHeight();  // 279.4 mm
  const marginX = 11;
  const colGap = 6;
  const colW = (pageW - marginX * 2 - colGap) / 2;
  const topY = 25;
  const bottomY = pageH - 12;

  // Compact header banner
  doc.setFillColor(24, 24, 27);
  doc.rect(marginX, 9, pageW - marginX * 2, 12, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(255, 255, 255);
  doc.text(`${data.title.toUpperCase()}  ·  1-PAGE CRAM SHEET`.slice(0, 72), marginX + 3, 16.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(212, 212, 216);
  const meta = `${data.noteCount} note${data.noteCount === 1 ? '' : 's'} · ${new Date().toLocaleDateString()}`;
  doc.text(meta, pageW - marginX - 3, 16.5, { align: 'right' });

  // Vertical divider between the 2 columns
  const midX = marginX + colW + colGap / 2;
  doc.setDrawColor(220, 220, 224);
  doc.setLineWidth(0.25);
  doc.line(midX, topY, midX, bottomY);

  let col = 0; // 0 = left, 1 = right
  let y = topY;
  let overflowCount = 0;

  const colX = () => (col === 0 ? marginX : marginX + colW + colGap);

  const advanceSpace = needed => {
    if (y + needed <= bottomY) return true;
    if (col === 0) {
      col = 1;
      y = topY;
      return y + needed <= bottomY;
    }
    return false; // strictly 1 page
  };

  const drawSectionHeader = label => {
    if (!advanceSpace(8)) return false;
    doc.setFillColor(244, 244, 245);
    doc.rect(colX(), y - 3.6, colW, 5.2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(24, 24, 27);
    doc.text(label.toUpperCase(), colX() + 1.8, y);
    y += 4.2;
    return true;
  };

  const drawItem = (text, { mono = false } = {}) => {
    doc.setFont(mono ? 'courier' : 'helvetica', 'normal');
    doc.setFontSize(mono ? 7.6 : 7.8);
    doc.setTextColor(35, 35, 40);
    const wrapped = doc.splitTextToSize(`- ${text}`, colW - 1.5);
    const needed = wrapped.length * 3.4 + 1.1;
    if (!advanceSpace(needed)) {
      overflowCount += 1;
      return false;
    }
    for (const ln of wrapped) {
      doc.text(ln, colX() + 0.8, y);
      y += 3.4;
    }
    y += 1.0;
    return true;
  };

  const sections = [
    { label: 'Formulas & Equations', items: data.formulas, mono: true },
    { label: 'Key Terms & Definitions', items: data.definitions, mono: false },
    { label: 'Core Takeaways & Bullets', items: data.takeaways, mono: false },
  ];

  let drewAny = false;
  for (const sec of sections) {
    if (sec.items.length === 0) continue;
    if (!drawSectionHeader(sec.label)) {
      overflowCount += sec.items.length;
      break;
    }
    drewAny = true;
    for (const item of sec.items) {
      drawItem(item, { mono: sec.mono });
    }
    y += 1.6;
  }

  if (!drewAny) {
    drawSectionHeader('Summary');
    drawItem('Add bullet points, bold terms (**Term**: meaning), or formulas ($...$) to populate this cram sheet.');
  }

  // Compact footer
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.5);
  doc.setTextColor(120, 120, 128);
  const foot = overflowCount > 0
    ? `Notes by Bai · 1-Page Cram Sheet (+${overflowCount} extra items trimmed to fit 1 page)`
    : 'Notes by Bai · 1-Page Cram Sheet';
  doc.text(foot, pageW / 2, pageH - 6, { align: 'center' });

  return doc;
}

export async function exportFolderCramSheetPDF({ folderName = 'Study', notes = [] } = {}) {
  const doc = buildCramSheetPDF({ title: folderName, notes });
  const safe =
    String(folderName || 'cram-sheet')
      .replace(/[^a-z0-9_-]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 42) || 'cram-sheet';
  const filename = `${safe}-cram-sheet.pdf`;

  if (Capacitor.isNativePlatform?.()) {
    const dataUri = doc.output('datauristring');
    const b64 = dataUri.split(',')[1];
    const written = await Filesystem.writeFile({
      path: filename,
      data: b64,
      directory: Directory.Cache,
    });
    try {
      await Share.share({
        title: filename,
        files: [written.uri],
        dialogTitle: 'Print or Save 1-Page Cram Sheet PDF',
      });
      return 'shared';
    } catch (err) {
      if (/cancel|abort/i.test(String(err?.message || err))) return 'cancelled';
      throw err;
    }
  }

  doc.save(filename);
  return 'downloaded';
}
