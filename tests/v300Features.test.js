import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeEach } from 'vitest';

if (typeof globalThis.localStorage === 'undefined') {
  const _store = new Map();
  globalThis.localStorage = {
    getItem: k => (_store.has(k) ? _store.get(k) : null),
    setItem: (k, v) => _store.set(k, String(v)),
    removeItem: k => _store.delete(k),
    clear: () => _store.clear(),
  };
}

import {
  sanitizeCalendarLine,
  sanitizeCalendarTitle,
  sanitizeSchoolName,
  parseSchoolCalendarText,
} from '../src/lib/schoolCalendar';
import { dedupeOcrLines } from '../src/lib/imageTileOcr';
import { resolveAnnouncementCourse } from '../src/lib/announcementSchedule';
import { matchCanvasCourseToLocal, filterCanvasCoursesByTerm } from '../src/lib/canvasFiles';
import {
  startAiJob,
  cancelAiJob,
  getAiJob,
  listActiveAiJobs,
  subscribeAiJobDone,
  clearAiJob,
} from '../src/lib/aiTaskRunner';
import { classifyResearchDomain, scoreResearchResult } from '../src/lib/research';
import {
  getOrCreateInstallId,
  setReporterName,
  recordAppError,
  clearAppErrors,
  buildGitHubIssueUrl,
} from '../src/lib/bugReporter';
import {
  detectSyllabusMaterial,
  scanLocalCoursesForSyllabus,
  condenseSyllabusText,
  parseSyllabusOutlineOffline,
  normalizeSyllabusData,
  normalizeInteractiveStudioSpec,
  selectSimulatorArchetype,
  validateInteractiveWidgetHtml,
  injectWidgetBridge,
} from '../src/lib/syllabusEngine';
import {
  inferFeynmanTopicTitle,
  buildFeynmanOpeningMessage,
  buildFeynmanOpeningPrompt,
} from '../src/lib/feynmanPersonas';
import { normalizeMnemonicItems, MNEMONIC_STYLES } from '../src/lib/aiFeatures';
import {
  normalizeAzureRegion,
  buildAzureSsml,
  synthesizeAzureSpeech,
  ocrImageWithAzure,
} from '../src/lib/azureServices';
import { buildProviderChatRequest } from '../src/lib/aiCore';
import { PROVIDERS, getAiMode } from '../src/lib/aiConfig';
import { filterSafeSyncPayload } from '../src/lib/baiDrop';
import { speakSegment } from '../src/lib/audioStudy';
import {
  buildSafeCloudBackupPayload,
  publishBaiDropGist,
  fetchBaiDropGist,
} from '../src/lib/githubSync';
import {
  APP_VERSION,
  compareSemver,
  checkForAppUpdate,
  getCachedUpdateInfo,
  dismissUpdateVersion,
  isUpdateDismissed,
  UPDATE_CACHE_KEY,
} from '../src/lib/appUpdater';
import {
  CAMPUS_DEPTS,
  normalizeDepartmentCode,
  parseCampusMemoOffline,
  alertAppliesToStudent,
  evaluateCampusAdvisoryForClass,
} from '../src/lib/campusAlerts';
import { parseRssAnnouncements, isActionableAnnouncementEvent } from '../src/lib/canvasSync';
import {
  parseRssFeedItems,
  extractFeedImageUrls,
  shouldInspectPost,
  mergeWatcherAlerts,
} from '../scripts/watch-campus-rss.mjs';
import { buildClassReminderSchedules } from '../src/lib/notifications';
import { buildWidgetSnapshot } from '../src/lib/widgetBridge';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

describe('v3.0.0 — 1. Calendar AI Prose & Blockquote Bleed Sanitizer', () => {
  it('strips Markdown > quotes, intro prose, and parenthetical AI guesses cleanly', () => {
    expect(sanitizeCalendarLine('> Midterm Examination')).toBe('Midterm Examination');
    expect(sanitizeCalendarLine('The image is an academic calendar for "HOLY NAME UNIVERSITY"')).toBe('');
    expect(sanitizeCalendarTitle('> Eidul Fiter (Looks like "Eidul Fiter")')).toBe('Eidul Fiter');
    expect(sanitizeSchoolName('The image is an academic calendar for "LILY NAME UNIVERSITY" for the aca')).toBe(
      'LILY NAME UNIVERSITY'
    );
    expect(sanitizeSchoolName('The image shows a university calendar')).toBe('Academic Calendar');
  });

  it('dedupeOcrLines drops > blockquote markers and conversational AI preambles', () => {
    const merged = dedupeOcrLines([
      'The image is an academic calendar:\n> FIRST SEMESTER\n> Nov 23 Midterm Exam',
      '> Nov 23 Midterm Exam\nDec 19 Last school day',
    ]);
    expect(merged).not.toContain('>');
    expect(merged).not.toMatch(/The image is/i);
    expect(merged).toContain('Nov 23 Midterm Exam');
    expect(merged).toContain('Dec 19 Last school day');
  });

  it('parseSchoolCalendarText ignores AI prose preamble and extracts quoted university name cleanly', () => {
    const raw = `
The image is an academic calendar for "HOLY NAME UNIVERSITY" for the aca
> FIRST SEMESTER
> AY 2026-2027
> Nov 23–27 Midterm Examination
> Dec 19 Last school day (Looks like "Last school day")
    `.trim();
    const parsed = parseSchoolCalendarText(raw);
    expect(parsed.schoolName).toBe('HOLY NAME UNIVERSITY');
    expect(parsed.events.length).toBeGreaterThanOrEqual(2);
    expect(parsed.events.some(e => e.title === 'Midterm Examination')).toBe(true);
    expect(parsed.events.some(e => e.title === 'Last school day')).toBe(true);
    for (const ev of parsed.events) {
      expect(ev.title).not.toContain('>');
      expect(ev.title).not.toMatch(/Looks like/i);
    }
  });
});

