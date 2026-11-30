/**
 * CampusMemoSheet — Scan an official HNU / College Facebook memo (photo, PDF, or text)
 * with AI (or offline fallback), preview/adjust scope & advisory type, apply to calendar/alarms,
 * and optionally 1-tap Broadcast to all classmates via GitHub `campus-alerts.json`.
 */
import { useState, useRef } from 'react';
import { X, Sparkles, Camera, FileUp, Send, CheckCircle2, Radio } from 'lucide-react';
import {
  CAMPUS_DEPTS,
  ADVISORY_TYPES,
  parseCampusMemoWithAI,
  saveLocalCampusAlert,
  publishCampusAlertToGitHub,
} from '../../lib/campusAlerts';
import { getGithubConfig } from '../../lib/githubSync';
import { syncDeadlineNotifications, notifyNewCampusAlert } from '../../lib/notifications';
import { useDialog } from '../ui/DialogProvider';

export default function CampusMemoSheet({
  initialFile = null,
  initialText = '',
  courses = [],
  onClose,
  onApplied,
}) {
  const { toast } = useDialog();
  const [pastedText, setPastedText] = useState(initialText || '');
  const [pickedFiles, setPickedFiles] = useState(() => (initialFile ? [initialFile] : []));
  const [scanning, setScanning] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [draft, setDraft] = useState(null);

  const fileInputRef = useRef(null);
  const ghToken = getGithubConfig()?.token || '';

  const handleScan = async (overrideFiles = null) => {
    const filesToScan = Array.isArray(overrideFiles) ? overrideFiles : pickedFiles;
    if (filesToScan.length === 0 && !pastedText.trim()) {
      toast('Paste a Facebook memo post or upload memo photos/PDF first.', { type: 'info' });
      return;
    }
    setScanning(true);
    try {
      const parsed = await parseCampusMemoWithAI({
        files: filesToScan,
        pastedText,
      });
      setDraft(parsed);
      toast('Memo parsed! Review details below.', { type: 'success' });
    } catch (err) {
      toast(err.message || 'Could not parse memo', { type: 'error' });
    } finally {
      setScanning(false);
    }
  };

  const handleApplyLocal = async () => {
    if (!draft || publishing) return;
    setPublishing(true);
    try {
      const saved = await saveLocalCampusAlert(draft);
      await syncDeadlineNotifications().catch(() => {});
      await notifyNewCampusAlert(saved).catch(() => {});
      toast('Applied to Calendar & Class Alarms!', { type: 'success' });
      onApplied?.(saved);
      onClose?.();
    } catch (err) {
      toast(err.message || 'Failed to save advisory', { type: 'error' });
    } finally {
      setPublishing(false);
    }
  };

  const handleBroadcastGitHub = async () => {
    if (!draft || publishing) return;
    setPublishing(true);
    try {
      const res = await publishCampusAlertToGitHub(draft, { token: ghToken });
      await syncDeadlineNotifications().catch(() => {});
      toast('Broadcast live! Classmates will auto-sync this advisory.', { type: 'success' });
      onApplied?.(res.alert);
      onClose?.();
    } catch (err) {
      toast(err.message || 'Broadcast failed', { type: 'error' });
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Campus Memo Scanner">
      <div className="modal-sheet" style={{ maxHeight: '90vh', overflowY: 'auto' }}>
        <div className="modal-sheet-head">
          <span style={{ fontSize: 16, fontWeight: 800 }}>Campus / Dept FB Memo Scanner</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 10 }}>
          Share a memo photo/post directly from Facebook or upload it here. Automatically marks Calendar and mutes suspended class alarms.
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,.pdf,.docx,.txt"
          multiple
          style={{ display: 'none' }}
          onChange={e => {
            const chosen = Array.from(e.target.files || []);
            e.target.value = '';
            if (chosen.length > 0) {
              const seen = new Set(pickedFiles.map(f => `${f.name}:${f.size}`));
              const merged = [...pickedFiles];
              for (const f of chosen) {
                const key = `${f.name}:${f.size}`;
                if (!seen.has(key) && merged.length < 5) {
                  seen.add(key);
                  merged.push(f);
                }
              }
              setPickedFiles(merged);
              handleScan(merged);
            }
          }}
        />

        <div className="flex gap-8" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={scanning}
            onClick={() => fileInputRef.current?.click()}
          >
            <Camera size={14} />{' '}
            {pickedFiles.length > 0
              ? `Add Photos / Files (${pickedFiles.length}/5)`
              : 'Pick Memo Photos / PDF (up to 5)'}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={scanning || (pickedFiles.length === 0 && !pastedText.trim())}
            onClick={() => handleScan()}
          >
            <Sparkles size={14} /> {scanning ? 'Reading Memo…' : 'Scan Memo with AI'}
          </button>
        </div>

        {pickedFiles.length > 0 && (
          <div className="flex gap-6 mt-8" style={{ flexWrap: 'wrap' }}>
            {pickedFiles.map((f, idx) => (
              <span
                key={`${f.name}-${f.size}-${idx}`}
                className="row-action-chip active-chip"
                style={{ fontSize: 11.5 }}
              >
                {f.name}
                <button
                  type="button"
                  aria-label={`Remove ${f.name}`}
                  style={{ background: 'none', border: 'none', color: 'inherit', padding: '0 0 0 4px', cursor: 'pointer', fontWeight: 800 }}
                  onClick={() => setPickedFiles(prev => prev.filter((_, i) => i !== idx))}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}

        <textarea
          className="ai-input mt-8"
          rows={3}
          value={pastedText}
          onChange={e => setPastedText(e.target.value)}
          placeholder="Or paste Facebook announcement text (e.g. 'HNU Advisory: Afternoon classes suspended today starting 1:00 PM' or 'COECS classes shifted to online')…"
          disabled={scanning}
        />

        {draft && (
          <div className="explanation-card mt-12">
            <div className="settings-label" style={{ marginTop: 0 }}>
              Detected Advisory (Editable)
            </div>
            <input
              className="input-field"
              value={draft.title}
              onChange={e => setDraft(d => ({ ...d, title: e.target.value }))}
              placeholder="Advisory headline"
            />
            <div className="flex gap-8 mt-8" style={{ flexWrap: 'wrap' }}>
              <label style={{ flex: '1 1 150px', fontSize: 11.5, color: 'var(--text-secondary)' }}>
                Advisory Type
                <select
                  className="input-field mt-4"
                  value={draft.type}
                  onChange={e => setDraft(d => ({ ...d, type: e.target.value }))}
                >
                  {ADVISORY_TYPES.map(t => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ flex: '1 1 150px', fontSize: 11.5, color: 'var(--text-secondary)' }}>
                Scope (Who Is Affected)
                <select
                  className="input-field mt-4"
                  value={draft.scope}
                  onChange={e => setDraft(d => ({ ...d, scope: e.target.value }))}
                >
                  <option value="ALL">All University (HNU)</option>
                  {CAMPUS_DEPTS.filter(x => x.code !== 'ALL').map(dep => (
                    <option key={dep.code} value={dep.code}>
                      {dep.label}
                    </option>
                  ))}
                  {draft.scope &&
                    draft.scope !== 'ALL' &&
                    !CAMPUS_DEPTS.some(x => x.code === draft.scope) &&
                    !(courses || []).some(c => String(c?.code || '').toUpperCase() === draft.scope) && (
                      <option value={draft.scope}>Custom: {draft.scope}</option>
                    )}
                  {(courses || [])
                    .filter(c => c?.code)
                    .slice(0, 8)
                    .map(c => (
                      <option key={c.id} value={String(c.code).toUpperCase()}>
                        Course Only: {c.code}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <div className="mt-6">
              <input
                type="text"
                className="input-field"
                style={{ fontSize: 12, padding: '5px 8px' }}
                value={draft.scope || ''}
                onChange={e => setDraft(d => ({ ...d, scope: e.target.value.toUpperCase() }))}
                placeholder="Optional custom scope / program tag (e.g. COECS, BSCS, BSN)"
              />
            </div>

            <div className="flex gap-8 mt-8" style={{ flexWrap: 'wrap' }}>
              <label style={{ flex: '1 1 115px', fontSize: 11.5, color: 'var(--text-secondary)' }}>
                Start Date
                <input
                  type="date"
                  className="input-field mt-4"
                  value={draft.date}
                  onChange={e => setDraft(d => ({ ...d, date: e.target.value }))}
                />
              </label>
              <label style={{ flex: '1 1 115px', fontSize: 11.5, color: 'var(--text-secondary)' }}>
                End Date
                <input
                  type="date"
                  className="input-field mt-4"
                  value={draft.endDate || draft.date}
                  onChange={e => setDraft(d => ({ ...d, endDate: e.target.value }))}
                />
              </label>
              {draft.type === 'partial_suspension' && (
                <label style={{ flex: '1 1 100px', fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  Suspends From
                  <input
                    type="time"
                    className="input-field mt-4"
                    value={draft.afterTime || '13:00'}
                    onChange={e => setDraft(d => ({ ...d, afterTime: e.target.value }))}
                  />
                </label>
              )}
            </div>

            <textarea
              className="ai-input mt-8"
              rows={2}
              value={draft.summary}
              onChange={e => setDraft(d => ({ ...d, summary: e.target.value }))}
              placeholder="Summary shown on Home & Calendar…"
            />

            <div className="flex gap-8 mt-10" style={{ flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={publishing}
                onClick={handleApplyLocal}
              >
                <CheckCircle2 size={14} /> Apply to My Phone
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={publishing || !ghToken}
                onClick={handleBroadcastGitHub}
                title={ghToken ? 'Publishes directly to campus-alerts.json for all classmates' : 'Add your GitHub token in Settings to enable class broadcast'}
              >
                {ghToken ? <Radio size={14} /> : <Send size={14} />}{' '}
                {publishing
                  ? 'Broadcasting…'
                  : ghToken
                    ? 'Broadcast to All Classmates'
                    : 'Broadcast (Needs GH Token)'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
