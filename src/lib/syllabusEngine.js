/**
 * syllabusEngine — AI Syllabus Analyzer, Relevance-Verified Multi-Source Fetcher,
 * Safe Formula Evaluator, Hybrid 3-Tier Practical Lab Engine, and Applied Mastery Loop.
 */
import { aiText, createAbortController } from './aiCore';
import { getTavilyKey } from './aiConfig';
import { ocrImage } from './aiFeatures';
import { extractDocument, titleFromFilename } from './docImporter';
import { recoverTruncatedJsonEvents } from './imageTileOcr';
import { searchWikipedia, searchOpenAlex } from './research';
import { recordLearningSignal } from './learnerMemory';
import {
  db,
  COURSE_PALETTE,
  createFolder,
  createNote,
  saveSyllabus,
  updateSyllabusTopicState,
  getSyllabusTopicCache,
  putSyllabusTopicCache,
  logStudyActivity,
} from '../store/db';
import { parseJsonObject, stripThinking } from '../../shared/aiParsers.js';

export const MASTERY_STATES = ['not_started', 'learned', 'practiced', 'mastered'];

export const MASTERY_META = {
  not_started: { label: 'Not Started', short: 'New', tone: 'neutral' },
  learned: { label: 'Learned', short: 'Learned', tone: 'indigo' },
  practiced: { label: 'Practiced', short: 'Practiced', tone: 'amber' },
  mastered: { label: 'Mastered', short: 'Mastered', tone: 'emerald' },
};

const VALID_LAB_TYPES = new Set([
  'native-code',
  'native-math',
  'native-logic',
  'native-net',
  'native-quant',
  'native-algo',
  'formula-calc',
  'case-simulator',
]);

function slugify(str, fallback = 'topic') {
  const s = String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || fallback;
}

/**
 * Pure safe recursive-descent arithmetic expression evaluator for Tier 2 Formula Calculators.
 * Zero eval() / zero new Function() — supports + - * / ^ () and math helpers (sqrt, abs, log, ln, min, max, sin, cos, pow, round).
 */