describe('v3.0.0 — 2. Strict Canvas Course Matching & Current-Term Filtering', () => {
  it('never matches GEC COM (past semester) to GEC ART on shared GEC prefix alone', () => {
    const localCourses = [
      { id: 1, code: 'GEC ART', name: 'Art Appreciation', archived: false },
      { id: 2, code: 'IPT 101', name: 'Integrative Programming', archived: false },
    ];

    const gecComMatch = resolveAnnouncementCourse({ course: 'GEC COM - Purposive Communication' }, localCourses);
    expect(gecComMatch).toBeNull();

    const gecArtCanvas = { id: 99, course_code: 'GEC COM', name: 'GEC COM - Communication' };
    expect(matchCanvasCourseToLocal(gecArtCanvas, localCourses)).toBeNull();

    // Exact/valid subject STILL matches accurately
    const validArt = matchCanvasCourseToLocal({ id: 100, course_code: 'GEC ART', name: 'Art Appreciation' }, localCourses);
    expect(validArt?.id).toBe(1);

    const validIpt = resolveAnnouncementCourse({ course: 'IPT 101' }, localCourses);
    expect(validIpt?.course?.id).toBe(2);
  });

  it('filterCanvasCoursesByTerm hides concluded / older-term courses by default unless includePastTerms=true', () => {
    const nowMs = Date.parse('2026-11-29T00:00:00Z');
    const courses = [
      {
        id: 1,
        name: 'GEC COM - Purposive Communication',
        enrollment_term_id: 10,
        term: { id: 10, name: '1st Sem 2025-2026', end_at: '2026-05-30T00:00:00Z' },
      },
      {
        id: 2,
        name: 'GEC ART - Art Appreciation',
        enrollment_term_id: 12,
        term: { id: 12, name: '1st Sem 2026-2027', end_at: '2027-03-30T00:00:00Z' },
      },
      {
        id: 3,
        name: 'IPT 101',
        enrollment_term_id: 11,
        term: { id: 11, name: 'Summer 2026', end_at: null },
      },
    ];

    const currentOnly = filterCanvasCoursesByTerm(courses, { includePastTerms: false, nowMs });
    expect(currentOnly.activeCourses.map(c => c.id)).toEqual([2]);
    expect(currentOnly.pastCoursesCount).toBe(2);
    expect(currentOnly.latestTermName).toBe('1st Sem 2026-2027');

    const withPast = filterCanvasCoursesByTerm(courses, { includePastTerms: true, nowMs });
    expect(withPast.activeCourses.length).toBe(3);
  });
});

describe('v3.0.0 — 3. Syllabus Studio Local Course Scanner & Vault Isolation', () => {
  it('scans local courses, flags Syllabus detected, counts files+notes, and strictly excludes Vault folders', () => {
    expect(detectSyllabusMaterial({ title: 'CS201 Course Syllabus 2026.pdf' })).toBe(true);
    expect(detectSyllabusMaterial({ title: 'Random Meme.png', text: 'hello' })).toBe(false);

    const folders = [
      { id: 10, name: 'CS 201', locked: false, mode: 'study' },
      { id: 99, name: 'Secret Vault', locked: true, isSystemVault: true, mode: 'vault' },
    ];
    const courses = [
      { id: 1, code: 'CS 201', name: 'Data Structures', folderId: 10, archived: false },
    ];
    const materials = [
      { courseId: 1, title: 'Week 1 Lecture', text: 'Arrays & Linked Lists' },
      { courseId: 1, title: 'CS201 Syllabus & Grading System', text: 'Week 1 Trees Week 2 Graphs' },
    ];
    const notes = [
      { id: 5, folderId: 10, title: 'Trees Note', body: 'Binary tree traversal', mode: 'study', trashed: false },
      { id: 6, folderId: 99, title: 'SECRET_PIN_NOTE', body: 'PRIVATE_VAULT_SECRET', mode: 'vault', trashed: false },
    ];

    const scanned = scanLocalCoursesForSyllabus({ courses, materials, notes, folders });
    expect(scanned.length).toBe(1);
    expect(scanned[0].materialsCount).toBe(2);
    expect(scanned[0].notesCount).toBe(1);
    expect(scanned[0].syllabusDetected).toBe(true);
    expect(scanned[0].syllabusFileTitle).toContain('Syllabus');
    expect(scanned[0].combinedText).not.toContain('PRIVATE_VAULT_SECRET');
    expect(scanned[0].combinedText.indexOf('CS201 Syllabus')).toBeLessThan(
      scanned[0].combinedText.indexOf('Week 1 Lecture')
    );
  });
});

