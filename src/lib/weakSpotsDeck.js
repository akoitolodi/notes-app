/**
 * weakSpotsDeck — Automatically captures missed questions from Bond-Paper Exams & quizzes
 * into a deduplicated, SM-2 scheduled "Weak Spots" review deck.
 */
import { normalizeCardState, scheduleCard, isCardDue } from './spacedRepetition';

export const WEAK_SPOTS_KEY = 'aicn:weakSpotsDeck:v1';
const MAX_WEAK_SPOTS = 150;

function makeWeakSpotId(subject, question) {
  const norm = `${String(subject || 'general').trim().toLowerCase()}::${String(question || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 140)}`;
  let h = 2166136261;
  for (let i = 0; i < norm.length; i += 1) {
    h ^= norm.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `ws_${(h >>> 0).toString(36)}`;
}

function readRawDeck() {
  if (typeof localStorage === 'undefined') return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(WEAK_SPOTS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRawDeck(list) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(WEAK_SPOTS_KEY, JSON.stringify(list.slice(0, MAX_WEAK_SPOTS)));
  } catch {
    // ignore quota errors
  }
}

function resolveCorrectAnswerText(item) {
  if (!item || typeof item !== 'object') return '';
  let base = '';
  if (Array.isArray(item.options) && typeof item.answerIndex === 'number' && item.options[item.answerIndex] != null) {
    base = String(item.options[item.answerIndex]);
  } else if (Array.isArray(item.choices) && typeof item.answerIndex === 'number' && item.choices[item.answerIndex] != null) {
    base = String(item.choices[item.answerIndex]);
  } else if (Array.isArray(item.answers) && item.answers.length > 0) {
    base = item.answers.map(a => String(a)).join(', ');
  } else if (item.answer != null && String(item.answer).trim() !== '') {
    base = String(item.answer);
  } else if (item.correctAnswer != null && String(item.correctAnswer).trim() !== '') {
    base = String(item.correctAnswer);
  } else if (typeof item.isTrue === 'boolean') {
    base = item.isTrue ? 'True' : 'False';
  }
  const exp = String(item.explanation || item.rationale || '').trim();
  if (base && exp && !exp.toLowerCase().includes(base.toLowerCase())) {
    return `**${base}**\n\n${exp}`;
  }
  return base || exp || 'Review this topic in your notes.';
}

/**
 * Extract missed objective/graded questions from a checked Bond-Paper Exam into flashcard candidates.
 */
export function extractMissedExamCards(paper, report, { subject = 'General', examTitle = 'Practice Exam', sourceNoteId = null } = {}) {
  if (!paper || !report?.itemResults) return [];
  const cards = [];
  for (const part of paper.parts || []) {
    const items = Array.isArray(part?.items) ? part.items : [];
    for (let qi = 0; qi < items.length; qi += 1) {
      const item = items[qi];
      const key = `${part.id || part.type}-${qi}`;
      const res = report.itemResults[key];
      if (!res || res.correct !== false) continue;
      const q = String(item?.prompt || item?.question || item?.statement || '').trim();
      if (!q) continue;
      const a = resolveCorrectAnswerText(item);
      cards.push({
        q,
        a,
        subject: String(subject || 'General').trim() || 'General',
        sourceTitle: String(examTitle || part.title || 'Practice Exam').trim(),
        sourceNoteId: typeof sourceNoteId === 'number' ? sourceNoteId : null,
      });
    }
  }
  return cards;
}

/** Add or reinforce missed questions in the Weak Spots deck (deduplicated, due immediately). */
export function recordWeakSpotCards(cards = [], now = Date.now()) {
  if (!Array.isArray(cards) || cards.length === 0) return { added: 0, reinforced: 0, total: readRawDeck().length };
  const deck = readRawDeck();
  const byId = new Map(deck.map(c => [c.id, c]));
  let added = 0;
  let reinforced = 0;

  for (const c of cards) {
    const q = String(c?.q || '').trim();
    if (!q) continue;
    const subject = String(c?.subject || 'General').trim() || 'General';
    const id = makeWeakSpotId(subject, q);
    const existing = byId.get(id);
    if (existing) {
      existing.missCount = (existing.missCount || 1) + 1;
      existing.a = String(c.a || existing.a || '').trim();
      existing.updatedAt = now;
      existing.state = {
        ...normalizeCardState(existing.state),
        status: 'learning',
        nextReviewAt: now,
      };
      reinforced += 1;
    } else {
      const entry = {
        id,
        q,
        a: String(c.a || '').trim(),
        subject,
        sourceTitle: String(c.sourceTitle || 'Exam Mistake').trim(),
        sourceNoteId: typeof c.sourceNoteId === 'number' ? c.sourceNoteId : null,
        missCount: 1,
        createdAt: now,
        updatedAt: now,
        state: {
          ...normalizeCardState(null),
          status: 'learning',
          nextReviewAt: now,
        },
      };
      byId.set(id, entry);
      added += 1;
    }
  }

  const next = [...byId.values()].sort(
    (a, b) => (b.missCount || 1) - (a.missCount || 1) || (b.updatedAt || 0) - (a.updatedAt || 0)
  );
  writeRawDeck(next);
  return { added, reinforced, total: next.length };
}

/** Return weak-spot cards shaped for ReviewDashboardScreen's flashcard queue. */
export function getWeakSpotCards({ dueOnly = false, now = Date.now() } = {}) {
  const deck = readRawDeck();
  const mapped = deck.map(entry => {
    const state = normalizeCardState(entry.state);
    return {
      isWeakSpot: true,
      weakSpotId: entry.id,
      noteId: entry.sourceNoteId ?? null,
      folderId: null,
      cardIndex: -1,
      folderName: entry.subject || 'Weak Spots',
      noteTitle: entry.sourceTitle || 'Exam Mistake',
      subject: entry.subject || 'General',
      missCount: entry.missCount || 1,
      card: { q: entry.q, a: entry.a },
      state,
    };
  });
  const filtered = dueOnly ? mapped.filter(item => isCardDue(item.state, now)) : mapped;
  return filtered.sort((a, b) => b.missCount - a.missCount || (a.state.nextReviewAt || 0) - (b.state.nextReviewAt || 0));
}

/** Rate a weak-spot card using SM-2; graduates (removes) mastered cards after 3+ reps on 'easy'. */
export function rateWeakSpotCard(weakSpotId, rating, now = Date.now()) {
  const deck = readRawDeck();
  const idx = deck.findIndex(c => c.id === weakSpotId);
  if (idx === -1) return { nextState: null, graduated: false };

  const nextState = scheduleCard(deck[idx].state, rating, now);
  const graduated = rating === 'easy' && nextState.reps >= 3;
  if (graduated) {
    deck.splice(idx, 1);
  } else {
    deck[idx] = { ...deck[idx], state: nextState, updatedAt: now };
  }
  writeRawDeck(deck);
  return { nextState, graduated };
}

export function removeWeakSpotCard(weakSpotId) {
  const deck = readRawDeck().filter(c => c.id !== weakSpotId);
  writeRawDeck(deck);
}

export function clearWeakSpotDeck() {
  writeRawDeck([]);
}
