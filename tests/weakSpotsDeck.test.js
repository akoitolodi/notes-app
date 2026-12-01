import { describe, it, expect, beforeEach } from 'vitest';
import {
  extractMissedExamCards,
  recordWeakSpotCards,
  getWeakSpotCards,
  rateWeakSpotCard,
  clearWeakSpotDeck,
} from '../src/lib/weakSpotsDeck';

const memStore = new Map();
globalThis.localStorage = {
  getItem: k => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: k => memStore.delete(k),
  clear: () => memStore.clear(),
};

describe('Auto Weak-Spots Mistake Deck (Phase 2, Feature #4)', () => {
  beforeEach(() => {
    memStore.clear();
    clearWeakSpotDeck();
  });

  it('extracts only missed exam questions and resolves answers across question types', () => {
    const paper = {
      parts: [
        {
          id: 'p1',
          type: 'mcq',
          title: 'Multiple Choice',
          items: [
            {
              prompt: 'What is the time complexity of binary search?',
              options: ['O(n)', 'O(log n)', 'O(n^2)'],
              answerIndex: 1,
              explanation: 'It halves the search space each step.',
            },
            {
              prompt: 'Which data structure is LIFO?',
              options: ['Queue', 'Stack'],
              answerIndex: 1,
            },
          ],
        },
        {
          id: 'p2',
          type: 'true_false',
          title: 'True or False',
          items: [
            { prompt: 'TCP is connectionless.', isTrue: false },
          ],
        },
      ],
    };
    const report = {
      itemResults: {
        'p1-0': { correct: false },
        'p1-1': { correct: true },
        'p2-0': { correct: false },
      },
    };

    const missed = extractMissedExamCards(paper, report, { subject: 'CS 101', examTitle: 'Midterm' });
    expect(missed).toHaveLength(2);
    expect(missed[0].q).toContain('binary search');
    expect(missed[0].a).toContain('O(log n)');
    expect(missed[0].a).toContain('halves the search space');
    expect(missed[1].a).toContain('False');
  });

  it('deduplicates repeat misses, increments missCount, and graduates mastered cards', () => {
    const now = 1_000_000;
    const card = { q: 'Define normalization', a: 'Organizing tables to reduce redundancy', subject: 'DBMS' };
    const r1 = recordWeakSpotCards([card], now);
    expect(r1).toEqual({ added: 1, reinforced: 0, total: 1 });

    const r2 = recordWeakSpotCards([card], now + 5000);
    expect(r2).toEqual({ added: 0, reinforced: 1, total: 1 });

    const deck = getWeakSpotCards({ now: now + 5000 });
    expect(deck).toHaveLength(1);
    expect(deck[0].missCount).toBe(2);
    expect(deck[0].isWeakSpot).toBe(true);

    // Rate Good -> Good -> Easy (reaches 3 reps on Easy -> graduates out of Weak Spots)
    const id = deck[0].weakSpotId;
    expect(rateWeakSpotCard(id, 'good', now + 10_000).graduated).toBe(false);
    expect(rateWeakSpotCard(id, 'good', now + 20_000).graduated).toBe(false);
    expect(rateWeakSpotCard(id, 'easy', now + 30_000).graduated).toBe(true);
    expect(getWeakSpotCards()).toHaveLength(0);
  });
});