describe('v3.0.0 — 4. Azure Student Pack (Speech TTS, Document OCR & Foundry)', () => {
  it('builds safe escaped SSML with clamped prosody rates', () => {
    const ssml = buildAzureSsml({ text: 'A & B < C', voice: 'en-PH-RosaNeural', rate: 1.5 });
    expect(ssml).toContain('xml:lang="en-PH"');
    expect(ssml).toContain('name="en-PH-RosaNeural"');
    expect(ssml).toContain('rate="+50%"');
    expect(ssml).toContain('A &amp; B &lt; C');
  });

  it('synthesizeAzureSpeech returns clean fallback error when unconfigured and calls Azure REST when configured', async () => {
    const emptyRes = await synthesizeAzureSpeech({ text: 'Hello', config: { key: '', region: '' } });
    expect(emptyRes.ok).toBe(false);

    let capturedUrl = '';
    let capturedHeaders = {};
    const mockFetch = async (url, init) => {
      capturedUrl = url;
      capturedHeaders = init.headers;
      return {
        ok: true,
        blob: async () => new Blob(['mp3data'], { type: 'audio/mpeg' }),
      };
    };

    const okRes = await synthesizeAzureSpeech({
      text: 'Test audio',
      speaker: 'Tutor',
      rate: 1.25,
      config: {
        key: 'az-test-key',
        region: 'southeastasia',
        voiceHost: 'en-PH-RosaNeural',
        voiceTutor: 'en-PH-JamesNeural',
      },
      fetchImpl: mockFetch,
    });
    expect(okRes.ok).toBe(true);
    expect(capturedUrl).toBe('https://southeastasia.tts.speech.microsoft.com/cognitiveservices/v1');
    expect(capturedHeaders['Ocp-Apim-Subscription-Key']).toBe('az-test-key');
    expect(okRes.voice).toBe('en-PH-JamesNeural');
  });

  it('ocrImageWithAzure submits JSON base64Source & polls Operation-Location for crisp text', async () => {
    let step = 0;
    const mockFetch = async (url, init) => {
      step += 1;
      if (step === 1) {
        expect(url).toContain('/documentintelligence/documentModels/prebuilt-read:analyze');
        expect(init.headers['Content-Type']).toBe('application/json');
        expect(JSON.parse(init.body).base64Source).toBe('SGVsbG8=');
        return {
          ok: true,
          status: 202,
          headers: { get: k => (k.toLowerCase() === 'operation-location' ? 'https://ocr.test/ops/1' : '') },
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'succeeded',
          analyzeResult: {
            pages: [{ lines: [{ content: 'FIRST SEMESTER' }, { content: 'Nov 23 Midterm Exam' }] }],
          },
        }),
      };
    };

    const txt = await ocrImageWithAzure('data:image/jpeg;base64,SGVsbG8=', {
      config: { key: 'ocr-key', endpoint: 'https://myocr.cognitiveservices.azure.com' },
      fetchImpl: mockFetch,
      pollIntervalMs: 1,
    });
    expect(txt).toBe('FIRST SEMESTER\nNov 23 Midterm Exam');
  });

  it('PROVIDERS.azure exists while openai/deepseek remain absent, and buildProviderChatRequest formats Azure Deployment URLs cleanly', () => {
    expect(PROVIDERS.azure).toBeDefined();
    expect(PROVIDERS.openai).toBeUndefined();
    expect(PROVIDERS.deepseek).toBeUndefined();

    const azReq = buildProviderChatRequest({
      providerId: 'azure',
      baseUrl: 'https://stud.openai.azure.com/openai/deployments/gpt-4o-mini',
      key: 'azk',
      apiVersion: '2024-10-21',
    });
    expect(azReq.url).toBe('https://stud.openai.azure.com/openai/deployments/gpt-4o-mini/chat/completions?api-version=2024-10-21');
    expect(azReq.headers['api-key']).toBe('azk');

    const stdReq = buildProviderChatRequest({
      providerId: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      key: 'gsk_test',
    });
    expect(stdReq.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(stdReq.headers.Authorization).toBe('Bearer gsk_test');
  });
});

describe('v3.0.0 — 5. GitHub Gist Cloud Backup, Vault Exclusion & In-App Updater', () => {
  beforeEach(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
  });

  it('buildSafeCloudBackupPayload strictly excludes locked, Vault, Decoy Vault & trashed items', () => {
    const payload = buildSafeCloudBackupPayload({
      folders: [
        { id: 1, name: 'Algorithms', mode: 'study', locked: false },
        { id: 2, name: 'Hidden Vault', mode: 'vault', locked: true, isSystemVault: true },
        { id: 3, name: 'Decoy', mode: 'vault', locked: true, isDecoyVault: true },
      ],
      notes: [
        { id: 11, folderId: 1, title: 'Sorting Notes', body: 'QuickSort O(n log n)', trashed: false },
        { id: 12, folderId: 1, title: 'Old Trash', body: 'Trash secret', trashed: true },
        { id: 13, folderId: 2, title: 'Bank PINs', body: 'TOP_SECRET_1234', mode: 'vault', trashed: false },
        { id: 14, folderId: 3, title: 'Decoy Note', body: 'DECOY_TEXT', mode: 'vault', trashed: false },
      ],
    });

    expect(payload.folders.map(f => f.name)).toEqual(['Algorithms']);
    expect(payload.notes.map(n => n.title)).toEqual(['Sorting Notes']);
    expect(JSON.stringify(payload)).not.toContain('TOP_SECRET_1234');
    expect(JSON.stringify(payload)).not.toContain('DECOY_TEXT');
  });

  it('publishBaiDropGist & fetchBaiDropGist round-trip BAIGIST: share links without requiring reader token', async () => {
    const bundle = {
      format: 'notes-by-bai',
      version: 1,
      note: { title: 'OS Processes', body: 'PCB & Threads', flashcards: [], quiz: [] },
    };
    let savedJson = '';
    const mockFetch = async (url, init = {}) => {
      if (init.method === 'POST') {
        savedJson = JSON.parse(init.body).files['share.bai.json'].content;
        return {
          ok: true,
          json: async () => ({ id: 'abc123def456', html_url: 'https://gist.github.com/abc123def456' }),
        };
      }
      expect(url).toContain('/gists/abc123def456');
      return {
        ok: true,
        json: async () => ({ files: { 'share.bai.json': { content: savedJson } } }),
      };
    };

    const pub = await publishBaiDropGist(bundle, { token: 'ghp_test', fetchImpl: mockFetch });
    expect(pub.code).toBe('BAIGIST:abc123def456');

    const downloaded = await fetchBaiDropGist(pub.code, { fetchImpl: mockFetch });
    expect(JSON.parse(downloaded).note.title).toBe('OS Processes');
  });

  it('compareSemver & checkForAppUpdate detect newer GitHub release APK accurately', async () => {
    expect(APP_VERSION).toBe('4.0.0');
    expect(compareSemver('3.7.0', '3.6.0')).toBe(1);
    expect(compareSemver('3.6.0', '3.7.0')).toBe(-1);
    expect(compareSemver('v3.7.0', '3.7.0')).toBe(0);

    const upd = await checkForAppUpdate({
      currentVersion: '3.6.0',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          tag_name: 'v3.7.0',
          name: 'Notes by Bai v3.7.0',
          body: 'HNU Official Colleges, Multi-Image Memos, RSS Watcher & Canvas Auto-Calendar',
          html_url: 'https://github.com/akoitolodi/notes-app/releases/tag/v3.7.0',
          assets: [{ name: 'Notes-by-Bai.apk', browser_download_url: 'https://example.com/app.apk' }],
        }),
      }),
    });
    expect(upd.hasUpdate).toBe(true);
    expect(upd.downloadUrl).toBe('https://example.com/app.apk');
  });
});

