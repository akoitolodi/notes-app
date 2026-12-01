import { describe, it, expect } from 'vitest';
import { extractCramSheetSections, buildCramSheetPDF } from '../src/lib/cramSheetPdf';

describe('1-Page Printable Cram Sheet PDF (Phase 2, Feature #5)', () => {
  it('extracts formulas, bold definitions, flashcards, and key bullets while deduplicating', () => {
    const notes = [
      {
        title: 'Physics Ch 1',
        body: [
          '## Kinematics',
          '- **Velocity**: Rate of change of displacement over time',
          '- **Velocity**: Rate of change of displacement over time',
          'Formula: $v = v_0 + a t$',
          'F = m * a',
          '- Always check SI units before substituting values',
        ].join('\n'),
        flashcards: [{ q: 'Unit of Force', a: 'Newton (kg·m/s^2)' }],
      },
    ];

    const out = extractCramSheetSections(notes, { title: 'Physics 101' });
    expect(out.noteCount).toBe(1);
    expect(out.formulas.some(f => f.includes('v = v_0 + a t'))).toBe(true);
    expect(out.formulas.some(f => f.includes('F = m * a'))).toBe(true);
    expect(out.definitions.filter(d => d.startsWith('Velocity:'))).toHaveLength(1);
    expect(out.definitions.some(d => d.includes('Unit of Force'))).toBe(true);
    expect(out.takeaways.some(t => t.includes('SI units'))).toBe(true);
  });

  it('always stays strictly 1 page even for large folders with 40+ notes', () => {
    const manyNotes = Array.from({ length: 45 }, (_, i) => ({
      title: `Lecture ${i + 1}`,
      body: `- **Concept ${i + 1}**: Important exam definition number ${i + 1} with extra detail.\n$E_${i} = m c^2 + ${i}$\n- Key takeaway bullet for lecture ${i + 1} about algorithms and complexity.`,
    }));

    const doc = buildCramSheetPDF({ title: 'CS Finals', notes: manyNotes });
    expect(doc.getNumberOfPages()).toBe(1);
  });
});
