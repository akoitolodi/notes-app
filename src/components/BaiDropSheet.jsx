/**
 * BaiDropSheet — Zero-Cloud Offline Share Sheet for a single Note.
 *
 * Lets classmates share any unlocked note (plus its Flashcards & Quiz!) 100% offline:
 * - Download portable `.bai.json` file (send via Bluetooth / Nearby Share / Messenger)
 * - Copy compact `BAIDROP1:...` Share Code to paste in Settings → BaiDrop Import
 */
import { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Share2, Download, Copy, X, ShieldCheck, QrCode, CloudUpload } from 'lucide-react';
import {
  buildNoteBaiBundle,
  encodeBaiShareCode,
  downloadBaiFile,
  shareBaiFile,
} from '../lib/baiDrop';
import { generateQrSvg } from '../lib/qrSvg';
import { isGithubConfigured, publishBaiDropGist } from '../lib/githubSync';
import { useDialog } from './ui/DialogProvider';

export default function BaiDropSheet({ open, onClose, note, folderName = 'Shared' }) {
  const { toast } = useDialog();
  const [gistShare, setGistShare] = useState(null);
  const [publishingGist, setPublishingGist] = useState(false);

  useEffect(() => {
    setGistShare(null);
    setPublishingGist(false);
  }, [open, note?.id]);

  const bundle = useMemo(() => (open && note ? buildNoteBaiBundle(note, folderName) : null), [
    open,
    note,
    folderName,
  ]);

  const shareCode = useMemo(() => {
    if (!bundle) return '';
    try {
      return encodeBaiShareCode(bundle);
    } catch {
      return '';
    }
  }, [bundle]);

  const activeQrPayload = gistShare?.code || (shareCode && shareCode.length <= 1100 ? shareCode : '');

  const qrSvg = useMemo(() => {
    if (!activeQrPayload) return '';
    try {
      return generateQrSvg(activeQrPayload, { pixelSize: 196 });
    } catch {
      return '';
    }
  }, [activeQrPayload]);

  if (!open || !bundle) return null;

  const githubReady = isGithubConfigured();

  const handleCopyCode = async () => {
    const textToCopy = gistShare?.code || shareCode;
    try {
      await navigator.clipboard.writeText(textToCopy);
      toast(
        gistShare?.code
          ? 'Short Gist code (BAIGIST:) copied! Classmates can paste in Settings → BaiDrop Import.'
          : 'BaiDrop Share Code copied! Paste in Settings → BaiDrop Import.',
        { type: 'success' }
      );
    } catch {
      toast('Could not access clipboard — use Download .bai.json instead', { type: 'error' });
    }
  };

  const handlePublishGistQr = async () => {
    if (publishingGist) return;
    setPublishingGist(true);
    try {
      const res = await publishBaiDropGist(bundle);
      setGistShare(res);
      toast('Gist QR short-link created! Scan or copy BAIGIST code.', { type: 'success' });
    } catch (err) {
      toast(err.message || 'Could not create Gist QR link', { type: 'error' });
    } finally {
      setPublishingGist(false);
    }
  };

  const handleDownload = () => {
    downloadBaiFile(bundle);
    toast('Downloaded portable .bai.json bundle!', { type: 'success' });
  };

  const handleQuickShare = async () => {
    try {
      const outcome = await shareBaiFile(bundle);
      if (outcome === 'shared') {
        toast('Opened system Share Sheet — pick Quick Share / Nearby Share or Messenger!', { type: 'success' });
      } else if (outcome === 'downloaded') {
        toast('Downloaded .bai.json bundle to send to your classmate!', { type: 'success' });
      }
    } catch (err) {
      toast(err?.message || 'Could not open Share Sheet', { type: 'error' });
    }
  };

  return createPortal(
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet-panel" onClick={e => e.stopPropagation()}>
        <div className="sheet-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Share2 size={18} color="var(--accent-ink)" />
            <span className="sheet-title">BaiDrop Share</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close BaiDrop">
            <X size={18} />
          </button>
        </div>

        <p className="settings-help" style={{ marginTop: 0 }}>
          Share <strong>{bundle.note.title}</strong> ({bundle.note.flashcards.length} cards, {bundle.note.quiz.length}{' '}
          quiz items) offline via file/code, or generate a scannable GitHub Gist QR short-link.
        </p>

        {qrSvg ? (
          <div className="baidrop-qr-box">
            <div
              className="baidrop-qr-svg"
              aria-label="BaiDrop QR Code"
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
            <div className="settings-help" style={{ marginTop: 6, textAlign: 'center' }}>
              <QrCode size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
              {gistShare ? (
                <>
                  Short Gist QR: <code>{gistShare.code}</code> (works for classmates with zero login!)
                </>
              ) : (
                <>
                  Scan offline to copy <code>BAIDROP1:</code> code directly!
                </>
              )}
            </div>
          </div>
        ) : shareCode ? (
          <div className="settings-help" style={{ marginBottom: 8 }}>
            Note bundle is {shareCode.length} chars (beyond 1,100-char offline QR cap) — generate a Gist QR Short-Link below or export <code>.bai.json</code>.
          </div>
        ) : null}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
          <button type="button" className="btn btn-primary w-full" onClick={handleQuickShare}>
            <Share2 size={16} /> Share via Quick Share / Apps (.bai.json)
          </button>
          {!gistShare && (
            <button
              type="button"
              className="btn btn-secondary w-full"
              disabled={publishingGist || !githubReady}
              onClick={handlePublishGistQr}
            >
              <CloudUpload size={16} />{' '}
              {publishingGist
                ? 'Creating Short Gist QR…'
                : githubReady
                  ? 'Generate Gist QR Short-Link'
                  : 'Add GitHub Token in Settings for Large-Note QR'}
            </button>
          )}
          <button type="button" className="btn btn-secondary w-full" onClick={handleDownload}>
            <Download size={16} /> Export Portable .bai.json File
          </button>
          <button
            type="button"
            className="btn btn-secondary w-full"
            disabled={!shareCode && !gistShare?.code}
            onClick={handleCopyCode}
          >
            <Copy size={16} />{' '}
            {gistShare?.code
              ? `Copy ${gistShare.code}`
              : `Copy Offline Share Code (${Math.ceil(shareCode.length / 1024)} KB)`}
          </button>
        </div>

        <div className="settings-help" style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
          <ShieldCheck size={14} color="#28b44c" />
          <span>Only this single note is packaged. Your Hidden Vault &amp; Passwords &amp; Keys are never touched.</span>
        </div>
      </div>
    </div>,
    document.body
  );
}