describe('v3.1.0 — 7. Azure Region/Feedback, BaiDrop Phone-to-Phone, Onboarding & Bug-Hunt Guards', () => {
  it('normalizeAzureRegion converts friendly portal labels and getAiMode defaults to direct', () => {
    expect(normalizeAzureRegion('East Asia')).toBe('eastasia');
    expect(normalizeAzureRegion('Japan East')).toBe('japaneast');
    expect(normalizeAzureRegion('West US 2')).toBe('westus2');
    expect(getAiMode()).toBe('direct');
  });

  it('filterSafeSyncPayload strictly excludes isDecoyVault alongside locked and systemVault folders', () => {
    const safe = filterSafeSyncPayload({
      folders: [
        { id: 1, name: 'CS', locked: false, mode: 'study' },
        { id: 2, name: 'Decoy', locked: false, isDecoyVault: true, mode: 'study' },
      ],
      notes: [
        { id: 10, folderId: 1, title: 'Public', body: 'ok', trashed: false },
        { id: 11, folderId: 2, title: 'Decoy Secret', body: 'hidden', trashed: false },
      ],
    });
    expect(safe.folders.map(f => f.name)).toEqual(['CS']);
    expect(safe.notes.map(n => n.title)).toEqual(['Public']);
  });

  it('OnboardingGuideModal has zero retired providers, checks .key in App.jsx, and ships QrScannerModal + shareBaiFile', () => {
    const onboardSrc = fs.readFileSync(path.join(root, 'src/components/OnboardingGuideModal.jsx'), 'utf8');
    const quickBlock = onboardSrc.match(/const QUICK_AI_CHOICES = \[([\s\S]*?)\]/)?.[1] || '';
    expect(quickBlock).not.toContain('deepseek');
    expect(quickBlock).not.toContain("'openai'");
    expect(onboardSrc).toContain('glass-aurora');
    expect(onboardSrc).toContain('Canvas Files');

    const appSrc = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8');
    expect(appSrc).not.toContain('getDirectConfig().apiKey');
    expect(appSrc).toContain('getDirectConfig().key');
    expect(appSrc).toContain('importNoteBaiBundle');

    const qrSrc = fs.readFileSync(path.join(root, 'src/components/QrScannerModal.jsx'), 'utf8');
    expect(qrSrc).toContain('BarcodeDetector');
    expect(qrSrc).toContain('BAIGIST:');

    const baiDropSrc = fs.readFileSync(path.join(root, 'src/lib/baiDrop.js'), 'utf8');
    expect(baiDropSrc).toContain('export async function shareBaiFile');

    const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
    expect(manifest).toContain('application/json');

    expect(typeof speakSegment).toBe('function');
  });
});

describe('v3.2.0 — 8. GitHub Models Endpoint, Heavy Syllabus, Live Teach AI & Smart Mnemonics', () => {
  it('migrates retired models.inference.ai.azure.com endpoint to models.github.ai/inference', () => {
    expect(PROVIDERS.github.baseUrl).toBe('https://models.github.ai/inference');
    const migrated = buildProviderChatRequest({
      providerId: 'github',
      baseUrl: 'https://models.inference.ai.azure.com',
      key: 'ghp_123',
    });
    expect(migrated.url).toBe('https://models.github.ai/inference/chat/completions');
    expect(migrated.headers.Authorization).toBe('Bearer ghp_123');
  });

  it('scanLocalCoursesForSyllabus reads db extractedText + materialChunks and condenses heavy OBE syllabi cleanly', () => {
    const boilerplate = 'University Vision: ' + 'Excellence and service. '.repeat(250);
    const heavyOutline =
      '\nCourse Outline\nWeek 1: OSI Reference Model & TCP/IP Layers\nWeek 2: IPv4 Subnetting & CIDR\nMidterm: 30%\nFinals: 40%';
    const fullText = `NET 101A Networking 1 Syllabus\n${boilerplate}${heavyOutline}`;

    const scanned = scanLocalCoursesForSyllabus({
      courses: [{ id: 1, code: 'NET 101A', name: 'Networking 1', archived: false }],
      materials: [{ id: 55, courseId: 1, title: 'NET101 syllabus', extractedText: '' }],
      materialChunks: [{ materialId: 55, text: fullText }],
      notes: [],
      folders: [],
    });
    expect(scanned[0].syllabusDetected).toBe(true);
    expect(scanned[0].combinedText).toContain('OSI Reference Model');
    expect(scanned[0].combinedText).toContain('IPv4 Subnetting');

    const condensed = condenseSyllabusText(fullText, 3000);
    expect(condensed.length).toBeLessThanOrEqual(3000);
    expect(condensed).toContain('OSI Reference Model');

    const offline = parseSyllabusOutlineOffline(fullText, 'NET 101A');
    expect(offline.code).toBe('NET 101A');
    expect(offline.topics.length).toBeGreaterThanOrEqual(2);
    expect(offline.gradingWeights.some(g => g.weight === 30)).toBe(true);
  });

  it('infers Teach AI topic from headings on untitled notes and builds fresh note-grounded prompts', () => {
    expect(inferFeynmanTopicTitle({ title: '', body: '## OSI Layers\nLayer 1 Physical...', subject: 'NET' })).toBe(
      'OSI Layers'
    );
    expect(inferFeynmanTopicTitle({ title: 'Untitled Note', body: 'Thermodynamics checks heat transfer', subject: 'Physics' })).toBe(
      'Thermodynamics checks heat transfer'
    );

    const p = buildFeynmanOpeningPrompt({
      personaId: 'close-friend',
      lang: 'taglish',
      topicTitle: 'Heat Clothing Rules',
      noteContext: 'Wear white cotton instead of black wool in hot weather.',
      variationSeed: 1,
    });
    expect(p).toContain('Heat Clothing Rules');
    expect(p).toContain('white cotton');
    expect(p).toContain('Taglish');

    const o0 = buildFeynmanOpeningMessage({ personaId: 'close-friend', lang: 'en', topicTitle: 'OSI Model', seed: 0 });
    const o1 = buildFeynmanOpeningMessage({ personaId: 'close-friend', lang: 'en', topicTitle: 'OSI Model', seed: 1 });
    expect(o0).not.toBe(o1);
  });

  it('normalizes structured Smart Mnemonics and preserves legacy hooks cleanly', () => {
    expect(MNEMONIC_STYLES.length).toBe(4);
    const norm = normalizeMnemonicItems([
      {
        term: 'Hot Weather Fabrics',
        method: 'Acronym',
        trigger: 'L-C Cool, B-D Hot',
        breakdown: 'Linen & Cotton breathe; Black & Denim trap heat.',
        cue: 'Which natural fabrics stay coolest?',
      },
      {
        term: 'Legacy Term',
        hook: 'Old-style one-liner hook',
      },
    ]);
    expect(norm.length).toBe(2);
    expect(norm[0].method).toBe('Acronym');
    expect(norm[0].trigger).toBe('L-C Cool, B-D Hot');
    expect(norm[1].trigger).toBe('Old-style one-liner hook');
  });
});

