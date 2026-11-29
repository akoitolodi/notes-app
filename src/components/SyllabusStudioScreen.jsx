/**
 * SyllabusStudioScreen — Full Semester AI Syllabus Analyzer, Accurate Source Fetcher,
 * Hands-On Practical Lab Studio, and Applied Mastery Gate.
 */
import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import {
  ChevronLeft,
  Sparkles,
  FileUp,
  Camera,
  BookOpen,
  Wrench,
  Award,
  CheckCircle2,
  ExternalLink,
  FilePlus2,
  Trash2,
  CalendarCheck,
  RefreshCw,
  ChevronRight,
  Brain,
} from 'lucide-react';
import {
  listSyllabi,
  getSyllabus,
  saveSyllabus,
  deleteSyllabus,
  createNote,
  db,
} from '../store/db';
import {
  MASTERY_META,
  extractSyllabusSource,
  analyzeSyllabusWithAI,
  fetchVerifiedTopicSources,
  generateTopicLesson,
  generateMasteryGate,
  evaluateMasteryGate,
  applySyllabusToWorkspace,
  updateSyllabusTopicState,
  getSyllabusTopicCache,
  putSyllabusTopicCache,
  scanLocalCoursesForSyllabus,
} from '../lib/syllabusEngine';
import MarkdownContent from './ui/MarkdownContent';
import { useDialog } from './ui/DialogProvider';
import { startAiJob, getAiJob, clearAiJob, subscribeAiJobs } from '../lib/aiTaskRunner';

const LAB_BADGE_LABELS = {
  'native-net': 'Net Lab',
  'native-code': 'Code Lab',
  'native-math': 'Math Lab',
  'native-logic': 'Logic Lab',
  'native-algo': 'Algo Lab',
  'native-quant': 'Quant Lab',
  'formula-calc': 'Formula Lab',
  'case-simulator': 'Case Lab',
};

const PracticalLabView = lazy(() => import('./syllabus/PracticalLabView'));

