/**
 * InteractiveTopicStudio — Native React Tier 3 Hands-On Topic Studio.
 * Zero broken iframes or generic slop: every topic gets 3 interactive workflows
 * directly tailored to its written subtopics & Practical Goal:
 *  1. Trace & Inspect — clickable node/stage flow + Failure Simulation toggle
 *  2. Hands-On Match Lab — pair concepts/pins/steps & validate pin-by-pin
 *  3. Troubleshoot — diagnostic scenarios with live feedback & hints
 */
import { useState, useMemo } from 'react';
import {
  Activity,
  GitBranch,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RotateCw,
  Lightbulb,
  Wrench,
  Layers,
} from 'lucide-react';

function deterministicShuffle(arr, seedStr = '') {
  const copy = [...arr];
  let seed = 0;
  for (let i = 0; i < seedStr.length; i++) seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0;
  for (let i = copy.length - 1; i > 0; i--) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export default function InteractiveTopicStudio({ studioSpec, topicTitle = '' }) {
  const [subTab, setSubTab] = useState('trace'); // trace | match | debug
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [simulateFailure, setSimulateFailure] = useState(false);

  // Match Lab state
  const [selectedLeftIdx, setSelectedLeftIdx] = useState(null);
  const [pairings, setPairings] = useState({}); // leftIdx -> rightText
  const [matchChecked, setMatchChecked] = useState(false);

  // Troubleshoot state
  const [pickedOpts, setPickedOpts] = useState({}); // scenIdx -> optIdx
  const [shownHints, setShownHints] = useState({});

  const steps = Array.isArray(studioSpec?.flowSteps) ? studioSpec.flowSteps : [];
  const pairs = Array.isArray(studioSpec?.matchActivity?.pairs) ? studioSpec.matchActivity.pairs : [];
  const scenarios = Array.isArray(studioSpec?.scenarios) ? studioSpec.scenarios : [];

  const shuffledRights = useMemo(
    () => deterministicShuffle(pairs.map(p => p.right), `${topicTitle}:${studioSpec?.title || ''}`),
    [pairs, topicTitle, studioSpec?.title]
  );

  const safeStepIdx = Math.min(activeStepIdx, Math.max(0, steps.length - 1));
  const currentStep = steps[safeStepIdx] || null;

  const correctMatchesCount = useMemo(
    () =>
      pairs.reduce((acc, p, idx) => (pairings[idx] && pairings[idx] === p.right ? acc + 1 : acc), 0),
    [pairs, pairings]
  );

  const solvedScenariosCount = useMemo(
    () =>
      scenarios.reduce((acc, sc, sIdx) => {
        const picked = pickedOpts[sIdx];
        if (picked != null && sc.options?.[picked]?.correct) return acc + 1;
        return acc;
      }, 0),
    [scenarios, pickedOpts]
  );

  const handleRightPick = rightText => {
    setMatchChecked(false);
    if (selectedLeftIdx === null) return;
    setPairings(prev => ({ ...prev, [selectedLeftIdx]: rightText }));
    const nextUnpaired = pairs.findIndex((_, idx) => idx !== selectedLeftIdx && !pairings[idx]);
    setSelectedLeftIdx(nextUnpaired !== -1 ? nextUnpaired : null);
  };

  return (
    <div className="studio-wrap mt-10">
      <div className="studio-head">
        <div style={{ fontSize: 14.5, fontWeight: 750 }}>{studioSpec?.title || `${topicTitle} Lab`}</div>
        {studioSpec?.summary && (
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
            {studioSpec.summary}
          </div>
        )}
      </div>

      <div className="studio-tabs mt-8" role="tablist">
        {steps.length > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'trace'}
            className={`studio-tab-btn${subTab === 'trace' ? ' active' : ''}`}
            onClick={() => setSubTab('trace')}
          >
            <GitBranch size={13} /> Trace ({steps.length})
          </button>
        )}
        {pairs.length > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'match'}
            className={`studio-tab-btn${subTab === 'match' ? ' active' : ''}`}
            onClick={() => setSubTab('match')}
          >
            <Layers size={13} /> Build &amp; Match ({pairs.length})
          </button>
        )}
        {scenarios.length > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'debug'}
            className={`studio-tab-btn${subTab === 'debug' ? ' active' : ''}`}
            onClick={() => setSubTab('debug')}
          >
            <Wrench size={13} /> Troubleshoot ({solvedScenariosCount}/{scenarios.length})
          </button>
        )}
      </div>

      {/* Mode 1: Interactive Trace & Inspect + Simulate Failure */}
      {subTab === 'trace' && currentStep && (
        <div className="mt-10">
          {studioSpec.flowTitle && (
            <div className="settings-label" style={{ margin: '0 0 6px' }}>
              {studioSpec.flowTitle} — Tap any node to inspect
            </div>
          )}
          <div className="studio-node-list">
            {steps.map((st, idx) => {
              const isAct = idx === safeStepIdx;
              const isFailed = isAct && simulateFailure;
              return (
                <button
                  key={st.id || idx}
                  type="button"
                  className={`studio-node${isAct ? ' is-active' : ''}${isFailed ? ' is-failed' : ''}`}
                  onClick={() => {
                    setActiveStepIdx(idx);
                    setSimulateFailure(false);
                  }}
                >
                  <span className="studio-node-num">{idx + 1}</span>
                  <span className="studio-node-main">
                    <span className="studio-node-title">{st.label}</span>
                    {st.badge && <span className="studio-node-badge">{st.badge}</span>}
                  </span>
                </button>
              );
            })}
          </div>

          <div className={`studio-inspector mt-10${simulateFailure ? ' is-failed' : ''}`}>
            <div className="flex items-center justify-between gap-8" style={{ flexWrap: 'wrap' }}>
              <div style={{ fontSize: 13.5, fontWeight: 750 }}>
                {currentStep.badge ? `${currentStep.badge}: ` : ''}
                {currentStep.label}
              </div>
              {currentStep.failureEffect && (
                <button
                  type="button"
                  className={`row-action-chip${simulateFailure ? ' active-chip' : ''}`}
                  onClick={() => setSimulateFailure(f => !f)}
                >
                  <AlertTriangle size={12} />{' '}
                  {simulateFailure ? 'Reset Normal State' : 'Simulate Failure'}
                </button>
              )}
            </div>

            {simulateFailure && currentStep.failureEffect ? (
              <div className="studio-failure-box mt-8">
                <div style={{ fontSize: 11.5, fontWeight: 800, textTransform: 'uppercase' }}>
                  <Activity size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  Impact When This Fails
                </div>
                <div style={{ fontSize: 13, marginTop: 4, lineHeight: 1.45 }}>
                  {currentStep.failureEffect}
                </div>
              </div>
            ) : (
              <>
                <div style={{ fontSize: 13, marginTop: 6, lineHeight: 1.45 }}>
                  {currentStep.role}
                </div>
                {currentStep.example && (
                  <div className="settings-tip mt-8" style={{ margin: '8px 0 0' }}>
                    <strong>Example:</strong> {currentStep.example}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Mode 2: Hands-On Build & Match */}
      {subTab === 'match' && pairs.length > 0 && (
        <div className="mt-10">
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 8 }}>
            {studioSpec.matchActivity?.prompt || 'Tap an item on the left, then tap its matching counterpart on the right.'}
          </div>
          <div className="studio-match-grid">
            <div className="studio-match-col">
              {pairs.map((p, idx) => {
                const assigned = pairings[idx];
                const isSel = selectedLeftIdx === idx;
                const isRight = matchChecked && assigned === p.right;
                const isWrong = matchChecked && assigned && assigned !== p.right;
                return (
                  <button
                    key={idx}
                    type="button"
                    className={`studio-match-btn${isSel ? ' is-selected' : ''}${assigned ? ' is-paired' : ''}${isRight ? ' is-correct' : ''}${isWrong ? ' is-wrong' : ''}`}
                    onClick={() => setSelectedLeftIdx(isSel ? null : idx)}
                  >
                    <div style={{ fontWeight: 700, fontSize: 12.5 }}>{p.left}</div>
                    {assigned && (
                      <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 3 }}>
                        → {assigned}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="studio-match-col">
              {shuffledRights.map((rt, rIdx) => {
                const used = Object.values(pairings).includes(rt);
                return (
                  <button
                    key={rIdx}
                    type="button"
                    className={`studio-match-btn target${used ? ' is-paired' : ''}`}
                    disabled={selectedLeftIdx === null}
                    onClick={() => handleRightPick(rt)}
                  >
                    <div style={{ fontSize: 12.5 }}>{rt}</div>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex items-center justify-between gap-8 mt-10" style={{ flexWrap: 'wrap' }}>
            <div className="flex gap-8">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={Object.keys(pairings).length === 0}
                onClick={() => setMatchChecked(true)}
              >
                <CheckCircle2 size={13} /> Check My Build
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setPairings({});
                  setSelectedLeftIdx(0);
                  setMatchChecked(false);
                }}
              >
                <RotateCw size={13} /> Reset
              </button>
            </div>
            {matchChecked && (
              <span
                style={{
                  fontSize: 12.5,
                  fontWeight: 800,
                  color: correctMatchesCount === pairs.length ? 'var(--ok)' : 'var(--accent-ink, var(--accent))',
                }}
              >
                Score: {correctMatchesCount} / {pairs.length} matched
              </span>
            )}
          </div>
        </div>
      )}

      {/* Mode 3: Diagnostic Troubleshoot Lab */}
      {subTab === 'debug' && scenarios.length > 0 && (
        <div className="mt-10" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {scenarios.map((sc, sIdx) => {
            const pickedIdx = pickedOpts[sIdx];
            const pickedOpt = pickedIdx != null ? sc.options?.[pickedIdx] : null;
            return (
              <div key={sIdx} className="studio-scenario-card">
                <div className="flex items-center justify-between gap-8" style={{ flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11.5, fontWeight: 800, color: 'var(--text-secondary)' }}>
                    Case {sIdx + 1}
                  </span>
                  {sc.symptomBadge && <span className="studio-symptom-pill">{sc.symptomBadge}</span>}
                </div>
                <div style={{ fontSize: 13.5, fontWeight: 650, marginTop: 6, lineHeight: 1.45 }}>
                  {sc.situation}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                  {(sc.options || []).map((opt, oIdx) => {
                    const isPicked = pickedIdx === oIdx;
                    const toneCls = isPicked ? (opt.correct ? ' is-correct' : ' is-wrong') : '';
                    return (
                      <button
                        key={oIdx}
                        type="button"
                        className={`studio-opt-btn${toneCls}`}
                        onClick={() => setPickedOpts(prev => ({ ...prev, [sIdx]: oIdx }))}
                      >
                        <span style={{ flex: 1 }}>{opt.label}</span>
                        {isPicked &&
                          (opt.correct ? (
                            <CheckCircle2 size={15} style={{ color: 'var(--ok)', flexShrink: 0 }} />
                          ) : (
                            <XCircle size={15} style={{ color: '#ef4444', flexShrink: 0 }} />
                          ))}
                      </button>
                    );
                  })}
                </div>
                {pickedOpt && (
                  <div
                    className="settings-tip mt-8"
                    style={{
                      margin: '8px 0 0',
                      borderLeft: `3px solid ${pickedOpt.correct ? 'var(--ok)' : '#ef4444'}`,
                      paddingLeft: 8,
                    }}
                  >
                    <strong>{pickedOpt.correct ? 'Solved: ' : 'Try another fix: '}</strong>
                    {pickedOpt.feedback}
                  </div>
                )}
                {sc.hint && (
                  <div className="mt-6">
                    <button
                      type="button"
                      className="row-action-chip"
                      onClick={() => setShownHints(prev => ({ ...prev, [sIdx]: !prev[sIdx] }))}
                    >
                      <Lightbulb size={11} /> {shownHints[sIdx] ? 'Hide Hint' : 'Hint'}
                    </button>
                    {shownHints[sIdx] && (
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                        {sc.hint}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