describe('v3.0.0 — 6. Native Android Home Screen Widget & Liquid Glass Scrim', () => {
  it('buildWidgetSnapshot formats clean non-vault counts and class info', () => {
    const snap = buildWidgetSnapshot({
      nextClass: { subject: 'IPT 101', startTime: '1:00 PM – 2:30 PM', room: 'Lab 2' },
      gecBadge: 'Set A: F2F',
      dueTodayCount: 3,
      unreadAnnCount: 2,
      newFilesCount: 5,
    });
    expect(snap.nextClassTitle).toBe('IPT 101');
    expect(snap.nextClassMeta).toContain('Lab 2');
    expect(snap.dueTodayCount).toBe(3);
    expect(snap.newFilesCount).toBe(5);
  });

  it('registers BaiHomeWidgetProvider in AndroidManifest, MainActivity & res/layout cleanly', () => {
    const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
    expect(manifest).toContain('BaiHomeWidgetProvider');
    expect(manifest).toContain('APPWIDGET_UPDATE');

    const mainJava = fs.readFileSync(
      path.join(root, 'android/app/src/main/java/com/philipjohn/aiclassnotes/MainActivity.java'),
      'utf8'
    );
    expect(mainJava).toContain('BaiNativeWidget');
    expect(mainJava).toContain('updateWidgetData');

    const widgetJava = fs.readFileSync(
      path.join(root, 'android/app/src/main/java/com/philipjohn/aiclassnotes/BaiHomeWidgetProvider.java'),
      'utf8'
    );
    expect(widgetJava).toContain('AppWidgetProvider');
    expect(widgetJava).toContain('widget_bai_home');

    const layoutXml = fs.readFileSync(
      path.join(root, 'android/app/src/main/res/layout/widget_bai_home.xml'),
      'utf8'
    );
    expect(layoutXml).toContain('widget_next_title');
    expect(layoutXml).toContain('widget_due_count');

    const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
    expect(css).toContain('cal-cell-rich');
    expect(css).toContain('cal-month-timeline');
  });
});