export default function SyllabusStudioScreen({
  onBack,
  onOpenNote,
  onChanged,
  initialSyllabusId = null,
}) {
  const { confirm, toast } = useDialog();
  const [syllabi, setSyllabi] = useState([]);
  const [activeSyllabus, setActiveSyllabus] = useState(null);
  const [selectedSlug, setSelectedSlug] = useState(null);
  const [topicTab, setTopicTab] = useState('learn'); // learn | practical | mastery

  // Ingestion / Analyzer state
  const [creating, setCreating] = useState(false);
  const [courseHint, setCourseHint] = useState('');
  const [pastedText, setPastedText] = useState('');
  const [analyzing, setAnalyzing] = useState(() => getAiJob('syllabus:analyze')?.status === 'running');
  const [analyzeStatus, setAnalyzeStatus] = useState(
    () => getAiJob('syllabus:analyze')?.statusLabel || ''
  );
  const [syncingWorkspace, setSyncingWorkspace] = useState(false);
  const [scanPickerOpen, setScanPickerOpen] = useState(false);
  const [scannedCourses, setScannedCourses] = useState([]);
  const [scanningCourses, setScanningCourses] = useState(false);

  // Per-topic workspace state
  const [topicCache, setTopicCache] = useState(null);
  const [fetchingSources, setFetchingSources] = useState(false);
  const [generatingLesson, setGeneratingLesson] = useState(false);

  // Mastery Gate state
  const [gateData, setGateData] = useState(null);
  const [gateLoading, setGateLoading] = useState(false);
  const [gateAnswers, setGateAnswers] = useState({});
  const [feynmanText, setFeynmanText] = useState('');
  const [gateEvaluating, setGateEvaluating] = useState(false);
  const [gateResult, setGateResult] = useState(null);

  const fileRef = useRef(null);
  const imgRef = useRef(null);

  const refreshList = async () => {
    const list = await listSyllabi();
    setSyllabi(list);
    return list;
  };

  useEffect(() => {
    refreshList().then(list => {
      if (initialSyllabusId) {
        const hit = list.find(s => s.id === initialSyllabusId);
        if (hit) setActiveSyllabus(hit);
      }
    });
  }, [initialSyllabusId]);

  const activeTopic =
    activeSyllabus?.topics?.find(t => t.slug === selectedSlug) || null;

  const cacheKeyFor = (sylId, slug) => `syl:${sylId}:${slug}`;

  useEffect(() => {
    if (!activeSyllabus || !activeTopic) {
      setTopicCache(null);
      setGateData(null);
      setGateResult(null);
      return;
    }
    let live = true;
    const key = cacheKeyFor(activeSyllabus.id, activeTopic.slug);
    getSyllabusTopicCache(key).then(rec => {
      if (!live) return;
      setTopicCache(rec || null);
      setGateData(rec?.gateData || null);
      setGateAnswers({});
      setFeynmanText('');
      setGateResult(null);
    });
    return () => {
      live = false;
    };
  }, [activeSyllabus?.id, activeTopic?.slug]);

  const updateCacheRecord = async patch => {
    if (!activeSyllabus || !activeTopic) return;
    const key = cacheKeyFor(activeSyllabus.id, activeTopic.slug);
    const merged = { ...(topicCache || {}), ...(patch || {}) };
    setTopicCache(merged);
    await putSyllabusTopicCache(key, activeSyllabus.id, merged);
  };

  useEffect(() => {
    const syncSylAnalyze = () => {
      const aJob = getAiJob('syllabus:analyze');
      if (aJob?.status === 'running') {
        setAnalyzing(true);
        setAnalyzeStatus(aJob.statusLabel || 'Analyzing syllabus…');
      } else if (aJob?.status === 'done') {
        setAnalyzing(false);
        setAnalyzeStatus('');
        refreshList().then(list => {
          if (aJob.result?.id) {
            const hit = list.find(s => s.id === aJob.result.id);
            if (hit) setActiveSyllabus(hit);
          }
        });
        setCreating(false);
        setScanPickerOpen(false);
        clearAiJob('syllabus:analyze');
      } else if (aJob?.status === 'error') {
        setAnalyzing(false);
        setAnalyzeStatus('');
        clearAiJob('syllabus:analyze');
      }
      if (activeSyllabus && activeTopic) {
        const lKey = `syl-learn:${activeSyllabus.id}:${activeTopic.slug}`;
        const lJob = getAiJob(lKey);
        if (lJob?.status === 'running') {
          const isWriting = /writing/i.test(lJob.statusLabel || '');
          setFetchingSources(!isWriting);
          setGeneratingLesson(isWriting);
        } else if (lJob?.status === 'done') {
          setFetchingSources(false);
          setGeneratingLesson(false);
          const ck = cacheKeyFor(activeSyllabus.id, activeTopic.slug);
          getSyllabusTopicCache(ck).then(rec => rec && setTopicCache(rec));
          if (lJob.result?.updatedSyllabus) setActiveSyllabus(lJob.result.updatedSyllabus);
          clearAiJob(lKey);
        } else if (lJob?.status === 'error') {
          setFetchingSources(false);
          setGeneratingLesson(false);
          clearAiJob(lKey);
        }
      }
    };
    syncSylAnalyze();
    return subscribeAiJobs(syncSylAnalyze);
  }, [activeSyllabus?.id, activeTopic?.slug]);

  const handleAnalyzeSource = async ({ file = null, imageFile = null, text = '', hintOverride = '', existingCourseId = null } = {}) => {
    if (analyzing) return;
    setAnalyzing(true);
    setAnalyzeStatus('Reading syllabus document…');
    try {
      const hintLabel = hintOverride || courseHint || (file?.name || 'Syllabus');
      const saved = await startAiJob({
        key: 'syllabus:analyze',
        label: `Syllabus · ${String(hintLabel).slice(0, 28)}`,
        meta: { type: 'syllabus-analyze' },
        runner: async ({ signal, setStatus }) => {
          setStatus('Reading syllabus document…');
          const extracted = await extractSyllabusSource({ file, imageFile, pastedText: text });
          const analyzed = await analyzeSyllabusWithAI({
            rawText: extracted.text,
            courseHint: hintOverride || courseHint || extracted.sourceTitle,
            signal,
            onStatus: setStatus,
          });
          if (existingCourseId && !analyzed.courseId) {
            analyzed.courseId = existingCourseId;
          }
          const rec = await saveSyllabus(analyzed);
          return rec;
        },
      });
      await refreshList();
      setActiveSyllabus(saved);
      setCreating(false);
      setScanPickerOpen(false);
      setPastedText('');
      setCourseHint('');
      onChanged?.();
      toast(`Analyzed ${saved.topics.length} topics from ${saved.code}!`, { type: 'success' });
    } catch (err) {
      if (!err?.isCancelled) {
        toast(err.message || 'Could not analyze syllabus', { type: 'error', duration: 4500 });
      }
    } finally {
      setAnalyzing(false);
      setAnalyzeStatus('');
    }
  };

  const handleScanLocalCourses = async () => {
    if (scanningCourses) return;
    if (scanPickerOpen && scannedCourses.length > 0) {
      setScanPickerOpen(false);
      return;
    }
    setScanningCourses(true);
    try {
      const [courses, materials, materialChunks, notes, folders] = await Promise.all([
        db.courses.toArray().catch(() => []),
        db.courseMaterials.toArray().catch(() => []),
        db.materialChunks.toArray().catch(() => []),
        db.notes.toArray().catch(() => []),
        db.folders.toArray().catch(() => []),
      ]);
      const scanned = scanLocalCoursesForSyllabus({ courses, materials, materialChunks, notes, folders });
      setScannedCourses(scanned);
      setScanPickerOpen(true);
      if (scanned.length === 0) {
        toast('Add a course first (or sync Canvas/Files) to scan courses locally.', { type: 'info' });
      }
    } finally {
      setScanningCourses(false);
    }
  };

  const handleSyncWorkspace = async () => {
    if (!activeSyllabus || syncingWorkspace) return;
    setSyncingWorkspace(true);
    try {
      const hasAssessments = Array.isArray(activeSyllabus.assessments) && activeSyllabus.assessments.length > 0;
      const hasWeights = Array.isArray(activeSyllabus.gradingWeights) && activeSyllabus.gradingWeights.length > 0;
      const res = await applySyllabusToWorkspace({
        syllabus: activeSyllabus,
        syncCalendar: hasAssessments,
        syncGrades: hasWeights,
      });
      setActiveSyllabus(res.syllabus);
      onChanged?.();
      toast(
        res.eventsAdded > 0
          ? `Synced ${res.syllabus.code} to Courses, Folder & ${res.eventsAdded} Calendar items!`
          : `Synced ${res.syllabus.code} to Courses & Notes Folder!`,
        { type: 'success' }
      );
    } catch (err) {
      toast(err.message || 'Sync failed', { type: 'error' });
    } finally {
      setSyncingWorkspace(false);
    }
  };

  const handleFetchAndExplain = async () => {
    if (!activeSyllabus || !activeTopic || fetchingSources || generatingLesson) return;
    const sylSnapshot = activeSyllabus;
    const topicSnapshot = activeTopic;
    const cKey = cacheKeyFor(sylSnapshot.id, topicSnapshot.slug);
    const jKey = `syl-learn:${sylSnapshot.id}:${topicSnapshot.slug}`;
    setFetchingSources(true);
    try {
      const res = await startAiJob({
        key: jKey,
        label: `Study Guide · ${topicSnapshot.title}`,
        meta: { type: 'syllabus-learn', syllabusId: sylSnapshot.id, slug: topicSnapshot.slug },
        runner: async ({ signal, setStatus }) => {
          setStatus('Verifying Sources…');
          const fetched = await fetchVerifiedTopicSources({
            syllabus: sylSnapshot,
            topic: topicSnapshot,
            signal,
          });
          const existing = (await getSyllabusTopicCache(cKey)) || {};
          const midMerged = {
            ...existing,
            sources: fetched.sources,
            rejectedCount: fetched.rejectedCount,
          };
          await putSyllabusTopicCache(cKey, sylSnapshot.id, midMerged);

          setStatus('Writing Guide…');
          const lessonMd = await generateTopicLesson({
            syllabus: sylSnapshot,
            topic: topicSnapshot,
            verifiedSources: fetched.sources,
            signal,
          });
          const finalMerged = {
            ...midMerged,
            lessonMd,
          };
          await putSyllabusTopicCache(cKey, sylSnapshot.id, finalMerged);

          let updatedSyllabus = null;
          if (topicSnapshot.masteryState === 'not_started') {
            updatedSyllabus = await updateSyllabusTopicState(sylSnapshot.id, topicSnapshot.slug, {
              masteryState: 'learned',
            });
          }
          return { merged: finalMerged, updatedSyllabus };
        },
      });
      setTopicCache(res.merged);
      if (res.updatedSyllabus) setActiveSyllabus(res.updatedSyllabus);
      toast('Verified sources & study guide ready!', { type: 'success' });
    } catch (err) {
      if (!err?.isCancelled) {
        toast(err.message || 'Could not fetch topic resources', { type: 'error' });
      }
    } finally {
      setFetchingSources(false);
      setGeneratingLesson(false);
    }
  };

  const handleSaveTopicNote = async () => {
    if (!activeSyllabus || !activeTopic) return;
    let syl = activeSyllabus;
    if (!syl.folderId) {
      const res = await applySyllabusToWorkspace({ syllabus: syl, syncCalendar: false, syncGrades: false });
      syl = res.syllabus;
      setActiveSyllabus(syl);
    }
    const sourcesMd = (topicCache?.sources || [])
      .map(s => `- [${s.index}] [${s.title}](${s.url})`)
      .join('\n');
    const body = [
      `## Practical Goal\n${activeTopic.practicalGoal || ''}`,
      topicCache?.lessonMd || '',
      sourcesMd ? `## Verified Sources\n${sourcesMd}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    const created = await createNote(
      syl.folderId ?? null,
      `${syl.code}: ${activeTopic.title}`,
      body,
      syl.name
    );
    onChanged?.();
    toast('Saved lesson to Notes!', { type: 'success' });
    onOpenNote?.(created, { id: syl.folderId, name: syl.code || syl.name });
  };

  const handleLoadMasteryGate = async () => {
    if (!activeSyllabus || !activeTopic || gateLoading) return;
    setGateLoading(true);
    setGateResult(null);
    try {
      const gate = await generateMasteryGate({
        syllabus: activeSyllabus,
        topic: activeTopic,
        practicalSummary: activeTopic.practicalSummary || '',
        verifiedSources: topicCache?.sources || [],
      });
      setGateData(gate);
      setGateAnswers({});
      await updateCacheRecord({ gateData: gate });
    } catch (err) {
      toast(err.message || 'Could not generate Mastery Gate', { type: 'error' });
    } finally {
      setGateLoading(false);
    }
  };

  const handleSubmitMasteryGate = async () => {
    if (!gateData || gateEvaluating) return;
    setGateEvaluating(true);
    try {
      const res = await evaluateMasteryGate({
        syllabus: activeSyllabus,
        topic: activeTopic,
        questions: gateData.questions,
        answers: gateAnswers,
        feynmanText,
        practicalSummary: activeTopic.practicalSummary || '',
      });
      setGateResult(res);
      const nextState = res.passed
        ? 'mastered'
        : activeTopic.masteryState === 'not_started'
          ? 'learned'
          : activeTopic.masteryState;
      const updated = await updateSyllabusTopicState(activeSyllabus.id, activeTopic.slug, {
        masteryState: nextState,
        masteryScore: res.totalScore,
      });
      if (updated) setActiveSyllabus(updated);
      onChanged?.();
      toast(
        res.passed
          ? `Topic Mastered (${res.totalScore}%)!`
          : `Score ${res.totalScore}% — review weak spots in Daily Review!`,
        { type: res.passed ? 'success' : 'info' }
      );
    } catch (err) {
      toast(err.message || 'Could not evaluate Mastery Gate', { type: 'error' });
    } finally {
      setGateEvaluating(false);
    }
  };

  // =====================================================================
  // VIEW 3: TOPIC WORKSPACE (Learn | Practical Lab | Mastery Gate)
  // =====================================================================
  if (activeSyllabus && activeTopic) {
    const mMeta = MASTERY_META[activeTopic.masteryState] || MASTERY_META.not_started;
    return (
      <div className="screen list-pad-bottom">
        <header className="navbar">
          <button
            type="button"
            className="navbar-btn navbar-back"
            onClick={() => setSelectedSlug(null)}
          >
            <ChevronLeft size={20} /> Roadmap
          </button>
          <span className="navbar-title">{activeSyllabus.code} · Wk {activeTopic.week}</span>
          <span className={`syllabus-state-pill tone-${mMeta.tone}`}>{mMeta.label}</span>
        </header>

        <div className="large-title" style={{ fontSize: 22, paddingBottom: 6 }}>
          {activeTopic.title}
        </div>

        <div className="hub-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={topicTab === 'learn'}
            className={`hub-tab-btn${topicTab === 'learn' ? ' active' : ''}`}
            onClick={() => setTopicTab('learn')}
          >
            <BookOpen size={13} /> Learn
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={topicTab === 'practical'}
            className={`hub-tab-btn${topicTab === 'practical' ? ' active' : ''}`}
            onClick={() => setTopicTab('practical')}
          >
            <Wrench size={13} /> Practical Lab
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={topicTab === 'mastery'}
            className={`hub-tab-btn${topicTab === 'mastery' ? ' active' : ''}`}
            onClick={() => setTopicTab('mastery')}
          >
            <Award size={13} /> Mastery Gate
          </button>
        </div>

        <div className="editor">
          {topicTab === 'learn' && (
            <>
              {(activeTopic.subtopics?.length > 0 || activeTopic.keyTerms?.length > 0) && (
                <div className="explanation-card">
                  {activeTopic.subtopics?.length > 0 && (
                    <>
                      <div className="settings-label" style={{ marginTop: 0 }}>
                        Written Syllabus Subtopics
                      </div>
                      <ul style={{ margin: '4px 0 0 18px', fontSize: 13.5, lineHeight: 1.5 }}>
                        {activeTopic.subtopics.map((sub, i) => (
                          <li key={i}>{sub}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {activeTopic.keyTerms?.length > 0 && (
                    <div
                      className="flex gap-6"
                      style={{ flexWrap: 'wrap', marginTop: activeTopic.subtopics?.length > 0 ? 10 : 0 }}
                    >
                      {activeTopic.keyTerms.map((term, i) => (
                        <span key={i} className="syl-concept-chip">
                          {term}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTopic.learningObjectives?.length > 0 && (
                <div className="explanation-card">
                  <div className="settings-label" style={{ marginTop: 0 }}>Learning Objectives</div>
                  <ul style={{ margin: '4px 0 0 18px', fontSize: 13.5, lineHeight: 1.5 }}>
                    {activeTopic.learningObjectives.map((obj, i) => (
                      <li key={i}>{obj}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex gap-8" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={fetchingSources || generatingLesson}
                  onClick={handleFetchAndExplain}
                >
                  {fetchingSources ? (
                    <>
                      <span className="spinner" style={{ width: 12, height: 12 }} /> Verifying Sources…
                    </>
                  ) : generatingLesson ? (
                    <>
                      <span className="spinner" style={{ width: 12, height: 12 }} /> Writing Guide…
                    </>
                  ) : (
                    <>
                      <Sparkles size={14} /> {topicCache?.lessonMd ? 'Refresh Sources & Guide' : 'Fetch & Explain Topic'}
                    </>
                  )}
                </button>
                {topicCache?.lessonMd && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={handleSaveTopicNote}>
                    <FilePlus2 size={14} /> Save to Notes
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setTopicTab('practical')}
                >
                  <Wrench size={14} /> Open Practical Lab
                </button>
              </div>

              {topicCache?.lessonMd && (
                <div className="explanation-card">
                  <MarkdownContent text={topicCache.lessonMd} sources={topicCache.sources || null} />
                </div>
              )}

              {topicCache?.sources?.length > 0 && (
                <div className="explanation-card">
                  <div className="flex items-center justify-between gap-8" style={{ marginBottom: 6 }}>
                    <span className="settings-label" style={{ margin: 0 }}>
                      Accuracy-Verified Sources ({topicCache.sources.length})
                    </span>
                    {topicCache.rejectedCount > 0 && (
                      <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                        Filtered {topicCache.rejectedCount} off-topic match{topicCache.rejectedCount === 1 ? '' : 'es'}
                      </span>
                    )}
                  </div>
                  <div className="chat-sources">
                    {topicCache.sources.map(src => (
                      <a
                        key={src.index}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="chat-source-link"
                      >
                        <span className={`source-kind-badge kind-${src.kind || 'web'}`}>
                          {src.kind.toUpperCase()}
                        </span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          [{src.index}] {src.title}
                        </span>
                        <ExternalLink size={11} style={{ flexShrink: 0 }} />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {topicTab === 'practical' && (
            <Suspense fallback={<div className="scan-indicator"><span className="spinner" /> Loading Practical Lab…</div>}>
              <PracticalLabView
                key={`${activeSyllabus.id}:${activeTopic.slug}`}
                syllabus={activeSyllabus}
                topic={activeTopic}
                verifiedSources={topicCache?.sources || []}
                cachedLabSpec={topicCache?.labSpec || null}
                cachedStudioSpec={topicCache?.studioSpec || null}
                onCacheUpdate={updateCacheRecord}
                onPracticed={async summaryText => {
                  const nextState =
                    activeTopic.masteryState === 'mastered' ? 'mastered' : 'practiced';
                  const updated = await updateSyllabusTopicState(activeSyllabus.id, activeTopic.slug, {
                    masteryState: nextState,
                    practicalDone: true,
                    practicalSummary: summaryText,
                  });
                  if (updated) setActiveSyllabus(updated);
                }}
              />
            </Suspense>
          )}

          {topicTab === 'mastery' && (
            <div className="explanation-card">
              <div className="flex items-center justify-between gap-8" style={{ marginBottom: 8 }}>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 750 }}>Applied Mastery Gate</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Connects your hands-on practical work with 3 scenario checks + Feynman explanation.
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={gateLoading}
                  onClick={handleLoadMasteryGate}
                >
                  <Brain size={14} /> {gateLoading ? 'Preparing…' : gateData ? 'New Check' : 'Start Check'}
                </button>
              </div>

              {activeTopic.practicalSummary && (
                <div className="settings-tip" style={{ marginBottom: 10 }}>
                  Connected Practical Work: <strong>{activeTopic.practicalSummary}</strong>
                </div>
              )}

              {gateData && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 8 }}>
                  {gateData.questions.map((q, qIdx) => (
                    <div key={qIdx} className="mastery-q-card">
                      <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 6 }}>
                        {qIdx + 1}. {q.question}
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        {q.choices.map((ch, cIdx) => {
                          const picked = gateAnswers[qIdx] === cIdx;
                          return (
                            <button
                              key={cIdx}
                              type="button"
                              className={`quiz-choice${picked ? ' selected' : ''}`}
                              style={{ textAlign: 'left', padding: '8px 10px' }}
                              onClick={() => setGateAnswers(prev => ({ ...prev, [qIdx]: cIdx }))}
                            >
                              {ch}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}

                  <div>
                    <div className="settings-label" style={{ marginBottom: 4 }}>
                      Feynman Check (In Your Own Words)
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 6 }}>
                      {gateData.feynmanPrompt}
                    </div>
                    <textarea
                      className="ai-input"
                      rows={4}
                      value={feynmanText}
                      onChange={e => setFeynmanText(e.target.value)}
                      placeholder="Explain how it works, why it matters, and a practical example…"
                    />
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={gateEvaluating}
                    onClick={handleSubmitMasteryGate}
                  >
                    <CheckCircle2 size={15} />{' '}
                    {gateEvaluating ? 'Evaluating Mastery…' : 'Submit & Verify Mastery'}
                  </button>
                </div>
              )}

              {gateResult && (
                <div className="practical-grade-card mt-12">
                  <div style={{ fontSize: 14, fontWeight: 800 }}>
                    Mastery Score: {gateResult.totalScore}% (Quiz {gateResult.mcqScore}% · Feynman{' '}
                    {gateResult.feynmanScore}%)
                  </div>
                  <div style={{ fontSize: 13, marginTop: 4 }}>{gateResult.feedback}</div>
                  {gateResult.flashcardsAdded > 0 && (
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                      Added {gateResult.flashcardsAdded} review card
                      {gateResult.flashcardsAdded === 1 ? '' : 's'} to Daily Review &amp; Learner Memory.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // =====================================================================
  // VIEW 2: FULL SEMESTER ROADMAP FOR SELECTED SYLLABUS
  // =====================================================================
  if (activeSyllabus) {
    const total = activeSyllabus.topics?.length || 0;
    const masteredCount = (activeSyllabus.topics || []).filter(
      t => t.masteryState === 'mastered'
    ).length;
    const pct = total > 0 ? Math.round((masteredCount / total) * 100) : 0;

    return (
      <div className="screen list-pad-bottom">
        <header className="navbar">
          <button
            type="button"
            className="navbar-btn navbar-back"
            onClick={() => setActiveSyllabus(null)}
          >
            <ChevronLeft size={20} /> Syllabi
          </button>
          <span className="navbar-title">{activeSyllabus.code}</span>
          <button
            type="button"
            className="navbar-btn"
            aria-label="Delete syllabus"
            onClick={async () => {
              const ok = await confirm({
                title: `Delete "${activeSyllabus.name}"?`,
                message: 'Removes this syllabus roadmap and cached topic guides.',
                confirmLabel: 'Delete',
                destructive: true,
              });
              if (!ok) return;
              await deleteSyllabus(activeSyllabus.id);
              setActiveSyllabus(null);
              refreshList();
              toast('Syllabus deleted');
            }}
          >
            <Trash2 size={17} />
          </button>
        </header>

        <div className="large-title" style={{ paddingBottom: 4 }}>
          {activeSyllabus.name}
        </div>
        {activeSyllabus.overview && (
          <div style={{ padding: '0 var(--gutter) 10px', fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
            {activeSyllabus.overview}
          </div>
        )}

        <div className="explanation-card" style={{ margin: '0 var(--gutter) 12px' }}>
          <div className="flex items-center justify-between gap-8">
            <span style={{ fontSize: 13.5, fontWeight: 750 }}>
              Mastery Progress: {masteredCount} / {total} ({pct}%)
            </span>
            <button
              type="button"
              className="row-action-chip active-chip"
              disabled={syncingWorkspace}
              onClick={handleSyncWorkspace}
            >
              <CalendarCheck size={12} />{' '}
              {syncingWorkspace ? 'Syncing…' : activeSyllabus.courseId ? 'Re-sync Course Folder' : 'Sync to Course & Folder'}
            </button>
          </div>
          <div className="syllabus-progress-track mt-8">
            <div className="syllabus-progress-fill" style={{ width: `${pct}%` }} />
          </div>
          {activeSyllabus.gradingWeights?.length > 0 && (
            <div className="flex gap-6 mt-8" style={{ flexWrap: 'wrap' }}>
              {activeSyllabus.gradingWeights.map((w, i) => (
                <span key={i} className="tag-pill">
                  {w.label} {w.weight}%
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="section-heading">Topics, Subtopics &amp; Practical Labs</div>
        <div className="list-group">
          {(activeSyllabus.topics || []).map(t => {
            const m = MASTERY_META[t.masteryState] || MASTERY_META.not_started;
            const labBadge = LAB_BADGE_LABELS[t.labType] || 'Practical Lab';
            const subs = Array.isArray(t.subtopics) ? t.subtopics : [];
            return (
              <button
                key={t.slug}
                type="button"
                className="list-item"
                onClick={() => {
                  setSelectedSlug(t.slug);
                  setTopicTab('learn');
                }}
              >
                <div className="syllabus-week-badge">W{t.week}</div>
                <div className="list-item-body">
                  <div className="list-item-title">
                    <span>{t.title}</span>
                    <span className={`syllabus-state-pill tone-${m.tone}`}>{m.short}</span>
                  </div>
                  <div className="list-item-subtitle">
                    <span>{t.module}</span>
                    <span className="syl-lab-badge">{labBadge}</span>
                    <span> · {t.practicalGoal}</span>
                  </div>
                  {subs.length > 0 && (
                    <div className="syl-subtopic-pills">
                      {subs.slice(0, 3).map((sub, idx) => (
                        <span key={idx} className="syl-subtopic-chip">
                          {sub}
                        </span>
                      ))}
                      {subs.length > 3 && (
                        <span className="syl-subtopic-chip is-more">+{subs.length - 3} more</span>
                      )}
                    </div>
                  )}
                </div>
                <ChevronRight size={17} className="list-item-chevron" />
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // =====================================================================
  // VIEW 1: SYLLABUS STUDIO HOME + ANALYZER WIZARD
  // =====================================================================
  return (
    <div className="screen list-pad-bottom-nav">
      <header className="navbar">
        <button type="button" className="navbar-btn navbar-back" onClick={onBack}>
          <ChevronLeft size={20} /> Back
        </button>
        <span className="navbar-title">AI Syllabus Studio</span>
        <button
          type="button"
          className="navbar-btn"
          aria-label="Analyze new syllabus"
          onClick={() => setCreating(c => !c)}
        >
          <Sparkles size={18} />
        </button>
      </header>

      <div className="large-title" style={{ paddingBottom: 6 }}>
        Syllabus Studio
      </div>
      <div style={{ padding: '0 var(--gutter) 12px', fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
        Upload your syllabus (PDF, DOCX, PPTX, photo, or text). AI extracts every written topic and subtopic, verifies open-source readings, and unlocks interactive simulators + mastery gates.
      </div>

      {(creating || syllabi.length === 0) && (
        <div className="explanation-card" style={{ margin: '0 var(--gutter) 14px' }}>
          <div className="settings-label" style={{ marginTop: 0 }}>
            Analyze Syllabus Topics &amp; Labs
          </div>
          <input
            className="input-field"
            placeholder="Course code or title (optional, e.g. CS 201)"
            value={courseHint}
            onChange={e => setCourseHint(e.target.value)}
          />
          <textarea
            className="ai-input mt-8"
            rows={5}
            placeholder="Paste your course outline, weekly topics, and subtopics — OR upload a file/photo below…"
            value={pastedText}
            onChange={e => setPastedText(e.target.value)}
          />

          <div className="flex gap-8 mt-10" style={{ flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={analyzing || !pastedText.trim()}
              onClick={() => handleAnalyzeSource({ text: pastedText })}
            >
              <Sparkles size={14} /> {analyzing ? 'Analyzing…' : 'Analyze Pasted Text'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={analyzing}
              onClick={() => fileRef.current?.click()}
            >
              <FileUp size={14} /> Upload PDF / DOCX / PPTX
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={analyzing}
              onClick={() => imgRef.current?.click()}
            >
              <Camera size={14} /> Scan Photo
            </button>
            <button
              type="button"
              className={`btn btn-sm ${scanPickerOpen ? 'btn-primary' : 'btn-secondary'}`}
              disabled={analyzing || scanningCourses}
              onClick={handleScanLocalCourses}
            >
              <BookOpen size={14} /> {scanningCourses ? 'Scanning…' : 'Scan My Courses'}
            </button>
          </div>

          {scanPickerOpen && (
            <div className="syl-scan-card mt-10">
              <div className="flex items-center justify-between gap-6">
                <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text)' }}>
                  Imported Courses in Notes by Bai
                </span>
                <button
                  type="button"
                  className="row-action-chip"
                  onClick={() => setScanPickerOpen(false)}
                >
                  Hide
                </button>
              </div>
              {scannedCourses.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  No active courses yet. Import from Canvas or add a course in Courses first.
                </div>
              ) : (
                scannedCourses.map(item => (
                  <div key={item.course.id} className="syl-scan-row">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="flex items-center gap-6" style={{ flexWrap: 'wrap' }}>
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            background: item.course.color || 'var(--accent)',
                            flexShrink: 0,
                          }}
                        />
                        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)' }}>
                          {item.course.code ? `${item.course.code} — ` : ''}
                          {item.course.nickname || item.course.name}
                        </span>
                        {item.syllabusDetected && (
                          <span className="syl-detected-badge">
                            <CheckCircle2 size={10} /> Syllabus detected
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                        {item.materialsCount} file{item.materialsCount === 1 ? '' : 's'} · {item.notesCount} note{item.notesCount === 1 ? '' : 's'}
                        {item.syllabusFileTitle ? ` · ${item.syllabusFileTitle}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={analyzing || item.totalSources === 0}
                      onClick={() =>
                        handleAnalyzeSource({
                          text: item.combinedText,
                          hintOverride: `${item.course.code || ''} ${item.course.name || ''}`.trim(),
                          existingCourseId: item.course.id,
                        })
                      }
                    >
                      {item.totalSources === 0 ? 'No files yet' : 'Generate'}
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {analyzeStatus && (
            <div className="scan-indicator mt-8" style={{ justifyContent: 'flex-start' }}>
              <span className="spinner" /> {analyzeStatus}
            </div>
          )}

          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.docx,.pptx,.ppt,.md,.txt"
            style={{ display: 'none' }}
            onChange={e => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) handleAnalyzeSource({ file: f });
            }}
          />
          <input
            ref={imgRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={e => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) handleAnalyzeSource({ imageFile: f });
            }}
          />
        </div>
      )}

      {syllabi.length > 0 && (
        <>
          <div className="home-section-row">
            <div className="section-heading" style={{ padding: 0 }}>Your Syllabi</div>
            <button
              type="button"
              className="row-action-chip active-chip"
              onClick={() => setCreating(c => !c)}
            >
              <Sparkles size={11} /> {creating ? 'Hide Form' : 'Analyze New'}
            </button>
          </div>
          <div className="list-group">
            {syllabi.map(s => {
              const total = s.topics?.length || 0;
              const mastered = (s.topics || []).filter(t => t.masteryState === 'mastered').length;
              return (
                <button
                  key={s.id}
                  type="button"
                  className="list-item"
                  onClick={() => setActiveSyllabus(s)}
                >
                  <span className="list-item-icon tone-indigo">
                    <BookOpen size={17} />
                  </span>
                  <div className="list-item-body">
                    <div className="list-item-title">
                      <span>{s.code ? `${s.code} — ${s.name}` : s.name}</span>
                    </div>
                    <div className="list-item-subtitle">
                      {total} topics · {mastered} mastered
                    </div>
                  </div>
                  <ChevronRight size={17} className="list-item-chevron" />
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
