/**
 * QrScannerModal — Lazy-loaded In-App QR Code Camera & Image Scanner for BaiDrop.
 * Scans `BAIDROP1:...`, `BAIGIST:...`, or `gist.github.com/...` QR codes straight
 * from a classmate's screen using Chrome/Android WebView native BarcodeDetector,
 * with image upload + instant paste fallback.
 */
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, QrCode, Camera, ImageUp, ClipboardPaste } from 'lucide-react';

function extractBaiPayload(rawValue = '') {
  const s = String(rawValue || '').trim();
  if (!s) return '';
  if (
    s.startsWith('BAIDROP1:') ||
    /^BAILAN1:/i.test(s) ||
    /^BAIGIST:/i.test(s) ||
    /^https?:\/\/gist\.github\.com\//i.test(s) ||
    (s.startsWith('{') && s.includes('"notes-by-bai"'))
  ) {
    return s;
  }
  return '';
}

export default function QrScannerModal({ open, onDetected, onClose }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);
  const fileRef = useRef(null);
  const [camError, setCamError] = useState('');
  const [scanning, setScanning] = useState(false);
  const [manualText, setManualText] = useState('');

  const stopCamera = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      try {
        streamRef.current.getTracks().forEach(t => t.stop());
      } catch {
        // ignore
      }
      streamRef.current = null;
    }
    setScanning(false);
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      return undefined;
    }

    let cancelled = false;
    const detectorAvailable =
      typeof window !== 'undefined' && typeof window.BarcodeDetector === 'function';

    if (!detectorAvailable) {
      setCamError('Live camera QR detection is not supported in this browser view — use QR Image Upload or Paste Code below.');
      return () => stopCamera();
    }

    if (!navigator?.mediaDevices?.getUserMedia) {
      setCamError('Camera access is unavailable — use QR Image Upload or Paste Code below.');
      return () => stopCamera();
    }

    let detector;
    try {
      detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    } catch {
      setCamError('Could not initialize QR detector — use QR Image Upload or Paste Code below.');
      return () => stopCamera();
    }

    setCamError('');
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then(async stream => {
        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setScanning(true);

        timerRef.current = setInterval(async () => {
          if (cancelled || !videoRef.current || videoRef.current.readyState < 2) return;
          try {
            const codes = await detector.detect(videoRef.current);
            for (const c of codes || []) {
              const payload = extractBaiPayload(c?.rawValue) || String(c?.rawValue || '').trim();
              if (payload) {
                stopCamera();
                onDetected?.(payload);
                return;
              }
            }
          } catch {
            // frame scan transient error — retry next tick
          }
        }, 220);
      })
      .catch(err => {
        if (!cancelled) {
          setCamError(
            err?.name === 'NotAllowedError'
              ? 'Camera permission denied — allow Camera or upload a screenshot of the QR below.'
              : 'Could not open rear camera — upload a QR screenshot or paste code below.'
          );
        }
      });

    return () => {
      cancelled = true;
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleScanImage = async file => {
    if (!file) return;
    if (typeof window === 'undefined' || typeof window.BarcodeDetector !== 'function') {
      setCamError('QR image detection requires Chromium/Android WebView — paste the share code directly instead.');
      return;
    }
    try {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const bitmap = await createImageBitmap(file);
      try {
        const codes = await detector.detect(bitmap);
        const found = (codes || []).map(c => extractBaiPayload(c?.rawValue) || String(c?.rawValue || '').trim()).find(Boolean);
        if (!found) {
          setCamError('No BaiDrop QR code found inside that image.');
          return;
        }
        stopCamera();
        onDetected?.(found);
      } finally {
        bitmap.close?.();
      }
    } catch {
      setCamError('Could not read QR code from that image.');
    }
  };

  if (!open) return null;

  const modal = (
    <div
      className="sheet-backdrop"
      onClick={() => {
        stopCamera();
        onClose?.();
      }}
    >
      <div className="sheet-panel" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Scan BaiDrop QR">
        <div className="sheet-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <QrCode size={18} color="var(--accent-ink)" />
            <span className="sheet-title">Scan Classmate&apos;s BaiDrop QR</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              stopCamera();
              onClose?.();
            }}
            aria-label="Close QR scanner"
          >
            <X size={18} />
          </button>
        </div>

        <p className="settings-help" style={{ marginTop: 0 }}>
          Point your camera at any <code>BAIDROP1:</code> or <code>BAIGIST:</code> QR code on a classmate&apos;s phone — imports automatically.
        </p>

        {!camError ? (
          <div className="qr-scanner-viewport">
            <video ref={videoRef} playsInline muted className="qr-scanner-video" />
            <div className="qr-scanner-reticle" aria-hidden="true" />
            {scanning && (
              <div className="qr-scanner-status">
                <Camera size={12} /> Scanning for BaiDrop QR…
              </div>
            )}
          </div>
        ) : (
          <div className="inline-mistake" style={{ marginBottom: 10 }}>
            {camError}
          </div>
        )}

        <div className="flex gap-8 mt-10">
          <button
            type="button"
            className="btn btn-secondary btn-sm flex-1"
            onClick={() => fileRef.current?.click()}
          >
            <ImageUp size={14} /> Scan QR Screenshot / Photo
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={e => {
              const f = e.target.files?.[0];
              e.target.value = '';
              handleScanImage(f);
            }}
          />
        </div>

        <div className="flex gap-8 mt-10">
          <input
            className="ai-input"
            style={{ marginTop: 0, flex: 1 }}
            placeholder="Or paste BAIDROP1: / BAIGIST: code"
            value={manualText}
            onChange={e => setManualText(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!manualText.trim()}
            onClick={() => {
              const val = manualText.trim();
              if (!val) return;
              stopCamera();
              onDetected?.(val);
            }}
          >
            <ClipboardPaste size={14} /> Import
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' && document.body ? createPortal(modal, document.body) : modal;
}