describe('v3.3.0 — Topic-First Syllabus & Anti-Slop Tier 3 Simulator', () => {
  it('condenseSyllabusText strips Grading System, Policies, and References while keeping Course Outline & subtopics', () => {
    const longHeader = 'NET 101A Networking 1\n'.repeat(80);
    const sylText = [
      longHeader,
      'Grading System',
      'Attendance: 10%, Quizzes: 30%, Midterm: 30%, Finals: 30%',
      'Classroom Policies',
      'No late submissions allowed without medical excuse.',
      'Course Outline',
      'Week 1: OSI Model & TCP/IP Suite',
      '- Physical vs Data Link encapsulation',
      '- TCP 3-way handshake and ports',
      'References',
      'Tanenbaum Computer Networks 5th Edition',
    ].join('\n');

    const condensed = condenseSyllabusText(sylText, 1200);
    expect(condensed).toContain('OSI Model & TCP/IP Suite');
    expect(condensed).toContain('TCP 3-way handshake');
    expect(condensed).not.toContain('Attendance: 10%');
    expect(condensed).not.toContain('No late submissions allowed');
    expect(condensed).not.toContain('Tanenbaum Computer Networks');
  });

  it('normalizeSyllabusData and parseSyllabusOutlineOffline preserve written subtopics & keyTerms', () => {
    const sample = [
      'CS 201 Data Structures',
      'Week 1: Linked Lists & Pointers',
      '- Singly vs Doubly Linked Lists',
      '- Head/tail pointer traversal',
      'Week 2: Stacks & Queues',
      '- LIFO push and pop mechanics',
      '- Circular buffer queue',
    ].join('\n');

    const parsed = parseSyllabusOutlineOffline(sample, 'CS 201');
    expect(parsed.topics.length).toBe(2);
    expect(parsed.topics[0].subtopics).toContain('Singly vs Doubly Linked Lists');
    expect(parsed.topics[1].subtopics).toContain('LIFO push and pop mechanics');

    const norm = normalizeSyllabusData({
      code: 'NET 101A',
      name: 'Networking 1',
      topics: [
        {
          title: 'IPv4 Subnetting',
          subtopics: ['CIDR notation', 'Subnet mask binary AND', 'Host range calculation'],
          keyTerms: ['CIDR', 'Broadcast address', 'VLSM'],
          labType: 'native-net',
        },
      ],
    });
    expect(norm.topics[0].subtopics).toHaveLength(3);
    expect(norm.topics[0].keyTerms).toContain('VLSM');
    expect(norm.topics[0].domainKeywords).toContain('cidr');
  });

  it('selectSimulatorArchetype picks domain-appropriate blueprints across subjects', () => {
    expect(selectSimulatorArchetype({ domain: 'networking' }, { title: 'IPv4 Subnetting & CIDR', labType: 'native-net' }).id).toBe('network-lab');
    expect(selectSimulatorArchetype({ domain: 'computer-science' }, { title: 'Binary Search Tree Traversal', labType: 'native-algo' }).id).toBe('algo-code-lab');
    expect(selectSimulatorArchetype({ domain: 'physics' }, { title: "Ohm's Law & Series Circuits", labType: 'formula-calc' }).id).toBe('math-physics-lab');
    expect(selectSimulatorArchetype({ domain: 'discrete-math' }, { title: 'Boolean Truth Tables & Gates', labType: 'native-logic' }).id).toBe('logic-circuit-lab');
    expect(selectSimulatorArchetype({ domain: 'humanities' }, { title: 'Renaissance Perspective in Art', labType: 'case-simulator' }).id).toBe('concept-workbench');
  });

  it('validateInteractiveWidgetHtml rejects slop/external scripts/alerts and accepts self-contained SVG/Canvas labs', () => {
    expect(validateInteractiveWidgetHtml('<div>Coming soon</div>').ok).toBe(false);

    const externalBad = `<!DOCTYPE html><html><head><style>body{color:#fff}</style><script src="https://cdn.jsdelivr.net/npm/foo.js"></script></head><body><svg></svg><button onclick="alert('hi')">Run</button><script>document.querySelector('button').addEventListener('click',()=>{});${'/*x*/'.repeat(300)}</script></body></html>`;
    const badRes = validateInteractiveWidgetHtml(externalBad);
    expect(badRes.ok).toBe(false);
    expect(badRes.issues.some(i => i.includes('CDN'))).toBe(true);
    expect(badRes.issues.some(i => i.includes('alert'))).toBe(true);

    const solidWidget = `<!DOCTYPE html><html><head><style>body{background:#0b1120;color:#e2e8f0;padding:12px;font-family:system-ui;} .card{padding:12px;border-radius:12px;}</style></head><body><div class="card"><svg viewBox="0 0 300 120" id="stage"><circle cx="50" cy="60" r="20"/></svg><input type="range" id="rng" min="1" max="10" value="5"/><button id="chk">Check Answer</button><div id="out"></div></div><script>(function(){const rng=document.getElementById('rng');const btn=document.getElementById('chk');const out=document.getElementById('out');function render(){out.textContent='Prefix /'+(16+Number(rng.value));}rng.addEventListener('input',render);btn.addEventListener('click',render);render();${'/* padding comment to represent realistic simulator logic */'.repeat(28)}})();</script></body></html>`;
    const okRes = validateInteractiveWidgetHtml(solidWidget);
    expect(okRes.ok).toBe(true);

    const bridged = injectWidgetBridge(solidWidget, 'dark');
    expect(bridged).toContain("dataset.theme='dark'");
    expect(bridged).toContain('bai-widget-height');
    expect(bridged).toContain('overflow-x:hidden');

    const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
    expect(css).toMatch(/:root\[data-surface\^='glass-'\] \.hub-tab-btn\.active \{[^}]*color:\s*var\(--text\)/);
  });
});

describe('v3.4.0 — Single-Pass Live Thinking, Adaptive Multi-Source Research & Background AI Jobs', () => {
  it('aiTaskRunner runs independent concurrent AI jobs safely without cancelling unrelated jobs', async () => {
    const doneEvents = [];
    const unsub = subscribeAiJobDone(j => doneEvents.push(j.key));

    let resolveA;
    let abortedB = false;

    const pA = startAiJob({
      key: 'chat:101',
      label: 'Chat Note 101',
      runner: ({ setStreamingText }) =>
        new Promise(resolve => {
          setStreamingText('Partial answer');
          resolveA = () => resolve('done-A');
        }),
    });

    const pB = startAiJob({
      key: 'syl-widget:5:w1',
      label: 'Simulator W1',
      runner: ({ signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            abortedB = true;
            reject(Object.assign(new Error('Cancelled'), { isCancelled: true }));
          });
        }),
    });

    expect(listActiveAiJobs().length).toBeGreaterThanOrEqual(2);
    expect(getAiJob('chat:101')?.streamingText).toBe('Partial answer');

    // Cancelling B leaves A intact
    cancelAiJob('syl-widget:5:w1');
    await expect(pB).rejects.toThrow('Cancelled');
    expect(abortedB).toBe(true);
    expect(getAiJob('chat:101')?.status).toBe('running');

    resolveA();
    await expect(pA).resolves.toBe('done-A');
    expect(doneEvents).toContain('chat:101');

    clearAiJob('chat:101');
    clearAiJob('syl-widget:5:w1');
    unsub();
  });

  it('classifyResearchDomain & scoreResearchResult adapt to domain and rank high-signal sources', () => {
    expect(classifyResearchDomain('Why do men dislike being called the first right?', 'Psychology')).toEqual({
      domain: 'health',
      stackSite: 'psychology',
    });
    expect(classifyResearchDomain('How does IPv4 CIDR subnetting work?', 'Networking')).toEqual({
      domain: 'tech',
      stackSite: 'stackoverflow',
    });
    expect(classifyResearchDomain('Kant categorical imperative critique', 'Ethics')).toEqual({
      domain: 'humanities',
      stackSite: 'philosophy',
    });

    const high = scoreResearchResult(
      {
        title: 'Social comparison in romantic relationships',
        content: 'Empirical studies show perceived comparison affects relationship satisfaction and anxiety.'.repeat(3),
        citations: 42,
      },
      'comparison romantic relationships'
    );
    const disambig = scoreResearchResult(
      { title: 'Comparison (disambiguation)', content: 'Comparison may refer to several things.' },
      'comparison romantic relationships'
    );
    expect(high).toBeGreaterThan(disambig);
  });

  it('removes Pass 1/2 labels from Deep Think in aiFeatures.js', () => {
    const src = fs.readFileSync(path.join(root, 'src/lib/aiFeatures.js'), 'utf8');
    expect(src).not.toContain('Pass 1/2');
    expect(src).not.toContain('Pass 2/2');
  });
});

