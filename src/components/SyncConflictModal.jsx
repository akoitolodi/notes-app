/**
 * SyncConflictModal — Side-by-side / inline line-diff resolver shown when BaiDrop LAN Sync
 * detects a note edited on both PC and Phone since the last sync.
 */
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X, GitMerge, Smartphone, Monitor } from 'lucide-react';
import { applyConflictResolution, computeLineDiff } from '../lib/syncConflict';

function fmtTime(ts) {
  if (!ts) return 'Unknown time';
  try {
    return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Unknown time';
  }
}

export default function SyncConflictModal({ conflicts = [], onResolvedAll, onClose }) {
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);

  if (!conflicts || conflicts.length === 0) return null;
  const current = conflicts[index];
  if (!current) return null;

  const { rows, stats } = current.diff || computeLineDiff(current.localNote?.body, current.remoteNote?.body);

  const handlePick = async choice => {
    setBusy(true);
    try {
      await applyConflictResolution(current, choice);
      if (index + 1 < conflicts.length) {
        setIndex(index + 1);
      } else {
        onResolvedAll?.(conflicts.length);
      }
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="sheet-backdrop"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(0,0,0,0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        className="list-group"
        style={{
          width: '100%',
          maxWidth: 580,
          maxHeight: '86vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          padding: 16,
          background: 'var(--bg-elevated, var(--bg, #18181b))',
          borderRadius: 16,
        }}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-8">
          <div>
            <div style={{ fontWeight: 700, fontSize: 15 }}>
              Sync Conflict ({index + 1} of {conflicts.length})
            </div>
            <div className="settings-tip" style={{ margin: '2px 0 0' }}>
              <strong>{current.localNote?.title || 'Untitled'}</strong> · {current.folderName || 'General'}
            </div>
          </div>
          <button type="button" className="row-icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="flex gap-8 mt-8" style={{ flexWrap: 'wrap', fontSize: 12, opacity: 0.85 }}>
          <span>This device: {fmtTime(current.localNote?.updatedAt)} (+{stats.localOnly} lines)</span>
          <span>·</span>
          <span>Other device: {fmtTime(current.remoteNote?.updatedAt)} (+{stats.remoteOnly} lines)</span>
        </div>

        <div
          style={{
            marginTop: 10,
            flex: 1,
            overflowY: 'auto',
            borderRadius: 10,
            border: '1px solid var(--border, rgba(128,128,128,0.25))',
            fontFamily: 'var(--font-mono, monospace)',
            fontSize: 12,
            lineHeight: 1.45,
          }}
        >
          {rows.map((row, i) => {
            const bg =
              row.type === 'local'
                ? 'rgba(34, 197, 94, 0.14)'
                : row.type === 'remote'
                  ? 'rgba(59, 130, 246, 0.16)'
                  : 'transparent';
            const prefix = row.type === 'local' ? 'THIS ' : row.type === 'remote' ? 'OTHER' : '     ';
            return (
              <div
                key={i}
                style={{
                  display: 'flex',
                  gap: 8,
                  padding: '2px 8px',
                  background: bg,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                <span style={{ opacity: 0.65, userSelect: 'none', flexShrink: 0 }}>{prefix}</span>
                <span>{row.text || ' '}</span>
              </div>
            );
          })}
        </div>

        <div className="flex gap-8 mt-12" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm flex-1"
            disabled={busy}
            onClick={() => handlePick('local')}
          >
            <Smartphone size={14} /> Keep This Device
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm flex-1"
            disabled={busy}
            onClick={() => handlePick('merge')}
          >
            <GitMerge size={14} /> Merge Both
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm flex-1"
            disabled={busy}
            onClick={() => handlePick('remote')}
          >
            <Monitor size={14} /> Keep Other Device
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
