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
  const [pickedFile, setPickedFile] = useState(initialFile || null);
  const [scanning, setScanning] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [draft, setDraft] = useState(null);

  const fileInputRef = useRef(null);
  const ghToken = getGithubConfig()?.token || '';

  const handleScan = async (overrideFile = null) => {
    const f = overrideFile || pickedFile;
    if (!f && !pastedText.trim()) {
      toast('Paste a Facebook memo post or upload a memo photo/PDF first.', { type: 'info' });
      return;
    }
    setScanning(true);
    try {
      const parsed = await parseCampusMemoWithAI({
        file: f,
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
          style={{ display: 'none' }}
          onChange={e => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) {
              setPickedFile(f);
              handleScan(f);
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
            <Camera size={14} /> {pickedFile ? `File: ${pickedFile.name}` : 'Pick Memo Photo / PDF'}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={scanning || (!pickedFile && !pastedText.trim())}
            onClick={() => handleScan()}
          >
            <Sparkles size={14} /> {scanning ? 'Reading Memo…' : 'Scan Memo with AI'}
          </button>
        </div>

        <textarea
          className="ai-input mt-8"
          rows={3}
          value={pastedText}
          onChange={e => setPastedText(e.target.value)}
          placeholder="Or paste Facebook announcement text (e.g. 'HNU Advisory: Afternoon classes suspended today starting 1:00 PM' or 'CCS classes shifted to online')…"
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