describe('v3.5.0 — Bug Reporter, Auto-Updater & Native Interactive Topic Studio', () => {
  it('generates persistent Install ID, redacts secret keys in logs, and builds GitHub Issue URL', () => {
    clearAppErrors();
    const id1 = getOrCreateInstallId();
    const id2 = getOrCreateInstallId();
    expect(id1).toMatch(/^BAI-[A-Z0-9]{4,}$/);
    expect(id2).toBe(id1);

    setReporterName('Juan');
    const logged = recordAppError(new Error('Failed with key ghp_1234567890abcdef and AIzaSyD1234567890123'), 'ChatSheet');
    expect(logged.message).not.toContain('ghp_1234567890abcdef');
    expect(logged.message).not.toContain('AIzaSyD1234567890123');
    expect(logged.message).toContain('[REDACTED_KEY]');

    const issueUrl = buildGitHubIssueUrl({
      title: 'Syllabus crash',
      description: 'Tapped launch studio',
      screen: 'Syllabus',
    });
    expect(issueUrl).toContain('https://github.com/akoitolodi/notes-app/issues/new?');
    const decoded = decodeURIComponent(issueUrl);
    expect(decoded).toContain(id1);
    expect(decoded).toContain('Juan');
  });

  it('caches release update info and tracks dismissed versions cleanly', () => {
    localStorage.setItem(
      UPDATE_CACHE_KEY,
      JSON.stringify({ latestVersion: '9.9.9', downloadUrl: 'https://example.com/a.apk', checkedAt: Date.now() })
    );
    const cached = getCachedUpdateInfo('3.5.0');
    expect(cached?.hasUpdate).toBe(true);

    dismissUpdateVersion('9.9.9');
    expect(isUpdateDismissed('v9.9.9')).toBe(true);
    expect(isUpdateDismissed('9.9.8')).toBe(false);
  });

  it('normalizes InteractiveTopicStudio flows, match pairs, and troubleshoot scenarios', () => {
    const spec = normalizeInteractiveStudioSpec(
      {
        title: 'Ethernet Cable & OSI Studio',
        flowSteps: [
          { label: 'Physical Layer', badge: 'Layer 1', role: 'Transmits raw bits', failureEffect: 'No link LED' },
        ],
        matchActivity: {
          prompt: 'Match T568B pins',
          pairs: [{ left: 'Pin 1', right: 'White-Orange (TX+)' }],
        },
        scenarios: [
          {
            situation: 'Link light is off after crimping',
            symptomBadge: 'No Link',
            options: [
              { label: 'Check TX pair pins 1-2 & 3-6', correct: true, feedback: 'Swapped pairs break auto-negotiation.' },
              { label: 'Restart browser', correct: false, feedback: 'Layer 1 wiring issue.' },
            ],
          },
        ],
      },
      { title: 'Networking Basics' }
    );
    expect(spec.flowSteps).toHaveLength(1);
    expect(spec.matchActivity.pairs).toHaveLength(1);
    expect(spec.scenarios[0].options).toHaveLength(2);
  });

  it('wires multi-file & image vision attachments across ChatSheet and aiFeatures', () => {
    const chatSrc = fs.readFileSync(path.join(root, 'src/components/ChatSheet.jsx'), 'utf8');
    expect(chatSrc).toContain('handleAttachFiles');
    expect(chatSrc).toContain('.pdf,.docx,.pptx');
    expect(chatSrc).toContain('image/*');

    const featSrc = fs.readFileSync(path.join(root, 'src/lib/aiFeatures.js'), 'utf8');
    expect(featSrc).toContain('ATTACHED CHAT FILES');
    expect(featSrc).toContain('imageDataUrl');
  });
});

describe('v3.6.0 — HNU Campus Alerts, Dept Scope & Auto-Muted Class Alarms', () => {
  it('parseCampusMemoOffline detects full suspension, online shift, afternoon cutoff & official HNU college scope', () => {
    const now = new Date(2026, 10, 30, 7, 30, 0); // 2026-11-30
    const full = parseCampusMemoOffline('HNU Advisory: No classes tomorrow due to typhoon signal', now);
    expect(full.type).toBe('no_classes');
    expect(full.date).toBe('2026-12-01');
    expect(full.scope).toBe('ALL');

    const online = parseCampusMemoOffline('COECS Advisory: All IT & CS classes shifted to online asynchronous today.', now);
    expect(online.type).toBe('online_async');
    expect(online.scope).toBe('COECS');

    const partial = parseCampusMemoOffline('CHS Notice: Afternoon classes suspended starting 1:00 PM on December 2, 2026.', now);
    expect(partial.type).toBe('partial_suspension');
    expect(partial.afterTime).toBe('13:00');
    expect(partial.scope).toBe('CHS');
    expect(partial.date).toBe('2026-12-02');
  });

  it('filters alerts by official HNU college/department and automatically mutes or tags class reminders', () => {
    const courses = [{ id: 1, code: 'NET 101A', name: 'Networking 1' }];
    expect(alertAppliesToStudent({ scope: 'CHS' }, 'COECS', courses)).toBe(false);
    expect(alertAppliesToStudent({ scope: 'COECS' }, 'COECS', courses)).toBe(true);
    expect(alertAppliesToStudent({ scope: 'ALL' }, 'COECS', courses)).toBe(true);

    // 2026-11-30 is Monday (dow = 1)
    const nowMon = new Date(2026, 10, 30, 6, 0, 0).getTime();
    const schedRows = [
      { id: 10, courseId: 1, subject: 'NET 101A', dayOfWeek: 1, startTime: '08:00', endTime: '09:30' },
      { id: 11, courseId: 1, subject: 'NET 101A', dayOfWeek: 1, startTime: '14:00', endTime: '15:30' },
    ];

    // Full-day no_classes mutes BOTH Monday classes
    const mutedAll = buildClassReminderSchedules(courses, schedRows, [], nowMon, {
      studentDept: 'COECS',
      campusAlerts: [{ id: 'a1', title: 'Typhoon', type: 'no_classes', date: '2026-11-30', endDate: '2026-11-30', scope: 'ALL' }],
    });
    expect(mutedAll).toHaveLength(0);

    // Partial afternoon suspension (>= 13:00) keeps 08:00 AM and mutes 02:00 PM
    const partial = buildClassReminderSchedules(courses, schedRows, [], nowMon, {
      studentDept: 'COECS',
      campusAlerts: [{ id: 'a2', title: 'Event', type: 'partial_suspension', date: '2026-11-30', endDate: '2026-11-30', afterTime: '13:00', scope: 'COECS' }],
    });
    expect(partial).toHaveLength(1);
    expect(partial[0].body).toContain('8:00');

    // online_async keeps schedules and marks Online/Async clearly
    const online = buildClassReminderSchedules(courses, schedRows, [], nowMon, {
      studentDept: 'COECS',
      campusAlerts: [{ id: 'a3', title: 'Online Day', type: 'online_async', date: '2026-11-30', endDate: '2026-11-30', scope: 'ALL' }],
    });
    expect(online).toHaveLength(2);
    expect(online[0].body).toContain('Online/Async');
  });
});

