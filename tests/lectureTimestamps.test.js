import { describe, it, expect } from 'vitest';
import {
  formatTimestamp,
  parseTimestampToSeconds,
  extractTimestampsFromMarkdown,
  appendTimestampMarkersToNotes,
} from '../src/lib/lectureTimestamps';

describe('Timestamped Lecture Notes (Phase 3, Feature #8)', () => {
  it('formats and parses MM:SS and H:MM:SS timestamps accurately', () => {
    expect(formatTimestamp(0)).toBe('00:00');
    expect(formatTimestamp(252)).toBe('04:12');
    expect(formatTimestamp(3725)).toBe('1:02:05');

    expect(parseTimestampToSeconds('[04:12]')).toBe(252);
    expect(parseTimestampToSeconds('1:02:05')).toBe(3725);
    expect(parseTimestampToSeconds('04:99')).toBeNull();
    expect(parseTimestampToSeconds('not-a-time')).toBeNull();
  });

  it('extracts ordered timestamp markers from Markdown notes', () => {
    const md = [
      '# OS Lecture 4',
      '- [02:15] Deadlock necessary conditions',
      'Regular line without stamp',
      '- [14:08] Banker algorithm example',
    ].join('\n');

    const extracted = extractTimestampsFromMarkdown(md);
    expect(extracted).toHaveLength(2);
    expect(extracted[0]).toMatchObject({ label: '02:15', seconds: 135, lineText: 'Deadlock necessary conditions' });
    expect(extracted[1]).toMatchObject({ label: '14:08', seconds: 848, lineText: 'Banker algorithm example' });
  });

  it('appends a sorted Lecture Timeline section when markers are present', () => {
    const out = appendTimestampMarkersToNotes('# Notes\nSummary text.', [
      { seconds: 310, label: 'Formula' },
      { seconds: 45, label: 'Exam Hint' },
    ]);
    expect(out).toContain('## Lecture Timeline');
    expect(out.indexOf('[00:45] Exam Hint')).toBeLessThan(out.indexOf('[05:10] Formula'));
  });
});