export function evaluateFormulaSafe(expr, vars = {}) {
  const src = String(expr || '').trim();
  if (!src) return null;

  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = '';
      while (i < src.length && /[0-9.]/.test(src[i])) {
        num += src[i++];
      }
      const val = Number(num);
      if (!Number.isFinite(val)) return null;
      tokens.push({ type: 'num', val });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let id = '';
      while (i < src.length && /[a-zA-Z0-9_]/.test(src[i])) {
        id += src[i++];
      }
      tokens.push({ type: 'id', val: id });
      continue;
    }
    if ('+-*/^(),'.includes(ch)) {
      tokens.push({ type: 'op', val: ch });
      i += 1;
      continue;
    }
    return null;
  }

  let pos = 0;
  const peek = () => tokens[pos] || null;
  const consume = () => tokens[pos++] || null;

  const FUNCS = {
    sqrt: x => Math.sqrt(x),
    abs: x => Math.abs(x),
    ln: x => Math.log(x),
    log: x => Math.log10(x),
    exp: x => Math.exp(x),
    sin: x => Math.sin(x),
    cos: x => Math.cos(x),
    tan: x => Math.tan(x),
    round: x => Math.round(x),
    floor: x => Math.floor(x),
    ceil: x => Math.ceil(x),
    min: (...args) => Math.min(...args),
    max: (...args) => Math.max(...args),
    pow: (a, b) => Math.pow(a, b),
  };

  function parseExpr() {
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek().val === '+' || peek().val === '-')) {
      const op = consume().val;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parsePower();
    while (peek()?.type === 'op' && (peek().val === '*' || peek().val === '/')) {
      const op = consume().val;
      const right = parsePower();
      if (op === '/') {
        if (right === 0) return NaN;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parsePower() {
    let base = parseUnary();
    if (peek()?.type === 'op' && peek().val === '^') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary() {
    if (peek()?.type === 'op' && peek().val === '-') {
      consume();
      return -parseUnary();
    }
    if (peek()?.type === 'op' && peek().val === '+') {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const t = peek();
    if (!t) throw new Error('Unexpected end of expression');
    if (t.type === 'num') {
      consume();
      return t.val;
    }
    if (t.type === 'op' && t.val === '(') {
      consume();
      const val = parseExpr();
      if (peek()?.val === ')') consume();
      return val;
    }
    if (t.type === 'id') {
      consume();
      const lower = t.val.toLowerCase();
      if (peek()?.type === 'op' && peek().val === '(') {
        consume();
        const args = [];
        if (peek()?.val !== ')') {
          args.push(parseExpr());
          while (peek()?.type === 'op' && peek().val === ',') {
            consume();
            args.push(parseExpr());
          }
        }
        if (peek()?.val === ')') consume();
        const fn = FUNCS[lower];
        if (!fn) throw new Error(`Unknown function: ${t.val}`);
        return fn(...args);
      }
      if (lower === 'pi') return Math.PI;
      if (lower === 'e') return Math.E;
      if (Object.prototype.hasOwnProperty.call(vars, t.val)) return Number(vars[t.val]);
      if (Object.prototype.hasOwnProperty.call(vars, lower)) return Number(vars[lower]);
      return 0;
    }
    throw new Error('Invalid token');
  }

  try {
    const out = parseExpr();
    if (pos < tokens.length || !Number.isFinite(out)) return null;
    return Math.round(out * 1e6) / 1e6;
  } catch {
    return null;
  }
}

/** Extract syllabus text from uploaded PDF/DOCX/PPTX/TXT, photo OCR, or pasted text. */
export async function extractSyllabusSource({ file = null, imageFile = null, pastedText = '' } = {}) {
  const pasted = String(pastedText || '').trim();
  if (pasted) {
    return { text: pasted, sourceTitle: 'Pasted Syllabus' };
  }
  if (imageFile) {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read syllabus image.'));
      reader.readAsDataURL(imageFile);
    });
    const text = await ocrImage({ imageDataUrl: dataUrl, subject: 'Course Syllabus' });
    if (!text.trim()) throw new Error('Could not detect readable text from this syllabus photo.');
    return { text, sourceTitle: titleFromFilename(imageFile.name || 'Syllabus Photo') };
  }
  if (file) {
    const doc = await extractDocument(file);
    if (!doc?.markdown?.trim()) throw new Error('No readable text found in this syllabus file.');
    return { text: doc.markdown, sourceTitle: doc.title || titleFromFilename(file.name) };
  }
  throw new Error('Upload a PDF/DOCX/PPTX/TXT, take a photo, or paste your syllabus text.');
}

/** Normalize raw parsed syllabus JSON into a rock-solid roadmap schema. */
export function normalizeSyllabusData(rawParsed, fallbackTitle = 'Course Syllabus') {
  const d = rawParsed && typeof rawParsed === 'object' ? rawParsed : {};
  const name = String(d.name || d.courseName || fallbackTitle || 'Course Syllabus').trim();
  const code = String(d.code || d.courseCode || name.split(/\s+/).slice(0, 2).join(' ').toUpperCase())
    .trim()
    .slice(0, 24);
  const domain = String(d.domain || 'general').trim().toLowerCase();
  const overview = String(d.overview || d.description || '').trim();
  const units = Number.isFinite(Number(d.units)) && Number(d.units) > 0 ? Number(d.units) : 3;

  const gradingWeights = Array.isArray(d.gradingWeights)
    ? d.gradingWeights
        .filter(w => w && (w.label || w.name))
        .map(w => ({
          label: String(w.label || w.name).trim(),
          weight: Math.max(0, Math.min(100, Number(w.weight ?? w.pct ?? 0) || 0)),
        }))
        .slice(0, 10)
    : [];

  const assessments = Array.isArray(d.assessments)
    ? d.assessments
        .filter(a => a && a.title)
        .map(a => ({
          title: String(a.title).trim(),
          type: ['exam', 'assignment', 'todo'].includes(a.type) ? a.type : 'exam',
          week: Number.isFinite(Number(a.week)) ? Number(a.week) : null,
          dateHint: String(a.dateHint || a.date || '').trim(),
        }))
        .slice(0, 16)
    : [];

  const seenSlugs = new Set();
  const rawTopics = Array.isArray(d.topics) ? d.topics : [];
  const topics = rawTopics
    .filter(t => t && (t.title || t.name))
    .map((t, idx) => {
      const title = String(t.title || t.name).trim();
      let slug = slugify(t.slug || title, `topic-${idx + 1}`);
      if (seenSlugs.has(slug)) slug = `${slug}-${idx + 1}`;
      seenSlugs.add(slug);

      const labType = VALID_LAB_TYPES.has(t.labType)
        ? t.labType
        : /code|program|algorithm|python|java|sql|html|css|c\+\+/i.test(`${domain} ${title}`)
          ? 'native-code'
          : /subnet|network|firewall|tcp|ip|osi|ethernet/i.test(`${domain} ${title}`)
            ? 'native-net'
            : /logic|algebra|truth|discrete|calculus|equation|function/i.test(`${domain} ${title}`)
              ? 'native-logic'
              : /decision|linear programming|pert|cpm|eoq|queue|quant/i.test(`${domain} ${title}`)
                ? 'native-quant'
                : 'formula-calc';

      const subtopics = Array.isArray(t.subtopics || t.subTopics || t.keySubtopics)
        ? (t.subtopics || t.subTopics || t.keySubtopics)
            .map(s => String(s || '').trim())
            .filter(Boolean)
            .slice(0, 8)
        : [];
      const keyTerms = Array.isArray(t.keyTerms || t.concepts)
        ? (t.keyTerms || t.concepts)
            .map(s => String(s || '').trim())
            .filter(Boolean)
            .slice(0, 8)
        : [];
      const rawDomainKeywords = Array.isArray(t.domainKeywords)
        ? t.domainKeywords.map(k => String(k).toLowerCase().trim()).filter(Boolean)
        : [];
      const mergedKeywords = Array.from(
        new Set([
          ...rawDomainKeywords,
          ...(rawDomainKeywords.length < 3 ? keyTerms.map(k => k.toLowerCase()) : []),
        ])
      ).slice(0, 10);

      return {
        slug,
        week: Number.isFinite(Number(t.week)) ? Math.max(1, Number(t.week)) : idx + 1,
        module: String(t.module || `Module ${Math.floor(idx / 2) + 1}`).trim(),
        title,
        subtopics,
        keyTerms,
        learningObjectives: Array.isArray(t.learningObjectives)
          ? t.learningObjectives.map(String).filter(Boolean).slice(0, 5)
          : [],
        practicalGoal: String(
          t.practicalGoal || `Apply ${title} hands-on with an interactive exercise`
        ).trim(),
        prerequisites: Array.isArray(t.prerequisites)
          ? t.prerequisites.map(String).filter(Boolean).slice(0, 4)
          : [],
        searchQueries:
          Array.isArray(t.searchQueries) && t.searchQueries.length > 0
            ? t.searchQueries.map(String).filter(Boolean).slice(0, 3)
            : [`${name} ${title}`, title],
        domainKeywords: mergedKeywords,
        labType,
        labLanguage: String(t.labLanguage || 'javascript').toLowerCase().trim(),
        starterTask: String(t.starterTask || '').trim(),
        masteryState: MASTERY_STATES.includes(t.masteryState) ? t.masteryState : 'not_started',
        practicalDone: Boolean(t.practicalDone),
        practicalSummary: String(t.practicalSummary || ''),
        masteryScore: Number.isFinite(Number(t.masteryScore)) ? Number(t.masteryScore) : null,
      };
    });

  return {
    code,
    name,
    domain,
    overview,
    units,
    gradingWeights,
    assessments,
    topics,
  };
}

function tryParseSyllabusJson(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const obj = parseJsonObject(raw);
    if (obj && typeof obj === 'object' && Array.isArray(obj.topics) && obj.topics.length > 0) {
      return obj;
    }
  } catch {
    // Fall through to truncated-JSON array recovery
  }
  const recovered = recoverTruncatedJsonEvents(raw, 'topics');
  if (recovered && Array.isArray(recovered.topics) && recovered.topics.length > 0) {
    return recovered;
  }
  return null;
}

const BOILERPLATE_SECTION_RE =
  /^(?:#{1,4}\s*)?(?:university|college|school|department|course)?\s*(?:vision|mission|core\s+values|institutional\s+learning\s+outcomes|program\s+educational\s+objectives|graduate\s+attributes|grading\s+(?:system|criteria|breakdown|scale)|computation\s+of\s+grades|course\s+requirements?|class\s+schedule|consultation\s+hours|instructor\s+information|faculty\s+information|classroom\s+polic(?:y|ies)|class\s+polic(?:y|ies)|attendance\s+polic(?:y|ies)|late\s+submission|drop\s+polic(?:y|ies)|netiquette|academic\s+integrity|plagiarism|references?|bibliography|textbooks?|suggested\s+readings?)\b/i;
const HIGH_VALUE_SECTION_RE =
  /(?:course\s+outline|course\s+content|course\s+description|course\s+learning\s+outcomes|weekly\s+(?:plan|schedule|topics)|learning\s+plan|schedule\s+of\s+topics|instructional\s+plan|topics|prelim|midterm|finals?|^(?:#{1,4}\s*)?(?:week|wk|module|unit|lesson|chapter|topic)\s*\d+)/i;

/**
 * Smartly condense heavy OBE university syllabi to fit free-tier context windows while
 * stripping grading/policies/dates/references and preserving 100% of written topics & subtopics.
 */
export function condenseSyllabusText(rawText, maxChars = 15000) {
  const clean = String(rawText || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (clean.length <= maxChars) return clean;

  const lines = clean.split('\n');
  const headParts = [];
  let headLen = 0;
  let splitIdx = 0;
  for (let i = 0; i < lines.length && headLen < 1200; i++) {
    headParts.push(lines[i]);
    headLen += lines[i].length + 1;
    splitIdx = i + 1;
  }

  const kept = [...headParts];
  let skippingBoilerplate = false;
  for (let i = splitIdx; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (HIGH_VALUE_SECTION_RE.test(trimmed)) {
      skippingBoilerplate = false;
      kept.push(line);
      continue;
    }
    if (BOILERPLATE_SECTION_RE.test(trimmed)) {
      skippingBoilerplate = true;
      continue;
    }
    if (!skippingBoilerplate) {
      kept.push(line);
    }
  }

  const condensed = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (condensed.length <= maxChars) return condensed;

  // Still longer than budget: prioritize outline/weekly lines from the first high-value marker onward
  const outlineIdx = condensed.search(HIGH_VALUE_SECTION_RE);
  if (outlineIdx > 900) {
    const header = condensed.slice(0, 1200);
    const bodyBudget = Math.max(2000, maxChars - header.length - 32);
    return `${header}\n\n[...Course Outline...]\n${condensed.slice(outlineIdx, outlineIdx + bodyBudget)}`;
  }
  return condensed.slice(0, maxChars);
}

/** Deterministic offline parser for Week/Module/Unit outlines + written subtopics. */
export function parseSyllabusOutlineOffline(rawText, fallbackTitle = 'Course Syllabus') {
  const clean = String(rawText || '').replace(/\r\n/g, '\n');
  const lines = clean.split('\n').map(l => l.trim()).filter(Boolean);

  let code = '';
  let name = String(fallbackTitle || '').trim();
  for (const l of lines.slice(0, 15)) {
    const cm = /\b([A-Z]{2,6}\s*[-–]?\s*\d{2,4}[A-Z]?)\b/.exec(l);
    if (cm && !code) {
      code = cm[1].replace(/\s+/g, ' ').trim();
      const rest = l.replace(cm[0], '').replace(/^[:\-–|\s]+|[:\-–|\s]+$/g, '').trim();
      if (rest && rest.length >= 4 && (!name || name === 'Course Syllabus')) {
        name = rest.slice(0, 80);
      }
      break;
    }
  }

  const topicMap = new Map();
  const weekRe = /^(?:[-*•]\s*)?(?:week|wk)\s*(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s*[:\-–|.\s]+(.+)$/i;
  const modRe = /^(?:#{1,4}\s*|[-*•]\s*)?(?:module|unit|lesson|chapter|topic)\s*(\d{1,2})\s*[:\-–|.\s]+(.+)$/i;
  const subBulletRe = /^(?:[-*•]|\d{1,2}\.\d{1,2}|[a-z]\))\s+(.+)$/i;
  const gradingWeights = [];
  const gradeRe = /\b(prelims?|midterms?|finals?|quizzes?|assignments?|projects?|recitation|laboratory|lab|attendance|class\s+standing)\s*[:\-–\s]+(\d{1,3})\s*%/i;

  let curModule = 'Module 1';
  let seqWeek = 1;
  let lastTopic = null;
  for (const line of lines) {
    const gm = gradeRe.exec(line);
    if (gm && gradingWeights.length < 8) {
      const weight = Math.min(100, Number(gm[2]) || 0);
      if (weight > 0) gradingWeights.push({ label: gm[1].trim(), weight });
      continue;
    }

    const mm = modRe.exec(line);
    if (mm) {
      const mNum = Number(mm[1]) || 1;
      const title = mm[2].replace(/\*\*/g, '').replace(/\|.*$/, '').trim();
      if (title.length >= 3 && !/hours|outcomes|assessment/i.test(title.slice(0, 18))) {
        curModule = `Module ${mNum}`;
        const key = title.toLowerCase().slice(0, 48);
        if (!topicMap.has(key)) {
          const entry = {
            week: seqWeek++,
            module: curModule,
            title: title.slice(0, 96),
            subtopics: [],
          };
          topicMap.set(key, entry);
          lastTopic = entry;
        } else {
          lastTopic = topicMap.get(key);
        }
      }
      continue;
    }

    const wm = weekRe.exec(line);
    if (wm) {
      const wNum = Number(wm[1]) || seqWeek;
      const title = wm[3].replace(/\*\*/g, '').replace(/\|.*$/, '').trim();
      if (title.length >= 3 && !/topics?|activities|outcomes|assessment/i.test(title.toLowerCase())) {
        const key = `${wNum}:${title.toLowerCase().slice(0, 40)}`;
        if (!topicMap.has(key)) {
          const entry = {
            week: wNum,
            module: curModule,
            title: title.slice(0, 96),
            subtopics: [],
          };
          topicMap.set(key, entry);
          lastTopic = entry;
        } else {
          lastTopic = topicMap.get(key);
        }
        seqWeek = Math.max(seqWeek, wNum + 1);
      }
      continue;
    }

    const sm = subBulletRe.exec(line);
    if (sm && lastTopic && lastTopic.subtopics.length < 6) {
      const sub = sm[1].replace(/\*\*/g, '').replace(/\|.*$/, '').trim();
      if (
        sub.length >= 4 &&
        sub.length <= 90 &&
        !BOILERPLATE_SECTION_RE.test(sub) &&
        !lastTopic.subtopics.includes(sub)
      ) {
        lastTopic.subtopics.push(sub);
      }
    }
  }

  return normalizeSyllabusData(
    {
      code,
      name: name || fallbackTitle || 'Course Syllabus',
      gradingWeights,
      topics: [...topicMap.values()].slice(0, 24),
    },
    fallbackTitle || 'Course Syllabus'
  );
}

/** Deep AI Syllabus Analysis with topic-first extraction and multi-pass resilience (task: 'syllabus'). */
export async function analyzeSyllabusWithAI({
  rawText,
  courseHint = '',
  signal = null,
  onStatus = null,
} = {}) {
  const clean = String(rawText || '').trim();
  if (!clean) throw new Error('Syllabus text is empty.');
  const condensed = condenseSyllabusText(clean, 15000);
  onStatus?.('Extracting written topics, subtopics & practical labs…');

  const sys = `You are an expert academic curriculum architect. Read the ENTIRE course syllabus and build a capability-driven, topic-first semester learning roadmap.
Rules:
1. IGNORE dates, calendar schedules, class times, rooms, grading weights, attendance rules, and instructor info. Devote 100% of your output to the written topics, subtopics, technical concepts, and hands-on skills.
2. Extract EVERY module/week topic in chronological order (do not skip later weeks!).
3. For each topic, list its exact written "subtopics" (3-6 concrete subtopics/skills from the syllabus), key technical concepts/formulas in "keyTerms" (3-6 items), concrete "learningObjectives", a specific hands-on "practicalGoal" (how a student builds/calculates/analyzes/applies this topic), and 2 domain-qualified "searchQueries" (include field context so homonyms like "Tree" -> "Tree data structure computer science" never return botany!).
4. Assign the best "labType" from: "native-code" | "native-math" | "native-logic" | "native-net" | "native-quant" | "native-algo" | "formula-calc" | "case-simulator".
   - Use "formula-calc" for quantitative/math/physics/chem/finance/accounting/econ formulas.
   - Use "case-simulator" for business, law, ethics, biology, history, art, systems design, or qualitative applied tasks.

OUTPUT ONLY VALID JSON:
{
  "code": "CS 201",
  "name": "Course Title",
  "domain": "computer-science",
  "overview": "2-sentence course capability summary",
  "units": 3,
  "topics": [
    {
      "slug": "topic-slug",
      "week": 1,
      "module": "Module 1",
      "title": "Topic Title",
      "subtopics": ["Subtopic 1", "Subtopic 2", "Subtopic 3"],
      "keyTerms": ["Concept/Formula 1", "Concept 2"],
      "learningObjectives": ["..."],
      "practicalGoal": "Concrete hands-on exercise goal",
      "prerequisites": [],
      "searchQueries": ["domain qualified query 1", "query 2"],
      "domainKeywords": ["kw1", "kw2", "kw3"],
      "labType": "formula-calc",
      "labLanguage": "javascript",
      "starterTask": "Short hands-on prompt or starter problem"
    }
  ]
}`;

  const userBody = `${courseHint ? `Course Hint: ${courseHint}\n\n` : ''}SYLLABUS TEXT:\n---\n${condensed}\n---`;
  let firstErr = null;
  let parsed = null;

  try {
    const raw = await aiText({
      system: sys,
      user: userBody,
      maxTokens: 5600,
      timeoutMs: 240000,
      task: 'syllabus',
      signal,
    });
    parsed = tryParseSyllabusJson(raw);
  } catch (err) {
    if (err?.isCancelled) throw err;
    firstErr = err;
  }

  // Pass 2: Compact topic-only Schema retry if heavy syllabus timed out / truncated / failed
  if (!parsed || !Array.isArray(parsed.topics) || parsed.topics.length === 0) {
    onStatus?.('Heavy syllabus detected — retrying compact topic & subtopic extraction…');
    try {
      const compactSys = `Extract ONLY valid JSON for this course syllabus (no markdown fences). Ignore dates and grading weights — spend all tokens on topics, written subtopics, and hands-on practical goals:
{
  "code": "CS 201",
  "name": "Course Title",
  "domain": "computer-science",
  "overview": "Short capability summary",
  "topics": [
    {
      "week": 1,
      "module": "Module 1",
      "title": "Topic Title",
      "subtopics": ["Subtopic A", "Subtopic B"],
      "practicalGoal": "Short practice task"
    }
  ]
}`;
      const rawCompact = await aiText({
        system: compactSys,
        user: `${courseHint ? `Course Hint: ${courseHint}\n\n` : ''}CONDENSED SYLLABUS:\n${condensed.slice(0, 11000)}`,
        maxTokens: 3600,
        timeoutMs: 180000,
        task: 'fast',
        signal,
      });
      parsed = tryParseSyllabusJson(rawCompact);
    } catch (err) {
      if (err?.isCancelled) throw err;
      firstErr = firstErr || err;
    }
  }

  if (parsed && Array.isArray(parsed.topics) && parsed.topics.length > 0) {
    const normalized = normalizeSyllabusData(parsed, courseHint || 'Course Syllabus');
    if (normalized.topics.length > 0) return normalized;
  }

  // Pass 3: Deterministic Offline Week/Module Outline Recovery
  const offlineFallback = parseSyllabusOutlineOffline(clean, courseHint || 'Course Syllabus');
  if (offlineFallback.topics.length >= 2) {
    return offlineFallback;
  }

  if (firstErr && /resolve host|network|failed to fetch|timed out|401|403|429/i.test(String(firstErr.message || ''))) {
    throw firstErr;
  }
  throw new Error('Could not extract topics from this syllabus. Try pasting the weekly outline section.');
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'can', 'will', 'use', 'used', 'using', 'about',
  'introduction', 'overview', 'module', 'week', 'lesson', 'chapter', 'unit', 'course',
]);

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !STOP_WORDS.has(w));
}

/**
 * Score a fetched external source against the course domain, topic title, keywords, and objectives
 * so homonyms (e.g., botanical trees vs CS data structure trees) are accurately filtered out.
 */
export function scoreSourceRelevance(source, syllabus = {}, topic = {}) {
  if (!source || !source.content) return 0;
  const corpus = `${source.title || ''} ${source.content || ''}`.toLowerCase();
  const titleLower = String(source.title || '').toLowerCase();

  const topicTokens = new Set([
    ...tokenize(topic.title),
    ...(Array.isArray(topic.domainKeywords) ? topic.domainKeywords.map(k => String(k).toLowerCase()) : []),
  ]);
  const domainTokens = new Set([
    ...tokenize(syllabus.name),
    ...tokenize(syllabus.domain),
    ...tokenize((topic.learningObjectives || []).join(' ')),
  ]);

  let score = 0;
  for (const tk of topicTokens) {
    if (titleLower.includes(tk)) score += 3;
    else if (corpus.includes(tk)) score += 1.5;
  }

  let domainHits = 0;
  for (const dk of domainTokens) {
    if (corpus.includes(dk)) domainHits += 1;
  }
  score += Math.min(4, domainHits * 1.1);

  // Penalize classic off-domain disambiguation / botanical / film / album homonyms
  if (/\bmay refer to\b|\bdisambiguation\b/i.test(corpus)) score -= 5;
  if (
    /computer|software|programming|data|math|algebra|network|physics|accounting|economics/i.test(
      `${syllabus.domain || ''} ${syllabus.name || ''}`
    ) &&
    /\b(?:species of|botanical|perennial|woody plant|genus of|studio album|television series|directed by)\b/i.test(
      corpus
    )
  ) {
    score -= 6;
  }

  return Math.round(score * 10) / 10;
}

async function searchWikibooks(query, limit = 2, signal = null) {
  const q = String(query || '').trim();
  if (!q) return [];
  const ctrl = createAbortController(9000, signal);
  try {
    const url =
      'https://en.wikibooks.org/w/api.php?action=query&list=search&utf8=1&format=json&origin=*' +
      `&srlimit=${limit}&srsearch=${encodeURIComponent(q)}`;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return [];
    const data = await res.json();
    const hits = data?.query?.search || [];
    return hits
      .map(h => {
        const title = h.title || '';
        const snippet = String(h.snippet || '').replace(/<[^>]+>/g, '').trim();
        if (!title || !snippet) return null;
        return {
          title,
          url: `https://en.wikibooks.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
          content: snippet.slice(0, 560),
          kind: 'wikibook',
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  } finally {
    ctrl.cleanup();
  }
}

async function searchMdnDocs(query, limit = 2, signal = null) {
  const q = String(query || '').trim();
  if (!q) return [];
  const ctrl = createAbortController(9000, signal);
  try {
    const res = await fetch(
      `https://developer.mozilla.org/api/v1/search?q=${encodeURIComponent(q)}&locale=en-US`,
      { signal: ctrl.signal }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.documents || [])
      .slice(0, limit)
      .map(d => ({
        title: d.title || '',
        url: d.mdn_url ? `https://developer.mozilla.org${d.mdn_url}` : 'https://developer.mozilla.org',
        content: String(d.summary || '').slice(0, 560),
        kind: 'mdn',
      }))
      .filter(d => d.title && d.content);
  } catch {
    return [];
  } finally {
    ctrl.cleanup();
  }
}

/**
 * Fetch multi-source open educational readings (Wikipedia, Wikibooks, OpenAlex, MDN, optional Tavily)
 * and verify relevance against the syllabus domain & learning objectives.
 */
export async function fetchVerifiedTopicSources({ syllabus, topic, signal = null } = {}) {
  const q1 = topic?.searchQueries?.[0] || `${syllabus?.name || ''} ${topic?.title || ''}`.trim();
  const q2 = topic?.searchQueries?.[1] || topic?.title || q1;
  const isWebOrCs = /web|html|css|javascript|typescript|http|dom|api|network|computer/i.test(
    `${syllabus?.domain || ''} ${syllabus?.name || ''} ${topic?.title || ''}`
  );
  const tavilyKey = getTavilyKey();

  const tasks = [
    searchWikipedia(q1, 2, signal),
    searchWikibooks(q2, 2, signal),
    searchOpenAlex(q1, 2, signal),
  ];
  if (isWebOrCs) tasks.push(searchMdnDocs(q2, 2, signal));
  if (tavilyKey) {
    const { webSearch } = await import('./aiCore');
    tasks.push(webSearch(q1, tavilyKey, 2, signal).catch(() => []));
  }

  const raw = (await Promise.all(tasks)).flat();
  const seen = new Set();
  const verified = [];
  let rejectedCount = 0;

  for (const item of raw) {
    if (!item || !item.title || !item.content) continue;
    const key = (item.url || item.title).toLowerCase().replace(/\/+$/, '');
    if (seen.has(key)) continue;
    seen.add(key);

    const score = scoreSourceRelevance(item, syllabus, topic);
    if (score < 1.5) {
      rejectedCount += 1;
      continue;
    }
    verified.push({ ...item, relevanceScore: score });
  }

  verified.sort((a, b) => b.relevanceScore - a.relevanceScore);
  return {
    sources: verified.slice(0, 6).map((s, idx) => ({ ...s, index: idx + 1 })),
    rejectedCount,
    fetchedAt: Date.now(),
  };
}

/** Generate a clear, practical-ready concept breakdown grounded in verified sources. */
export async function generateTopicLesson({
  syllabus,
  topic,
  verifiedSources = [],
  signal = null,
} = {}) {
  const sourcesBlock =
    verifiedSources.length > 0
      ? verifiedSources
          .map(s => `[${s.index}] (${s.kind.toUpperCase()}) ${s.title}\n${s.content}`)
          .join('\n\n')
      : '(No external readings available — ground in standard university curriculum principles.)';

  const sys = `You are DeepTutor teaching "${topic.title}" in ${syllabus.code || ''} ${syllabus.name || ''}.
Create a clear, engaging study guide using ONLY clean Markdown:
- **Core Intuition**: Why this exists & plain-English mental model
- **Real-World Analogy**: 1 memorable concrete analogy
- **Key Mechanics / Formulas / Syntax**: Clear breakdown (use $...$ for math or \`\`\` code blocks)
- **Worked Walkthrough**: 1 concrete step-by-step example
- **Common Exam & Practical Traps**: 2-3 pitfalls to watch out for
Cite verified sources inline as [1], [2] when used.`;

  const user = [
    `Topic: ${topic.title}`,
    topic.subtopics?.length ? `Subtopics Covered:\n- ${topic.subtopics.join('\n- ')}` : '',
    topic.keyTerms?.length ? `Key Terms / Formulas: ${topic.keyTerms.join(', ')}` : '',
    topic.learningObjectives?.length
      ? `Learning Objectives:\n- ${topic.learningObjectives.join('\n- ')}`
      : '',
    `Practical Goal: ${topic.practicalGoal || ''}`,
    `VERIFIED SOURCES:\n${sourcesBlock}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const raw = await aiText({
    system: sys,
    user,
    maxTokens: 2000,
    timeoutMs: 180000,
    task: 'balanced',
    signal,
  });
  return stripThinking(raw);
}

/** Generate a validated Practical Lab spec (Tier 1 native prefill OR Tier 2 JSON calculator/case simulator). */
export async function generatePracticalLabSpec({
  syllabus,
  topic,
  verifiedSources = [],
  signal = null,
} = {}) {
  const labType = topic.labType || 'formula-calc';
  const isCode = labType === 'native-code';
  const isNative = labType.startsWith('native-');

  const sys = isNative
    ? `You design hands-on interactive lab exercises for "${topic.title}" (${syllabus.name}).
Lab mode: ${labType} (language: ${topic.labLanguage || 'javascript'}).
Return STRICT JSON ONLY:
{
  "mode": "${labType}",
  "title": "Short practical exercise title",
  "instructions": "2-3 sentence step-by-step hands-on challenge",
  "starterCode": "Working starter code/expression/dataset the student modifies and runs",
  "tasks": ["Task 1 to implement/observe", "Task 2 to verify"],
  "expectedOutcome": "What correct execution/output looks like",
  "hint": "1 helpful hint"
}`
    : labType === 'formula-calc'
      ? `You build interactive Formula & Model Calculators for "${topic.title}" (${syllabus.name}).
Return STRICT JSON ONLY:
{
  "mode": "formula-calc",
  "title": "Interactive Calculator Title",
  "description": "What this model computes and when to use it",
  "inputs": [
    {"id": "x", "label": "Input Name", "unit": "units", "defaultValue": 10, "min": 0, "max": 1000, "step": 1}
  ],
  "outputs": [
    {"label": "Result Name", "unit": "units", "formulaExpr": "x * 2", "explanation": "What this output means"}
  ],
  "challenge": {
    "prompt": "Hands-on scenario task asking the student to configure inputs or compute & explain the result",
    "hint": "1 helpful clue"
  }
}
CRITICAL: "formulaExpr" MUST ONLY use input ids, numbers, +, -, *, /, ^, (), and sqrt/abs/ln/log/min/max/pow.`
      : `You design hands-on real-world Case Simulators & Applied Exercises for "${topic.title}" (${syllabus.name}).
Return STRICT JSON ONLY:
{
  "mode": "case-simulator",
  "title": "Applied Case Lab Title",
  "scenario": "Realistic scenario with concrete numbers/constraints/facts",
  "artifact": "Given excerpt, data table, policy, or draft to analyze/apply",
  "tasks": ["Step 1", "Step 2", "Step 3"],
  "rubric": ["Criterion 1", "Criterion 2"],
  "hint": "1 helpful guiding clue"
}`;

  const srcHint = verifiedSources.slice(0, 2).map(s => `${s.title}: ${s.content}`).join('\n');
  const raw = await aiText({
    system: sys,
    user: [
      `Topic: ${topic.title}`,
      topic.subtopics?.length ? `Subtopics: ${topic.subtopics.join('; ')}` : '',
      topic.keyTerms?.length ? `Key Terms: ${topic.keyTerms.join(', ')}` : '',
      `Practical Goal: ${topic.practicalGoal || ''}`,
      topic.starterTask ? `Starter Hint: ${topic.starterTask}` : '',
      srcHint ? `Reference:\n${srcHint.slice(0, 1200)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    maxTokens: 1800,
    timeoutMs: 180000,
    task: isCode ? 'code' : 'syllabus',
    signal,
  });

  const parsed = parseJsonObject(raw) || {};
  return {
    ...parsed,
    mode: parsed?.mode || labType,
    title: String(parsed?.title || `${topic.title} — Practical Lab`).trim(),
    instructions: String(
      parsed?.instructions || parsed?.description || parsed?.scenario || topic.practicalGoal || ''
    ).trim(),
    tasks: Array.isArray(parsed?.tasks) ? parsed.tasks : [],
  };
}

/** Grade a student's hands-on practical submission (Tier 1 or Tier 2). */
export async function evaluatePracticalAttempt({
  syllabus,
  topic,
  labSpec,
  userWork,
  signal = null,
} = {}) {
  const sys = `You are a practical lab mentor grading hands-on student work for "${topic.title}" (${syllabus.name}).
Be encouraging, accurate, and concrete.
OUTPUT ONLY valid JSON:
{
  "passed": true,
  "score": 85,
  "strengths": "1 sentence on what worked well",
  "fixes": ["specific adjustment if needed"],
  "practicalSummary": "1 concise sentence summarizing what the student applied/built (used in Mastery Gate)"
}`;

  const raw = await aiText({
    system: sys,
    user: `Lab: ${labSpec?.title || topic.title}\nGoal: ${topic.practicalGoal || labSpec?.instructions || labSpec?.scenario || ''}\nStudent's Practical Work:\n---\n${String(userWork || '').slice(0, 4000)}\n---`,
    maxTokens: 1200,
    timeoutMs: 180000,
    task: 'reasoning',
    signal,
  });

  const d = parseJsonObject(raw);
  const score = Number.isFinite(Number(d.score)) ? Math.max(0, Math.min(100, Math.round(Number(d.score)))) : 75;
  const passed = typeof d.passed === 'boolean' ? d.passed : score >= 70;
  return {
    passed,
    score,
    strengths: String(d.strengths || 'Good hands-on attempt.').trim(),
    fixes: Array.isArray(d.fixes) ? d.fixes.map(String).filter(Boolean) : [],
    practicalSummary: String(d.practicalSummary || `Practiced ${topic.title}`).trim(),
  };
}

/** Pick the best Tier 3 interactive simulator archetype for a topic & course domain. */
export function selectSimulatorArchetype(syllabus = {}, topic = {}) {
  const labType = String(topic?.labType || '').toLowerCase();
  const hay = `${syllabus?.domain || ''} ${syllabus?.name || ''} ${topic?.title || ''} ${(topic?.subtopics || []).join(' ')}`;

  if (
    labType === 'native-net' ||
    /\b(?:subnet|cidr|ipv4|ipv6|network|tcp|udp|ip|osi|vlan|routing|router|switch|firewall|dns|dhcp|http|packet|ethernet|nat|arp)\b/i.test(
      hay
    )
  ) {
    return {
      id: 'network-lab',
      label: 'Interactive Packet & Network Lab',
      visualSpec:
        'Draw an interactive inline <svg> topology, OSI/TCP-IP stack, or live binary/CIDR bitfield diagram where clicking nodes/layers/bits inspects headers and animates packet traversal.',
      interactionsSpec:
        'Provide 3 realistic network presets, clickable topology nodes or prefix/mask sliders, live subnet/header/hop breakdown readout, and packet step animation.',
      challengeSpec:
        'Include an interactive Challenge mode (e.g., match a target host count/CIDR mask, spot the blocked rule, or trace the next hop) with instant verification & score pill.',
    };
  }

  if (
    labType === 'native-logic' ||
    /\b(?:boolean|truth\s+table|logic\s+gate|karnaugh|k-map|venn|set\s+theory|propositional|predicate|digital\s+logic|flip-flop)\b/i.test(
      hay
    )
  ) {
    return {
      id: 'logic-circuit-lab',
      label: 'Interactive Logic & Signal Workbench',
      visualSpec:
        'Draw an interactive inline <svg> circuit gate/Venn/truth-table diagram with live high/low signal path coloring as inputs toggle.',
      interactionsSpec:
        'Provide clickable input switches, gate/expression selector presets, live evaluated truth-table row highlighting, and step-by-step boolean simplification readout.',
      challengeSpec:
        'Include an interactive Challenge mode asking the learner to toggle switches to satisfy a target output expression with instant verification & streak tracking.',
    };
  }

  if (
    labType === 'native-code' ||
    labType === 'native-algo' ||
    /\b(?:algorithm|data\s+structure|sort|search|tree|bst|avl|graph|bfs|dfs|dijkstra|stack|queue|linked\s+list|hash|recursion|pointer|sql|query|automata|regex|compiler|state\s+machine)\b/i.test(
      hay
    )
  ) {
    return {
      id: 'algo-code-lab',
      label: 'Interactive Algorithm & State Stepper',
      visualSpec:
        'Render a live inline <svg> or <canvas> data-structure / state-machine / execution diagram that updates visually on every step with highlighted active pointers/nodes.',
      interactionsSpec:
        'Include 3 preset inputs/datasets, custom value add/input controls, Step Back / Step Forward / Play-Pause / Reset buttons, speed toggle, and live pseudocode line highlighting + state table.',
      challengeSpec:
        'Include an interactive Challenge mode ("Predict Next State / Output at Step N") with multiple-choice or value verification and explanation.',
    };
  }

  if (
    labType === 'native-math' ||
    labType === 'native-quant' ||
    labType === 'formula-calc' ||
    /\b(?:calc|calculus|algebra|matrix|matrices|vector|math|physics|kinematics|force|wave|optics|circuit|ohm|thermo|chem|stoich|finance|econ|supply|demand|stat|probability|regression|linear\s+programming|queueing|eoq)\b/i.test(
      hay
    )
  ) {
    return {
      id: 'math-physics-lab',
      label: 'Interactive Visual Model & Plotter',
      visualSpec:
        'Render a live scaled <canvas> or <svg> graph/vector/diagram with labeled axes, gridlines, and dynamic curve/force/distribution updates on every slider drag.',
      interactionsSpec:
        'Include 3 real-world scenario presets, smooth tactile sliders with numeric badges, a live Formula Substitution box showing plugged-in values, and multi-metric readout.',
      challengeSpec:
        'Include an interactive Target Challenge ("Tune parameters so output reaches X") with live tolerance check and celebratory inline feedback.',
    };
  }

  return {
    id: 'concept-workbench',
    label: 'Interactive Concept & System Explorer',
    visualSpec:
      'Draw a rich interactive inline <svg> system/process/timeline/architecture map with distinct clickable components, active state highlights, and animated flow/connections.',
    interactionsSpec:
      'Provide 3 scenario presets, clickable visual regions/stages, a Compare / Cause-and-Effect toggle, and a live inspector card explaining the selected component & tradeoff.',
    challengeSpec:
      'Include a 3-scenario interactive Challenge ("Diagnose / Match the right component or outcome") with immediate feedback, hint toggle, and score counter.',
  };
}

/** Validate Tier 3 HTML output to reject thin slop, broken syntax, alert(), or external dependencies. */
export function validateInteractiveWidgetHtml(html = '') {
  const src = String(html || '').trim();
  const issues = [];

  if (src.length < 950) {
    issues.push('Generated output is too short/trivial to be a complete interactive tool.');
  }
  if (!/<style[\s>]/i.test(src) || !/<\/style>/i.test(src)) {
    issues.push('Missing self-contained <style> block.');
  }
  if (!/<script[\s>]/i.test(src) || !/<\/script>/i.test(src)) {
    issues.push('Missing interactive <script> logic.');
  }
  if (
    /<(?:script|link|img)[^>]*(?:src|href)\s*=\s*['"]https?:\/\//i.test(src) ||
    /\b(?:cdn\.jsdelivr|unpkg\.com|cdnjs\.cloudflare|fonts\.googleapis|esm\.sh)\b/i.test(src) ||
    /\bfetch\s*\(/i.test(src)
  ) {
    issues.push('External CDN/network requests detected — tool must be 100% offline/self-contained.');
  }
  if (/\b(?:lorem ipsum|coming soon|todo:|placeholder text)\b/i.test(src)) {
    issues.push('Placeholder/stub text detected.');
  }
  if (/\b(?:window\.)?alert\s*\(/i.test(src)) {
    issues.push('Uses blocking alert() instead of clean inline UI feedback.');
  }
  if (!/<(?:svg|canvas)\b/i.test(src)) {
    issues.push('Missing dynamic <svg> or <canvas> visual stage.');
  }
  if (!/<(?:input|button|select|textarea)\b/i.test(src)) {
    issues.push('Missing interactive UI controls.');
  }
  if (!/(?:addEventListener|onclick|oninput|onchange)\b/i.test(src)) {
    issues.push('Controls are not wired with JavaScript event handlers.');
  }

  return { ok: issues.length === 0, issues };
}

/** Inject safe mobile baseline CSS, theme dataset, height-reporting ResizeObserver, and error boundary. */
export function injectWidgetBridge(html = '', theme = 'dark') {
  let out = String(html || '').trim();
  if (!out) return out;
  const safeTheme = theme === 'light' ? 'light' : 'dark';

  const baseCss = `<style id="bai-widget-base">*,*::before,*::after{box-sizing:border-box}html,body{margin:0;padding:0;max-width:100%;overflow-x:hidden;-webkit-text-size-adjust:100%}</style>`;
  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head([^>]*)>/i, `<head$1>${baseCss}`);
  } else {
    out = `${baseCss}${out}`;
  }

  const bridgeScript = `<script id="bai-widget-bridge">(function(){try{document.documentElement.dataset.theme='${safeTheme}';var post=function(){try{var h=Math.max(document.body?document.body.scrollHeight:0,document.documentElement?document.documentElement.scrollHeight:0);if(h>0&&window.parent)window.parent.postMessage({type:'bai-widget-height',height:Math.ceil(h)},'*');}catch(_){}};if(typeof ResizeObserver==='function'&&document.body){new ResizeObserver(post).observe(document.body);}window.addEventListener('load',function(){post();setTimeout(post,120);setTimeout(post,450);});setTimeout(post,60);window.addEventListener('error',function(ev){try{var b=document.getElementById('bai-err-banner');if(!b){b=document.createElement('div');b.id='bai-err-banner';b.style.cssText='margin:8px;padding:8px 10px;border-radius:10px;background:#7f1d1d;color:#fecaca;font:600 12px/1.4 system-ui,sans-serif;';document.body&&document.body.prepend(b);}b.textContent='Widget script notice: '+(ev&&ev.message||'Unexpected error');}catch(_){}});}catch(_){}})();</script>`;

  if (/<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, `${bridgeScript}</body>`);
  } else {
    out = `${out}${bridgeScript}`;
  }
  return out;
}

function cleanHtmlResponse(raw) {
  let html = stripThinking(raw || '').trim();
  html = html.replace(/^```(?:html)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
  const docIdx = html.search(/<!doctype\s+html|<html[\s>]/i);
  if (docIdx > 0) html = html.slice(docIdx);
  const endIdx = html.search(/<\/html>/i);
  if (endIdx !== -1) html = html.slice(0, endIdx + 7);
  return html.trim();
}

/** Tier 3 On-Demand Builder: polished, archetype-driven sandboxed interactive simulator with quality verification. */
export async function buildCustomInteractiveToolHtml({
  syllabus = {},
  topic = {},
  verifiedSources = [],
  theme = 'dark',
  userPrompt = '',
  signal = null,
} = {}) {
  const archetype = selectSimulatorArchetype(syllabus, topic);
  const isDark = theme !== 'light';
  const paletteSpec = isDark
    ? 'Dark Studio Theme (default): page bg #0b1120, card bg #131c31, border rgba(148,163,184,0.2), text #e2e8f0, muted #94a3b8, primary accent #34d399 (emerald), secondary accent #60a5fa (sky).'
    : 'Clean Light Studio Theme: page bg #f8fafc, card bg #ffffff, border #e2e8f0, text #0f172a, muted #475569, primary accent #059669, secondary accent #2563eb.';

  const sys = `You are a Principal Educational Product Engineer building a genuinely useful, visually engaging interactive simulator in ONE self-contained HTML5 document for "${topic.title}" (${syllabus.name || 'Course'}).

BLUEPRINT ARCHETYPE: ${archetype.label} (${archetype.id})
- Visual Stage Requirement: ${archetype.visualSpec}
- Interactive Controls Requirement: ${archetype.interactionsSpec}
- Challenge Requirement: ${archetype.challengeSpec}

STRICT PRODUCT QUALITY & ARCHITECTURE RULES:
1. Build a REAL 4-zone interactive lab (NOT a plain text card or static form):
   - Zone A (Header + Presets): Concise title bar + 2 to 3 one-tap realistic scenario preset pills. Preset #1 MUST render a live visualization immediately on load!
   - Zone B (Live Visual Stage): A crisp, responsive inline <svg viewBox="..."> or HiDPI <canvas> inside a bordered card that updates dynamically on every slider/click/step. Never use external image URLs.
   - Zone C (Tactile Controls + Live Mechanism Readout): Clean controls (sliders with live value labels, segmented buttons, switches, or steppers) PLUS a live Formula/Mechanism breakdown explaining WHY each change affects the output.
   - Zone D (Challenge Panel): Programmatically checked Challenge mode with "Check Answer", "Hint", and "New Challenge" buttons + inline status/streak feedback (NEVER use alert(), confirm(), or prompt()).
2. Theme & Responsive Polish:
   - ${paletteSpec}
   - Mobile-first vertical stack designed for 340px-420px phone width with ZERO horizontal overflow, >=13px readable typography, generous 12px padding, 12px+ border radii, and clear tabular-nums for live values.
3. Self-Contained Security Rules:
   - ZERO external <script>, <link>, fonts, CDNs, or fetch() calls. Inline <style> and <script> only.
   - Guard all DOM/canvas accesses cleanly inside an IIFE after DOM parsing so there are zero runtime errors.
4. Output ONLY raw HTML starting with <!DOCTYPE html> and ending with </html>. No markdown fences or extra prose.`;

  const srcSnippet = verifiedSources
    .slice(0, 2)
    .map(s => `${s.title}: ${String(s.content || '').slice(0, 320)}`)
    .join('\n');

  const userMsg = [
    `Course: ${syllabus.code ? `${syllabus.code} — ` : ''}${syllabus.name || ''}`,
    `Topic: ${topic.title}`,
    topic.subtopics?.length ? `Written Subtopics to Cover:\n- ${topic.subtopics.join('\n- ')}` : '',
    topic.keyTerms?.length ? `Key Terms / Formulas: ${topic.keyTerms.join(', ')}` : '',
    topic.learningObjectives?.length
      ? `Learning Objectives:\n- ${topic.learningObjectives.join('\n- ')}`
      : '',
    `Hands-On Practical Goal: ${topic.practicalGoal || ''}`,
    srcSnippet ? `Verified Reference Context:\n${srcSnippet}` : '',
    userPrompt ? `Student's Custom Request / Focus:\n${userPrompt}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const raw = await aiText({
    system: sys,
    user: userMsg,
    maxTokens: 4096,
    timeoutMs: 240000,
    task: 'code',
    signal,
  });

  let html = cleanHtmlResponse(raw);
  let audit = validateInteractiveWidgetHtml(html);

  // Automatic 1-pass quality repair if the first generation missed visual stage, wiring, or had slop/external deps
  if (!audit.ok) {
    try {
      const repairRaw = await aiText({
        system: `Repair and upgrade this interactive educational HTML5 simulator so it passes EVERY rule and feels like a polished, high-craft visual lab for "${topic.title}".
Fix these specific issues:
- ${audit.issues.join('\n- ')}
Rules: Keep it 100% self-contained inline <style>+<script>, include a real live-updating <svg> or <canvas> visual stage, working presets, interactive controls wired with addEventListener, and an inline Challenge checker (zero alert()). Output ONLY raw <!DOCTYPE html>...</html>.`,
        user: `Original Goal: ${topic.practicalGoal || topic.title}\nPalette: ${paletteSpec}\n\nBroken/Incomplete Draft:\n${html.slice(0, 9000)}`,
        maxTokens: 4096,
        timeoutMs: 240000,
        task: 'code',
        signal,
      });
      const repaired = cleanHtmlResponse(repairRaw);
      const repairedAudit = validateInteractiveWidgetHtml(repaired);
      if (repairedAudit.ok || repairedAudit.issues.length < audit.issues.length) {
        html = repaired;
        audit = repairedAudit;
      }
    } catch (err) {
      if (err?.isCancelled) throw err;
    }
  }

  if (!/<html|<body|<div|<script/i.test(html) || !/<script/i.test(html)) {
    throw new Error('Could not generate a valid interactive simulator. Tap Rebuild to retry.');
  }

  return injectWidgetBridge(html, isDark ? 'dark' : 'light');
}

/** Normalize structured Tier 3 Interactive Topic Studio JSON so trace/match/debug never crash. */
export function normalizeInteractiveStudioSpec(raw, topic = {}) {
  const d = raw && typeof raw === 'object' ? raw : {};
  const flowSteps = Array.isArray(d.flowSteps)
    ? d.flowSteps
        .filter(s => s && (s.label || s.title))
        .slice(0, 7)
        .map((s, idx) => ({
          id: String(s.id || `s${idx + 1}`),
          label: String(s.label || s.title).trim(),
          badge: String(s.badge || `Step ${idx + 1}`).trim(),
          role: String(s.role || s.description || '').trim(),
          example: String(s.example || '').trim(),
          failureEffect: String(s.failureEffect || '').trim(),
        }))
    : [];

  const rawPairs = Array.isArray(d.matchActivity?.pairs) ? d.matchActivity.pairs : [];
  const pairs = rawPairs
    .filter(p => p && p.left && p.right)
    .slice(0, 6)
    .map(p => ({
      left: String(p.left).trim(),
      right: String(p.right).trim(),
    }));

  const scenarios = Array.isArray(d.scenarios)
    ? d.scenarios
        .filter(sc => sc && sc.situation && Array.isArray(sc.options) && sc.options.length >= 2)
        .slice(0, 3)
        .map(sc => ({
          situation: String(sc.situation).trim(),
          symptomBadge: String(sc.symptomBadge || 'Diagnose').trim(),
          hint: String(sc.hint || '').trim(),
          options: sc.options
            .filter(o => o && o.label)
            .slice(0, 4)
            .map(o => ({
              label: String(o.label).trim(),
              correct: Boolean(o.correct),
              feedback: String(o.feedback || '').trim(),
            })),
        }))
    : [];

  return {
    title: String(d.title || `${topic.title || 'Topic'} Interactive Studio`).trim(),
    summary: String(d.summary || topic.practicalGoal || '').trim(),
    flowTitle: String(d.flowTitle || `${topic.title || 'Concept'} Interactive Flow`).trim(),
    flowSteps,
    matchActivity: {
      prompt: String(
        d.matchActivity?.prompt || `Pair each key part of ${topic.title || 'this topic'} accurately.`
      ).trim(),
      pairs,
    },
    scenarios,
  };
}

/** Generate a structured Native Interactive Topic Studio (Trace Flow + Match Lab + Troubleshoot). */
export async function generateInteractiveTopicStudio({
  syllabus = {},
  topic = {},
  verifiedSources = [],
  userPrompt = '',
  signal = null,
} = {}) {
  const sys = `You design a high-utility Interactive Topic Lab for "${topic.title}" (${syllabus.name || 'Course'}).
Instead of raw HTML, output STRICT JSON defining 3 genuinely useful interactive learning activities directly tied to the topic's written subtopics and practical goal:
1. "flowSteps" (4-6 sequential stages/components students tap to inspect + simulate failure)
2. "matchActivity" (4-5 hands-on pairing items directly testing practical skills, e.g., wire pinouts, protocols/ports, formulas/uses, concepts/mechanisms)
3. "scenarios" (2 realistic troubleshooting/applied cases with 3 choices each, exact 1 "correct": true, concise diagnostic feedback & hint)

OUTPUT ONLY VALID JSON:
{
  "title": "Short Interactive Lab Title",
  "summary": "1-sentence goal for the student",
  "flowTitle": "e.g., Packet Encapsulation / Process Stages",
  "flowSteps": [
    {
      "id": "s1",
      "label": "Stage Name",
      "badge": "Layer / Step 1",
      "role": "Clear 1-2 sentence explanation of what happens here",
      "example": "Concrete real-world example for this topic",
      "failureEffect": "What concretely breaks if this stage fails or is misconfigured"
    }
  ],
  "matchActivity": {
    "prompt": "Hands-on pairing task tied to Practical Goal",
    "pairs": [
      { "left": "Left item", "right": "Exact matching counterpart" }
    ]
  },
  "scenarios": [
    {
      "situation": "Realistic scenario with concrete symptoms",
      "symptomBadge": "e.g., Link LED Off",
      "hint": "Helpful diagnostic clue",
      "options": [
        { "label": "Wrong action/diagnosis", "correct": false, "feedback": "Why this doesn't solve it" },
        { "label": "Correct fix/diagnosis", "correct": true, "feedback": "Why this works accurately" }
      ]
    }
  ]
}`;

  const srcSnippet = verifiedSources
    .slice(0, 2)
    .map(s => `${s.title}: ${String(s.content || '').slice(0, 280)}`)
    .join('\n');

  const raw = await aiText({
    system: sys,
    user: [
      `Course: ${syllabus.code ? `${syllabus.code} — ` : ''}${syllabus.name || ''}`,
      `Topic: ${topic.title}`,
      topic.subtopics?.length ? `Written Subtopics:\n- ${topic.subtopics.join('\n- ')}` : '',
      topic.keyTerms?.length ? `Key Terms: ${topic.keyTerms.join(', ')}` : '',
      `Practical Goal: ${topic.practicalGoal || ''}`,
      srcSnippet ? `Reference:\n${srcSnippet}` : '',
      userPrompt ? `Student Custom Focus: ${userPrompt}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
    maxTokens: 2800,
    timeoutMs: 180000,
    task: 'syllabus',
    signal,
  });

  const parsed = parseJsonObject(raw);
  const spec = normalizeInteractiveStudioSpec(parsed, topic);
  if (
    spec.flowSteps.length === 0 &&
    spec.matchActivity.pairs.length === 0 &&
    spec.scenarios.length === 0
  ) {
    throw new Error('Could not build interactive topic studio. Tap Rebuild to retry.');
  }
  return spec;
}

/** Generate Mastery Gate (3 applied scenario questions tied to practical work + 1 Feynman prompt). */
export async function generateMasteryGate({
  syllabus,
  topic,
  practicalSummary = '',
  verifiedSources = [],
  signal = null,
} = {}) {
  const sys = `You create a Mastery Gate checking deep understanding AND practical application of "${topic.title}" (${syllabus.name}).
Connect the questions directly to real scenarios and what the student practiced.
OUTPUT ONLY valid JSON:
{
  "questions": [
    {
      "question": "Applied scenario question...",
      "choices": ["A", "B", "C", "D"],
      "answer": 0,
      "explanation": "Why this is correct and why traps fail"
    }
  ],
  "feynmanPrompt": "Explain in your own words how ${topic.title} works, why it matters, and give one concrete practical example."
}
Include exactly 3 high-signal applied MCQs.`;

  const srcText = verifiedSources.slice(0, 2).map(s => s.content).join('\n');
  const raw = await aiText({
    system: sys,
    user: [
      `Topic: ${topic.title}`,
      topic.subtopics?.length ? `Subtopics: ${topic.subtopics.join('; ')}` : '',
      topic.keyTerms?.length ? `Key Terms: ${topic.keyTerms.join(', ')}` : '',
      `Practical Goal: ${topic.practicalGoal || ''}`,
      practicalSummary ? `Student's Practical Work: ${practicalSummary}` : '',
      srcText ? `Reference:\n${srcText.slice(0, 1200)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    maxTokens: 1800,
    timeoutMs: 180000,
    task: 'reasoning',
    signal,
  });

  const d = parseJsonObject(raw);
  const questions = Array.isArray(d.questions)
    ? d.questions
        .filter(q => q && q.question && Array.isArray(q.choices) && q.choices.length >= 2)
        .slice(0, 4)
        .map(q => {
          const choices = q.choices.map(String);
          const ans = Number(q.answer);
          return {
            question: String(q.question).trim(),
            choices,
            answer: Number.isInteger(ans) && ans >= 0 && ans < choices.length ? ans : 0,
            explanation: String(q.explanation || '').trim(),
          };
        })
    : [];

  return {
    questions,
    feynmanPrompt: String(
      d.feynmanPrompt ||
        `Explain ${topic.title} in plain language and describe how you applied it in practice.`
    ).trim(),
  };
}

/** Evaluate Mastery Gate, update topic mastery, push weak flashcards to Daily Review & Learner Memory. */
export async function evaluateMasteryGate({
  syllabus,
  topic,
  questions = [],
  answers = {},
  feynmanText = '',
  practicalSummary = '',
  signal = null,
} = {}) {
  let correctCount = 0;
  const missed = [];
  questions.forEach((q, idx) => {
    if (answers[idx] === q.answer) correctCount += 1;
    else missed.push({ q: q.question, a: q.choices[q.answer], why: q.explanation });
  });
  const mcqScore = questions.length > 0 ? Math.round((correctCount / questions.length) * 100) : 100;

  let feynmanScore = 80;
  let feynmanFeedback = 'Clear explanation.';
  let weakConcepts = [];
  let flashcardsToAdd = missed.map(m => ({ q: m.q, a: `${m.a}${m.why ? ` — ${m.why}` : ''}` }));

  if (String(feynmanText || '').trim().length >= 12) {
    const sys = `Grade the student's plain-language Feynman explanation of "${topic.title}" (${syllabus.name}).
Check if they explain the mechanism clearly and connect it to practical application (not vague buzzwords).
OUTPUT ONLY valid JSON:
{
  "score": 82,
  "feedback": "2-sentence constructive critique",
  "weakConcepts": ["missed concept if any"],
  "flashcard": {"q": "Targeted recall question for any weak spot", "a": "Crisp accurate answer"}
}`;
    const raw = await aiText({
      system: sys,
      user: `Topic: ${topic.title}\nPractical Context: ${practicalSummary || topic.practicalGoal || ''}\nStudent Explanation:\n${feynmanText}`,
      maxTokens: 1000,
      timeoutMs: 180000,
      task: 'reasoning',
      signal,
    });
    const d = parseJsonObject(raw);
    if (Number.isFinite(Number(d.score))) {
      feynmanScore = Math.max(0, Math.min(100, Math.round(Number(d.score))));
    }
    if (typeof d.feedback === 'string' && d.feedback.trim()) {
      feynmanFeedback = d.feedback.trim();
    }
    if (Array.isArray(d.weakConcepts)) {
      weakConcepts = d.weakConcepts.map(String).filter(Boolean);
    }
    if (d.flashcard?.q && d.flashcard?.a && feynmanScore < 85) {
      flashcardsToAdd.push({ q: String(d.flashcard.q).trim(), a: String(d.flashcard.a).trim() });
    }
  } else {
    feynmanScore = 0;
    feynmanFeedback = 'Write a short explanation in your own words to complete the Feynman check.';
  }

  const totalScore = Math.round(mcqScore * 0.55 + feynmanScore * 0.45);
  const passed = totalScore >= 75 && feynmanScore >= 55;

  // Record into DeepTutor Learner Memory
  await recordLearningSignal({
    subject: syllabus.code || syllabus.name || 'General',
    topic: topic.title,
    correct: passed,
    mistakeSummary: weakConcepts[0] || missed[0]?.q || '',
    source: 'syllabus-mastery',
  }).catch(() => {});

  // Persist flashcards into the linked folder for Daily Review if any weak spots surfaced
  if (flashcardsToAdd.length > 0 && syllabus?.folderId) {
    try {
      const folderNotes = await db.notes.where('folderId').equals(syllabus.folderId).toArray();
      const targetNote = folderNotes.find(
        n => !n.trashed && n.mode !== 'vault' && String(n.title || '').includes(topic.title)
      );
      if (targetNote) {
        const merged = [...(targetNote.flashcards || []), ...flashcardsToAdd].slice(0, 40);
        await db.notes.update(targetNote.id, { flashcards: merged });
      } else {
        const created = await createNote(
          syllabus.folderId,
          `${syllabus.code || syllabus.name}: ${topic.title} (Review Cards)`,
          `## ${topic.title}\nPractical Goal: ${topic.practicalGoal || ''}\n\nAuto-saved weak-spot review cards from Mastery Gate.`,
          syllabus.name
        );
        await db.notes.update(created.id, { flashcards: flashcardsToAdd });
      }
    } catch {
      // non-fatal
    }
  }

  await logStudyActivity('reviews', 1).catch(() => {});

  return {
    passed,
    totalScore,
    mcqScore,
    feynmanScore,
    feedback: feynmanFeedback,
    weakConcepts,
    flashcardsAdded: flashcardsToAdd.length,
  };
}

/** 1-Tap Auto-Setup: link/create Course + Folder, import grading weights, and sync exam/milestone items to Calendar. */
export async function applySyllabusToWorkspace({
  syllabus,
  syncCalendar = true,
  syncGrades = true,
} = {}) {
  if (!syllabus) throw new Error('No syllabus to sync.');

  const allFolders = await db.folders.toArray();
  let folder = allFolders.find(
    f =>
      !f.locked &&
      !f.isSystemVault &&
      (f.id === syllabus.folderId ||
        f.name.toLowerCase() === String(syllabus.code || '').toLowerCase() ||
        f.name.toLowerCase() === String(syllabus.name || '').toLowerCase())
  );
  if (!folder) {
    const fid = await createFolder(syllabus.code || syllabus.name, { mode: 'study', locked: false });
    folder = await db.folders.get(fid);
  }

  const allCourses = await db.courses.toArray();
  let course = allCourses.find(
    c =>
      c.id === syllabus.courseId ||
      (syllabus.code && String(c.code || '').toLowerCase() === syllabus.code.toLowerCase()) ||
      String(c.name || '').toLowerCase() === String(syllabus.name || '').toLowerCase()
  );

  const coursePatch = {
    code: syllabus.code || 'COURSE',
    name: syllabus.name || 'Course',
    units: syllabus.units || 3,
    folderId: folder?.id ?? null,
  };
  if (syncGrades && Array.isArray(syllabus.gradingWeights) && syllabus.gradingWeights.length > 0) {
    coursePatch.weights = syllabus.gradingWeights;
  }

  if (course) {
    await db.courses.update(course.id, coursePatch);
    course = await db.courses.get(course.id);
  } else {
    const cid = await db.courses.add({
      ...coursePatch,
      nickname: syllabus.code || '',
      instructor: '',
      color: COURSE_PALETTE[allCourses.length % COURSE_PALETTE.length],
      archived: false,
      createdAt: Date.now(),
    });
    course = await db.courses.get(cid);
  }

  let eventsAdded = 0;
  if (syncCalendar && Array.isArray(syllabus.assessments) && syllabus.assessments.length > 0) {
    const existing = await db.plannerItems.toArray();
    const existingKeys = new Set(existing.map(it => `${it.course}::${it.title}`.toLowerCase()));
    const now = Date.now();
    for (const a of syllabus.assessments) {
      const k = `${syllabus.code || syllabus.name}::${a.title}`.toLowerCase();
      if (existingKeys.has(k)) continue;
      let dateKey = /^\d{4}-\d{2}-\d{2}$/.test(a.dateHint || '') ? a.dateHint : '';
      if (!dateKey && a.week) {
        const d = new Date(now + (a.week - 1) * 7 * 86400000);
        dateKey = d.toISOString().slice(0, 10);
      }
      if (!dateKey) {
        dateKey = new Date(now + 14 * 86400000).toISOString().slice(0, 10);
      }
      await db.plannerItems.add({
        title: a.title,
        course: syllabus.code || syllabus.name,
        type: a.type || 'exam',
        source: 'syllabus',
        dateKey,
        timeLabel: a.week ? `Week ${a.week}` : 'Syllabus',
        dueAt: new Date(`${dateKey}T23:59:00`).getTime(),
        description: `Extracted from ${syllabus.name} syllabus`,
        done: false,
        priority: 'high',
        createdAt: now,
        updatedAt: now,
      });
      eventsAdded += 1;
    }
  }

  const updated = await saveSyllabus({
    ...syllabus,
    courseId: course?.id || null,
    folderId: folder?.id || null,
  });

  return { syllabus: updated, course, folder, eventsAdded };
}

const SYLLABUS_DETECT_RE =
  /\b(syllabus|course\s+outline|course\s+guide|grading\s+system|course\s+calendar|schedule\s+of\s+topics|learning\s+plan|obe\s+syllabus|course\s+description|class\s+policies)\b/i;

/** Return true if a course material or note looks like a course syllabus / outline. */
export function detectSyllabusMaterial(item) {
  if (!item) return false;
  const hay = `${item.title || ''} ${item.fileName || ''} ${String(
    item.extractedText || item.text || item.rawMarkdown || item.body || ''
  ).slice(0, 700)}`;
  return SYLLABUS_DETECT_RE.test(hay);
}

/**
 * Scan the user's already-imported courses, courseMaterials (+ materialChunks), and non-vault notes in Notes by Bai
 * so AI Syllabus Studio can generate a semester roadmap directly without re-fetching Canvas.
 */
export function scanLocalCoursesForSyllabus({
  courses = [],
  materials = [],
  materialChunks = [],
  notes = [],
  folders = [],
  maxChars = 22000,
} = {}) {
  const lockedFolderIds = new Set(
    (folders || [])
      .filter(f => !f || f.locked || f.isSystemVault || f.isDecoyVault || f.mode === 'vault')
      .map(f => f?.id)
      .filter(id => id != null)
  );
  const safeNotes = (notes || []).filter(
    n => n && !n.trashed && n.mode !== 'vault' && !lockedFolderIds.has(n.folderId)
  );
  const activeCourses = (courses || []).filter(c => c && !c.archived);

  // Build fallback material chunk index when extractedText isn't inline
  const chunksByMatId = new Map();
  for (const ch of materialChunks || []) {
    if (!ch || ch.materialId == null) continue;
    if (!chunksByMatId.has(ch.materialId)) chunksByMatId.set(ch.materialId, []);
    chunksByMatId.get(ch.materialId).push(String(ch.text || ''));
  }

  return activeCourses.map(course => {
    const cMats = (materials || []).filter(m => m && m.courseId === course.id);
    const codeNorm = String(course.code || '').trim().toLowerCase();
    const nameNorm = String(course.name || '').trim().toLowerCase();
    const nickNorm = String(course.nickname || '').trim().toLowerCase();

    const cNotes = safeNotes.filter(n => {
      if (course.folderId != null && n.folderId === course.folderId) return true;
      const subj = String(n.subject || '').trim().toLowerCase();
      if (!subj) return false;
      return (codeNorm && subj === codeNorm) || (nameNorm && subj === nameNorm) || (nickNorm && subj === nickNorm);
    });

    const getMatText = m => {
      const direct = String(m.extractedText || m.rawMarkdown || m.text || '').trim();
      if (direct) return direct;
      return (chunksByMatId.get(m.id) || []).join('\n\n').trim();
    };

    const syllabusMats = cMats.filter(m => detectSyllabusMaterial({ ...m, extractedText: getMatText(m) }));
    const syllabusNotes = cNotes.filter(detectSyllabusMaterial);
    const syllabusDetected = syllabusMats.length > 0 || syllabusNotes.length > 0;
    const syllabusFileTitle =
      syllabusMats[0]?.title || syllabusMats[0]?.fileName || syllabusNotes[0]?.title || '';

    const parts = [
      `Course: ${course.code ? `${course.code} — ` : ''}${course.name || course.nickname || 'Course'}`,
    ];

    // Prioritize explicitly detected syllabus documents first and condense smartly (keeps full Weekly Outline!)
    const orderedMats = [
      ...syllabusMats,
      ...cMats.filter(m => !syllabusMats.includes(m)),
    ];
    for (const m of orderedMats) {
      const mText = getMatText(m);
      const label = m.title || m.fileName || 'Material';
      const isSyl = syllabusMats.includes(m);
      const bodySlice = mText
        ? condenseSyllabusText(mText, isSyl ? 18000 : 4000)
        : label;
      parts.push(`[Course File: ${label}]\n${bodySlice}`);
    }

    const orderedNotes = [
      ...syllabusNotes,
      ...cNotes.filter(n => !syllabusNotes.includes(n)),
    ];
    for (const n of orderedNotes) {
      const nBody = String(n.body || '').trim();
      parts.push(`[Note: ${n.title || 'Untitled'}]\n${nBody.slice(0, 1400)}`);
    }

    const combinedText = parts.join('\n\n').slice(0, maxChars);

    return {
      course,
      materialsCount: cMats.length,
      notesCount: cNotes.length,
      totalSources: cMats.length + cNotes.length,
      syllabusDetected,
      syllabusFileTitle,
      combinedText,
    };
  });
}

export {
  saveSyllabus,
  updateSyllabusTopicState,
  getSyllabusTopicCache,
  putSyllabusTopicCache,
};
