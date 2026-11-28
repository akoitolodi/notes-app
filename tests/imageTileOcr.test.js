import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  computeImageTiles,
  recoverTruncatedJsonEvents,
  dedupeOcrLines,
} from '../src/lib/imageTileOcr';
import { extractSchoolCalendarFromInput } from '../src/lib/schoolCalendar';
import {
  PROVIDERS,
  MODE_KEY,
  PROVIDER_KEY,
  BASEURL_KEY,
  MODEL_KEY,
  setKeyForProvider,
} from '../src/lib/aiConfig';
import { clearRouteTelemetry } from '../src/lib/aiRouter';

const memStore = new Map();
globalThis.localStorage = {
  getItem: k => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: k => memStore.delete(k),
  clear: () => memStore.clear(),
};

describe('High-Res Image Tiling, Truncated-JSON Recovery & Multi-Photo Calendar OCR', () => {
  beforeEach(() => {
    memStore.clear();
    clearRouteTelemetry();
    localStorage.setItem(MODE_KEY, 'direct');
    localStorage.setItem(PROVIDER_KEY, 'gemini');
    localStorage.setItem(BASEURL_KEY, PROVIDERS.gemini.baseUrl);
    localStorage.setItem(MODEL_KEY, 'gemini-2.5-flash');
    setKeyForProvider('gemini', 'AIza_test_key');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('slices tall portrait & wide landscape calendars into overlapping high-res strips', () => {
    const portrait = computeImageTiles(1080, 2400);
    expect(portrait.length).toBe(3);
    expect(portrait[0].sy).toBe(0);
    expect(portrait[1].sy).toBeLessThan(portrait[0].sy + portrait[0].sh);
    expect(portrait[2].sy + portrait[2].sh).toBe(2400);

    const wide = computeImageTiles(2400, 1200);
    expect(wide.length).toBe(3);
    expect(wide[0].sx).toBe(0);
    expect(wide[1].sx).toBeLessThan(wide[0].sx + wide[0].sw);
    expect(wide[2].sx + wide[2].sw).toBe(2400);

    const compact = computeImageTiles(900, 900);
    expect(compact.length).toBe(1);
    expect(compact[0].label).toBe('Full page');
  });

  it('recovers complete events from truncated Vision/Text JSON responses', () => {
    const truncated = `{
      "schoolName": "Holy Name University",
      "academicYear": "2026-2027",
      "startYear": 2026,
      "endYear": 2027,
      "events": [
        { "term": "first", "title": "Start of Classes", "startDate": "2026-07-08", "endDate": "2026-07-08", "kind": "milestone", "audience": "all" },
        { "term": "first", "title": "Midterm Examination", "startDate": "2026-09-01", "endDate": "2026-09-07", "kind": "exam", "audience": "all" },
        { "term": "second", "title": "Incomplete Cut Off Row", "startDate": "2026-11-2`;

    const recovered = recoverTruncatedJsonEvents(truncated, 'events');
    expect(recovered?.schoolName).toBe('Holy Name University');
    expect(recovered?.startYear).toBe(2026);
    expect(recovered?.events).toHaveLength(2);
    expect(recovered?.events[1].title).toBe('Midterm Examination');
  });

  it('deduplicates overlapping strip lines in order', () => {
    const merged = dedupeOcrLines([
      'HOLY NAME UNIVERSITY\nFIRST SEMESTER\nJuly 8 Start of Classes\nAugust 21 Ninoy Aquino Day',
      'August 21 Ninoy Aquino Day\nSeptember 1-7 Midterm Examination\nOct 29-Nov 7 Final Examination',
    ]);
    const lines = merged.split('\n');
    expect(lines).toEqual([
      'HOLY NAME UNIVERSITY',
      'FIRST SEMESTER',
      'July 8 Start of Classes',
      'August 21 Ninoy Aquino Day',
      'September 1-7 Midterm Examination',
      'Oct 29-Nov 7 Final Examination',
    ]);
  });

  it('extractSchoolCalendarFromInput runs 2-stage verbatim OCR across multi-photo uploads', async () => {
    let callIdx = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        callIdx += 1;
        const text =
          callIdx === 1
            ? 'HOLY NAME UNIVERSITY\nACADEMIC YEAR 2026-2027\nFIRST SEMESTER\nJuly 8 Start of Classes\nAugust 21 Ninoy Aquino Day\nSeptember 1-7 Midterm Examination\nOct 29-Nov 7 Final Examination'
            : 'Oct 29-Nov 7 Final Examination\nSECOND SEMESTER\nNovember 23 Start of Classes\nDecember 19 Last school day of 2026\nJanuary 4 Start of Class 2027\nFebruary 1-6 Midterm Examination';
        return new Response(
          JSON.stringify({ choices: [{ message: { content: text } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );

    const res = await extractSchoolCalendarFromInput({
      imageDataUrls: ['data:image/jpeg;base64,/9j/part1', 'data:image/jpeg;base64,/9j/part2'],
    });
    expect(callIdx).toBe(2);
    expect(res.events.length).toBeGreaterThanOrEqual(6);
    expect(res.events.some(e => e.term === 'first' && e.startDate === '2026-07-08')).toBe(true);
    expect(res.events.some(e => e.term === 'second' && e.startDate === '2027-02-01')).toBe(true);
  });

  it('recovers events when single-image Vision AI returns plain text instead of JSON', async () => {
    const plainCalendarReply = `ACADEMIC YEAR 2026-2027
FIRST SEMESTER
July 8 Start of Classes
September 1-7 Midterm Examination
SECOND SEMESTER
November 23 Start of Classes`;

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: plainCalendarReply } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );

    const res = await extractSchoolCalendarFromInput({
      imageDataUrl: 'data:image/jpeg;base64,/9j/single',
    });
    expect(res.events.length).toBe(3);
    expect(res.events[0].startDate).toBe('2026-07-08');
  });
});