describe('v3.7.0 — HNU Official Colleges, Multi-Image Memos, RSS Watcher & Canvas Media/Auto-Calendar', () => {
  it('uses official HNU colleges, migrates legacy codes, and matches sub-program tags', () => {
    const codes = CAMPUS_DEPTS.map(d => d.code);
    expect(codes).toEqual(['ALL', 'COECS', 'CHS', 'CBA', 'CAS', 'COED', 'COL', 'GS', 'IBED']);
    expect(normalizeDepartmentCode('CCS')).toBe('COECS');
    expect(normalizeDepartmentCode('CON')).toBe('CHS');
    expect(normalizeDepartmentCode('CED')).toBe('COED');
    expect(alertAppliesToStudent({ scope: 'CCS' }, 'COECS', [])).toBe(true);
    expect(alertAppliesToStudent({ scope: 'BSCS', title: 'BSCS Lab Shift' }, 'COECS', [], 'BSCS')).toBe(true);
    expect(alertAppliesToStudent({ scope: 'BSN', title: 'Nursing Duty' }, 'COECS', [], 'BSCS')).toBe(false);
  });

  it('parses RSS.app / FetchRSS items, extracts images, filters relevant posts, and merges watcher alerts', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <title>Holy Name University Official</title>
        <item>
          <guid>post-1</guid>
          <title>HNU Memorandum No. 12</title>
          <description><![CDATA[<p>No classes tomorrow due to inclement weather.</p><img src="https://scontent.xx.fbcdn.net/memo1.jpg" /><img src="https://static.xx.fbcdn.net/images/emoji.php/v9/1.png" />]]></description>
          <pubDate>${new Date().toUTCString()}</pubDate>
          <enclosure url="https://scontent.xx.fbcdn.net/memo2.jpg" type="image/jpeg" />
        </item>
        <item>
          <guid>post-2</guid>
          <title>Happy Birthday Dean!</title>
          <description>Congratulations and warm wishes from the university community today across all departments and student organizations.</description>
          <pubDate>${new Date().toUTCString()}</pubDate>
        </item>
      </channel></rss>`;

    const items = parseRssFeedItems(xml);
    expect(items).toHaveLength(2);
    expect(items[0].images).toEqual([
      'https://scontent.xx.fbcdn.net/memo2.jpg',
      'https://scontent.xx.fbcdn.net/memo1.jpg',
    ]);
    expect(shouldInspectPost(items[0])).toBe(true);
    expect(shouldInspectPost(items[1])).toBe(false);

    const imgs = extractFeedImageUrls('', '<img src="https://example.com/a.jpg">');
    expect(imgs).toEqual(['https://example.com/a.jpg']);

    const merged = mergeWatcherAlerts(
      [{ id: 'old', date: '2026-11-28', createdAt: Date.now() }],
      [{ id: 'new', date: '2026-12-01', createdAt: Date.now() }]
    );
    expect(merged.map(a => a.id)).toEqual(['new', 'old']);
  });

  it('extracts inline images & attachments from Canvas RSS and flags actionable future exam/deadline dates', () => {
    const rss = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>IT 301 Announcements</title>
        <entry>
          <id>ann-1</id>
          <title>Midterm Exam Schedule</title>
          <published>2026-11-30T08:00:00Z</published>
          <link href="https://hnu.instructure.com/courses/1/discussion_topics/99" />
          <content type="html">&lt;p&gt;Our Midterm Exam is on December 15, 2026.&lt;/p&gt;&lt;img src="https://hnu.instructure.com/files/50/preview" alt="Room Map" /&gt;&lt;a href="https://hnu.instructure.com/files/51/download"&gt;Exam Coverage.pdf&lt;/a&gt;</content>
        </entry>
      </feed>`;
    const parsed = parseRssAnnouncements(rss);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].images).toEqual([
      { url: 'https://hnu.instructure.com/files/50/preview', alt: 'Room Map' },
    ]);
    expect(parsed[0].attachments).toEqual([
      { url: 'https://hnu.instructure.com/files/51/download', name: 'Exam Coverage.pdf', mimeType: '' },
    ]);
    expect(isActionableAnnouncementEvent(parsed[0], '2026-11-30')).toEqual({
      actionable: true,
      eventType: 'exam',
    });
    expect(isActionableAnnouncementEvent({ ...parsed[0], title: 'Welcome Note', description: 'Meet on December 15, 2026' }, '2026-11-30')).toBeNull();
    expect(isActionableAnnouncementEvent(parsed[0], '2026-12-20')).toBeNull();
  });
});
