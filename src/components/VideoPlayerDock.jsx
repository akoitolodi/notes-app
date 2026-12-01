/**
 * VideoPlayerDock — Lazy-loaded in-app Study Video Player for Notes by Bai.
 * Supports local offline files (ObjectURL, zero IndexedDB bloat), direct network streams
 * (VLC-style), YouTube / Drive / Vimeo / Loom / Dailymotion / Streamable / web embeds,
 * and a Study Queue / Playlist (multi-file pick, multi-link paste, & 1-tap note link import).
 */
import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Maximize2,
  ChevronDown,
  ChevronUp,
  Clock,
  Camera,
  Sparkles,
  Repeat,
  FolderOpen,
  Link2,
  ExternalLink,
  X,
  Columns2,
  Rows2,
  Keyboard,
  SkipBack,
  SkipForward,
  ListVideo,
  Plus,
  Trash2,
} from 'lucide-react';
import { formatTimestamp, extractTimestampsFromMarkdown } from '../lib/lectureTimestamps';
import {
  parseVideoSource,
  buildSeekEmbedUrl,
  buildYoutubeCommand,
  buildYoutubeListeningHandshake,
  parseVideoBatchInput,
  extractVideoLinksFromMarkdown,
  clampLoopRange,
  captureVideoFrameDataUrl,
} from '../lib/videoPlayer';
import { useDialog } from './ui/DialogProvider';

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

function makeQueueId() {
  return `vq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function buildInitialQueue(initialMeta) {
  if (Array.isArray(initialMeta?.queue) && initialMeta.queue.length > 0) {
    const items = [];
    for (const q of initialMeta.queue) {
      const src = parseVideoSource(q?.url, { forceDirect: Boolean(q?.forceDirect) });
      if (src) {
        items.push({
          id: makeQueueId(),
          kind: src.kind,
          url: src.url,
          label: q.label || src.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 36),
          forceDirect: Boolean(q.forceDirect),
          source: src,
        });
      }
    }
    if (items.length > 0) return items;
  }
  if (initialMeta?.url) {
    const src = parseVideoSource(initialMeta.url, {
      forceDirect: Boolean(initialMeta.forceDirect),
      startSeconds: initialMeta.resumeSec || null,
    });
    if (src) {
      return [
        {
          id: makeQueueId(),
          kind: src.kind,
          url: src.url,
          label: src.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 36),
          forceDirect: Boolean(initialMeta.forceDirect),
          source: src,
        },
      ];
    }
  }
  return [];
}

export default function VideoPlayerDock({
  noteBody = '',
  initialMeta = null,
  seekRequest = null,
  typingSignal = 0,
  layout = 'top',
  onToggleLayout = null,
  onStampTimestamp,
  onAddImage,
  onAppendText,
  onSaveMeta,
  zeroAi = false,
  onClose,
}) {
  const { toast } = useDialog();
  const videoRef = useRef(null);
  const iframeRef = useRef(null);
  const fileInputRef = useRef(null);
  const objectUrlsRef = useRef(new Set());
  const lastSavedAtRef = useRef(0);
  const savedOnCloseRef = useRef(false);
  const lastTapRef = useRef({ side: null, time: 0 });
  const pendingResumeRef = useRef(0);
  const prevTypingRef = useRef(typingSignal);

  const [queue, setQueue] = useState(() => buildInitialQueue(initialMeta));
  const [queueIndex, setQueueIndex] = useState(() => {
    const idx = Number(initialMeta?.queueIndex || 0);
    return idx >= 0 ? idx : 0;
  });
  const [queueOpen, setQueueOpen] = useState(false);

  const [urlInput, setUrlInput] = useState(initialMeta?.url || '');
  const [forceDirect, setForceDirect] = useState(Boolean(initialMeta?.forceDirect));
  const [source, setSource] = useState(() => {
    const initQ = buildInitialQueue(initialMeta);
    const idx = Math.min(Math.max(0, Number(initialMeta?.queueIndex || 0)), Math.max(0, initQ.length - 1));
    return initQ[idx]?.source || null;
  });
  const [iframeSrc, setIframeSrc] = useState(() => {
    const initQ = buildInitialQueue(initialMeta);
    const idx = Math.min(Math.max(0, Number(initialMeta?.queueIndex || 0)), Math.max(0, initQ.length - 1));
    const s = initQ[idx]?.source;
    return s?.kind === 'iframe' ? s.embedUrl : '';
  });
  const [localName, setLocalName] = useState(initialMeta?.localName || '');

  const [minimized, setMinimized] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(initialMeta?.resumeSec || 0);
  const [duration, setDuration] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(1); // 1x
  const [muted, setMuted] = useState(false);
  const [loopA, setLoopA] = useState(null);
  const [loopB, setLoopB] = useState(null);
  const [autoPause, setAutoPause] = useState(false);
  const [pausedByTyping, setPausedByTyping] = useState(false);
  const [skipIndicator, setSkipIndicator] = useState('');
  const [ocrBusy, setOcrBusy] = useState(false);
  const [showSourceBar, setShowSourceBar] = useState(() => !initialMeta?.url && !(initialMeta?.queue?.length));

  const speed = SPEEDS[speedIdx] || 1;
  const timestamps = useMemo(() => extractTimestampsFromMarkdown(noteBody), [noteBody]);
  const noteVideoLinks = useMemo(() => extractVideoLinksFromMarkdown(noteBody), [noteBody]);
  const loopRange = useMemo(
    () => (loopA != null && loopB != null ? clampLoopRange(loopA, loopB, duration || Infinity) : null),
    [loopA, loopB, duration]
  );

  // Revoke all ObjectURLs on unmount
  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
      urls.clear();
    };
  }, []);

  // Keep native controls enabled while in fullscreen so users can still scrub/pause
  useEffect(() => {
    const onFsChange = () => {
      const el = videoRef.current;
      if (!el) return;
      el.controls = Boolean(document.fullscreenElement === el);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  const persistMeta = useCallback(
    (override = {}, force = false) => {
      if (!onSaveMeta) return;
      const nextQueue = override.queue !== undefined ? override.queue : queue;
      const hasLoaded = Boolean(
        source ||
          nextQueue.length > 0 ||
          override.url ||
          override.localName
      );
      if (!hasLoaded) return;

      const now = Date.now();
      if (!force && now - lastSavedAtRef.current < 5000) return;
      lastSavedAtRef.current = now;

      const remoteQueue = nextQueue
        .filter(item => item && item.kind !== 'local' && item.url && !item.url.startsWith('blob:'))
        .slice(0, 40)
        .map(item => ({
          url: item.url,
          label: item.label,
          forceDirect: Boolean(item.forceDirect),
        }));

      onSaveMeta({
        url:
          override.url !== undefined
            ? override.url
            : source?.kind === 'local'
              ? ''
              : source?.url || '',
        forceDirect: override.forceDirect !== undefined ? override.forceDirect : forceDirect,
        localName: override.localName !== undefined ? override.localName : localName,
        resumeSec: Math.floor(
          override.resumeSec !== undefined ? override.resumeSec : currentTime || 0
        ),
        queue: remoteQueue,
        queueIndex: override.queueIndex !== undefined ? override.queueIndex : queueIndex,
      });
    },
    [onSaveMeta, queue, queueIndex, source, forceDirect, localName, currentTime]
  );

  // Persist resume time on unmount (unless already persisted on Close click)
  const latestPersistRef = useRef(persistMeta);
  latestPersistRef.current = persistMeta;
  useEffect(() => {
    return () => {
      if (!savedOnCloseRef.current) {
        latestPersistRef.current({}, true);
      }
    };
  }, []);

  const activateQueueItem = useCallback(
    (item, idx, nextQueue = queue) => {
      if (!item?.source) return;
      setQueueIndex(idx);
      setLoopA(null);
      setLoopB(null);
      setDuration(0);
      setPlaying(false);
      const startSec = item.source.startSeconds || 0;
      setCurrentTime(startSec);
      setLocalName(item.localName || '');
      setSource(item.source);
      setIframeSrc(item.source.kind === 'iframe' ? item.source.embedUrl : '');
      if (item.kind !== 'local') setUrlInput(item.url);
      setShowSourceBar(false);
      persistMeta(
        {
          url: item.kind === 'local' ? '' : item.url,
          forceDirect: Boolean(item.forceDirect),
          localName: item.localName || '',
          resumeSec: startSec,
          queue: nextQueue,
          queueIndex: idx,
        },
        true
      );
    },
    [queue, persistMeta]
  );

  const playNext = useCallback(() => {
    if (queue.length <= 1 || queueIndex + 1 >= queue.length) return;
    const nextIdx = queueIndex + 1;
    activateQueueItem(queue[nextIdx], nextIdx);
  }, [queue, queueIndex, activateQueueItem]);

  const playPrev = useCallback(() => {
    if (queue.length <= 1 || queueIndex - 1 < 0) return;
    const prevIdx = queueIndex - 1;
    activateQueueItem(queue[prevIdx], prevIdx);
  }, [queue, queueIndex, activateQueueItem]);

  const playNextRef = useRef(playNext);
  playNextRef.current = playNext;

  const sendYoutubeHandshake = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(buildYoutubeListeningHandshake(), '*');
    win.postMessage(buildYoutubeCommand('addEventListener', ['onStateChange']), '*');
  }, []);

  // Listen to YouTube iframe postMessage time & state updates
  useEffect(() => {
    if (source?.provider !== 'youtube') return undefined;
    const onMsg = e => {
      let originHost = '';
      try {
        if (!e?.origin || e.origin === 'null') return;
        originHost = new URL(e.origin).hostname;
      } catch {
        return;
      }
      if (!/youtube(?:-nocookie)?\.com$/i.test(originHost)) return;
      let data = e.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (data?.event === 'infoDelivery' && data.info) {
        if (typeof data.info.currentTime === 'number') setCurrentTime(data.info.currentTime);
        if (typeof data.info.duration === 'number' && data.info.duration > 0) setDuration(data.info.duration);
        if (typeof data.info.playerState === 'number') {
          setPlaying(data.info.playerState === 1);
          if (data.info.playerState === 0) playNextRef.current();
        }
      } else if (data?.event === 'onStateChange') {
        setPlaying(data.info === 1);
        if (data.info === 0) playNextRef.current();
      }
    };
    window.addEventListener('message', onMsg);
    const timer = setTimeout(sendYoutubeHandshake, 600);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
    };
  }, [source?.provider, iframeSrc, sendYoutubeHandshake]);

  const sendYoutubeCmd = useCallback((func, args = []) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(buildYoutubeCommand(func, args), '*');
  }, []);

  const seekTo = useCallback(
    seconds => {
      const sec = Math.max(0, Number(seconds) || 0);
      setCurrentTime(sec);
      if (!source) {
        pendingResumeRef.current = sec;
        return;
      }
      if (source.kind === 'local' || source.kind === 'direct') {
        const el = videoRef.current;
        if (!el || el.readyState < 1) {
          pendingResumeRef.current = sec;
          return;
        }
        el.currentTime = sec;
        el.play?.().catch(() => {});
        return;
      }
      if (source.provider === 'youtube') {
        sendYoutubeCmd('seekTo', [sec, true]);
        sendYoutubeCmd('playVideo');
        if (!duration) {
          setIframeSrc(buildSeekEmbedUrl(source, sec));
        }
      } else if (source.provider === 'vimeo') {
        setIframeSrc(buildSeekEmbedUrl(source, sec));
      }
    },
    [source, sendYoutubeCmd, duration]
  );

  // React to external seekRequest (e.g., clicking inline [MM:SS] pill in Read Mode)
  useEffect(() => {
    if (!seekRequest || typeof seekRequest.seconds !== 'number') return;
    seekTo(seekRequest.seconds);
  }, [seekRequest?.seq]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-pause local/direct video while typing in Edit Mode
  useEffect(() => {
    if (typingSignal === prevTypingRef.current) return;
    prevTypingRef.current = typingSignal;
    if (!autoPause) return;
    const el = videoRef.current;
    if (el && !el.paused) {
      el.pause();
      setPausedByTyping(true);
    }
  }, [typingSignal, autoPause]);

  const handleLoadUrl = (e, { overrideDirect = forceDirect, appendToQueue = false } = {}) => {
    if (e?.preventDefault) e.preventDefault();
    const parsedItems = parseVideoBatchInput(urlInput, { forceDirect: overrideDirect });
    if (parsedItems.length === 0) {
      toast('Enter one or more valid http:// or https:// video URLs.', { type: 'error' });
      return;
    }

    const newItems = parsedItems.map(it => ({ ...it, id: makeQueueId(), kind: it.source.kind }));

    if (appendToQueue && source) {
      const existingUrls = new Set(queue.map(q => q.url));
      const added = newItems.filter(it => !existingUrls.has(it.url));
      if (added.length === 0) {
        toast('Those video link(s) are already in your queue.', { type: 'info' });
        return;
      }
      const nextQueue = [...queue, ...added];
      setQueue(nextQueue);
      setUrlInput('');
      toast(`Added ${added.length} video${added.length === 1 ? '' : 's'} to queue!`, { type: 'success' });
      persistMeta({ queue: nextQueue }, true);
      return;
    }

    // Revoke any previous local blob URLs when replacing with URL batch
    for (const u of objectUrlsRef.current) URL.revokeObjectURL(u);
    objectUrlsRef.current.clear();

    setQueue(newItems);
    if (newItems.length > 1) {
      toast(`Loaded ${newItems.length} videos into study queue!`, { type: 'success' });
    }
    activateQueueItem(newItems[0], 0, newItems);
  };

  const handleLoadFromNote = () => {
    if (noteVideoLinks.length === 0) return;
    const existingUrls = new Set(queue.map(q => q.url));
    const added = noteVideoLinks
      .filter(it => !existingUrls.has(it.url))
      .map(it => ({ ...it, id: makeQueueId(), kind: it.source.kind }));
    if (added.length === 0) {
      toast('All video links from this note are already in your queue.', { type: 'info' });
      return;
    }
    const nextQueue = [...queue, ...added];
    setQueue(nextQueue);
    toast(`Queued ${added.length} video${added.length === 1 ? '' : 's'} from note!`, { type: 'success' });
    if (!source) {
      activateQueueItem(nextQueue[0], 0, nextQueue);
    } else {
      persistMeta({ queue: nextQueue }, true);
    }
  };

  const handlePickLocalFiles = e => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;

    const newItems = picked.map((file, idx) => {
      const objUrl = URL.createObjectURL(file);
      objectUrlsRef.current.add(objUrl);
      const resumeAt =
        idx === 0 && initialMeta?.localName === file.name && initialMeta?.resumeSec > 0
          ? initialMeta.resumeSec
          : 0;
      return {
        id: makeQueueId(),
        kind: 'local',
        url: objUrl,
        label: file.name,
        localName: file.name,
        forceDirect: false,
        source: {
          kind: 'local',
          provider: 'local',
          url: objUrl,
          embedUrl: objUrl,
          externalUrl: '',
          startSeconds: resumeAt,
          supportsCustomControls: true,
          supportsFrameCapture: true,
          supportsPostMessage: false,
        },
      };
    });

    if (source && queue.length > 0) {
      const nextQueue = [...queue, ...newItems];
      setQueue(nextQueue);
      toast(`Added ${newItems.length} local video${newItems.length === 1 ? '' : 's'} to queue!`, { type: 'success' });
      return;
    }

    if (pendingResumeRef.current <= 0 && newItems[0].source.startSeconds > 0) {
      pendingResumeRef.current = newItems[0].source.startSeconds;
    }
    setQueue(newItems);
    activateQueueItem(newItems[0], 0, newItems);
  };

  const removeQueueItem = idx => {
    const target = queue[idx];
    if (!target) return;
    if (target.kind === 'local' && target.url) {
      URL.revokeObjectURL(target.url);
      objectUrlsRef.current.delete(target.url);
    }
    const nextQueue = queue.filter((_, i) => i !== idx);
    setQueue(nextQueue);
    if (nextQueue.length === 0) {
      setSource(null);
      setIframeSrc('');
      setLocalName('');
      setQueueIndex(0);
      setShowSourceBar(true);
      return;
    }
    if (idx === queueIndex) {
      const nextIdx = Math.min(idx, nextQueue.length - 1);
      activateQueueItem(nextQueue[nextIdx], nextIdx, nextQueue);
    } else if (idx < queueIndex) {
      setQueueIndex(queueIndex - 1);
    }
  };

  const togglePlay = () => {
    setPausedByTyping(false);
    if (source?.kind === 'local' || source?.kind === 'direct') {
      const el = videoRef.current;
      if (!el) return;
      if (el.paused) el.play?.().catch(() => {});
      else el.pause();
      return;
    }
    if (source?.provider === 'youtube') {
      sendYoutubeCmd(playing ? 'pauseVideo' : 'playVideo');
      setPlaying(p => !p);
    }
  };

  const skipBy = delta => {
    const next = Math.max(0, Math.min(duration || Infinity, (videoRef.current?.currentTime ?? currentTime) + delta));
    seekTo(next);
    setSkipIndicator(delta < 0 ? `${delta}s` : `+${delta}s`);
    setTimeout(() => setSkipIndicator(''), 550);
  };

  const cycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % SPEEDS.length;
    const nextRate = SPEEDS[nextIdx];
    setSpeedIdx(nextIdx);
    if (videoRef.current) videoRef.current.playbackRate = nextRate;
    if (source?.provider === 'youtube') sendYoutubeCmd('setPlaybackRate', [nextRate]);
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (videoRef.current) videoRef.current.muted = next;
  };

  const handleFullscreen = () => {
    const el = videoRef.current;
    if (!el) return;
    el.controls = true;
    if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {
        el.controls = false;
      });
    } else if (el.webkitEnterFullscreen) {
      el.webkitEnterFullscreen();
    }
  };

  const handleLoopTap = () => {
    const cur = videoRef.current?.currentTime ?? currentTime;
    if (loopA == null) {
      setLoopA(cur);
      setLoopB(null);
      toast(`Loop A set at ${formatTimestamp(cur)}. Tap again to set B.`, { type: 'info', duration: 2200 });
    } else if (loopB == null) {
      const clamped = clampLoopRange(loopA, cur, duration || Infinity);
      if (!clamped) {
        toast('Point B must be at least 0.5s after A.', { type: 'info' });
        return;
      }
      setLoopA(clamped.start);
      setLoopB(clamped.end);
      toast(`Looping ${formatTimestamp(clamped.start)} – ${formatTimestamp(clamped.end)}`, { type: 'success', duration: 2200 });
    } else {
      setLoopA(null);
      setLoopB(null);
    }
  };

  const handleCaptureFrame = async (runOcr = false) => {
    if (!videoRef.current) return;
    try {
      const dataUrl = captureVideoFrameDataUrl(videoRef.current);
      if (!runOcr) {
        await onAddImage?.(dataUrl);
        toast('Captured frame into note images!', { type: 'success' });
        return;
      }
      if (zeroAi || ocrBusy) return;
      setOcrBusy(true);
      const { ocrWhiteboardToKatex } = await import('../lib/whiteboardOcr');
      const md = await ocrWhiteboardToKatex(dataUrl, { mode: 'whiteboard' });
      if (md) {
        onAppendText?.(md);
        toast('Extracted KaTeX / Markdown from video frame!', { type: 'success' });
      } else {
        toast('No readable text or math detected in that frame.', { type: 'info' });
      }
    } catch (err) {
      toast(err?.message || 'Frame capture failed', { type: 'error' });
    } finally {
      setOcrBusy(false);
    }
  };

  const handleViewportTap = side => {
    const now = Date.now();
    if (lastTapRef.current.side === side && now - lastTapRef.current.time < 300) {
      skipBy(side === 'left' ? -10 : 10);
      lastTapRef.current = { side: null, time: 0 };
    } else {
      lastTapRef.current = { side, time: now };
    }
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const isNativePlayer = source?.kind === 'local' || source?.kind === 'direct';

  return (
    <aside className={`vp-dock${minimized ? ' is-minimized' : ''}`} aria-label="Study Video Player">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,.mp4,.webm,.mov,.m4v,.mkv"
        style={{ display: 'none' }}
        onChange={handlePickLocalFiles}
      />

      {/* Header */}
      <div className="vp-head">
        <div className="vp-title-wrap">
          <span className="vp-badge">{source ? (localName ? 'Local' : source.provider.toUpperCase()) : 'Study Video'}</span>
          <span className="vp-title-text">
            {localName || (source?.url ? source.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 38) : 'Open file(s) or paste link(s)')}
          </span>
        </div>
        <div className="vp-head-actions">
          {queue.length > 1 && (
            <button
              type="button"
              className={`vp-icon-btn${queueOpen ? ' is-active' : ''}`}
              onClick={() => setQueueOpen(q => !q)}
              title="Toggle video queue"
              aria-label="Toggle video queue"
            >
              <ListVideo size={13} /> {queueIndex + 1}/{queue.length}
            </button>
          )}
          <button
            type="button"
            className="vp-icon-btn"
            onClick={() => setShowSourceBar(s => !s)}
            title="Add or change video source"
            aria-label="Add or change video source"
          >
            <Link2 size={14} />
          </button>
          {onToggleLayout && (
            <button
              type="button"
              className="vp-icon-btn vp-tablet-only"
              onClick={onToggleLayout}
              title={layout === 'split' ? 'Dock video on top' : 'Side-by-side split'}
              aria-label="Toggle video layout"
            >
              {layout === 'split' ? <Rows2 size={14} /> : <Columns2 size={14} />}
            </button>
          )}
          {source && (
            <button
              type="button"
              className="vp-icon-btn"
              onClick={() => setMinimized(m => !m)}
              title={minimized ? 'Expand video' : 'Minimize to bar'}
              aria-label={minimized ? 'Expand video' : 'Minimize video'}
            >
              {minimized ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
            </button>
          )}
          <button
            type="button"
            className="vp-icon-btn"
            onClick={() => {
              savedOnCloseRef.current = true;
              persistMeta({}, true);
              onClose?.();
            }}
            title="Close video player"
            aria-label="Close video player"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Queue Drawer */}
      {queueOpen && queue.length > 0 && !minimized && (
        <div className="vp-queue-panel">
          {queue.map((item, idx) => (
            <div
              key={item.id}
              className={`vp-queue-item${idx === queueIndex ? ' is-active' : ''}`}
            >
              <button
                type="button"
                className="vp-queue-select"
                onClick={() => activateQueueItem(item, idx)}
              >
                <span className="vp-time-mono">{idx + 1}.</span> {item.label}
              </button>
              <button
                type="button"
                className="vp-queue-del"
                onClick={() => removeQueueItem(idx)}
                aria-label="Remove from queue"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Source Picker Bar */}
      {showSourceBar && !minimized && (
        <div className="vp-source-panel">
          {!source && initialMeta?.localName && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ width: '100%' }}
              onClick={() => fileInputRef.current?.click()}
            >
              <FolderOpen size={14} /> Resume “{initialMeta.localName}” at [{formatTimestamp(initialMeta.resumeSec || 0)}]
            </button>
          )}
          {noteVideoLinks.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ width: '100%' }}
              onClick={handleLoadFromNote}
            >
              <ListVideo size={14} /> Load {noteVideoLinks.length} video link{noteVideoLinks.length === 1 ? '' : 's'} from note
            </button>
          )}
          <form className="vp-url-form" onSubmit={e => handleLoadUrl(e, { overrideDirect: forceDirect, appendToQueue: false })}>
            <input
              type="text"
              className="ai-input vp-url-input"
              placeholder="Paste YouTube/playlist, Drive, Vimeo, or multiple links…"
              value={urlInput}
              onChange={e => setUrlInput(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm">
              Play
            </button>
            {source && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={e => handleLoadUrl(e, { overrideDirect: forceDirect, appendToQueue: true })}
                title="Add pasted link(s) to queue"
              >
                <Plus size={14} /> Queue
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => fileInputRef.current?.click()}
              title="Open local video file(s) (100% offline)"
            >
              <FolderOpen size={14} /> File
            </button>
          </form>
          <label className="vp-vlc-toggle">
            <input
              type="checkbox"
              checked={forceDirect}
              onChange={e => setForceDirect(e.target.checked)}
            />
            <span>Force Direct Stream (VLC-style network stream for raw links)</span>
          </label>
        </div>
      )}

      {/* Minimized 44px Transport Bar */}
      {minimized && source && (
        <div className="vp-mini-bar">
          <div className="flex items-center gap-4">
            {(isNativePlayer || source.provider === 'youtube') && (
              <button type="button" className="vp-icon-btn" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
                {playing ? <Pause size={15} /> : <Play size={15} />}
              </button>
            )}
            {queue.length > 1 && (
              <button
                type="button"
                className="vp-icon-btn"
                onClick={playNext}
                disabled={queueIndex + 1 >= queue.length}
                aria-label="Next video"
              >
                <SkipForward size={14} />
              </button>
            )}
            <span className="vp-time-mono">
              {formatTimestamp(currentTime)}
              {duration > 0 ? ` / ${formatTimestamp(duration)}` : ''}
            </span>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onStampTimestamp?.(Math.floor(currentTime))}
            >
              <Clock size={13} /> Stamp
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setMinimized(false)}
            >
              Expand
            </button>
          </div>
        </div>
      )}

      {/* Video Stage — stays mounted when minimized so playback never resets */}
      {source && (
        <div className={`vp-stage${minimized ? ' is-minimized' : ''}`}>
          {isNativePlayer ? (
            <div className="vp-video-wrap">
              <video
                ref={videoRef}
                src={source.url}
                playsInline
                preload="metadata"
                className="vp-video-el"
                onLoadedMetadata={e => {
                  const el = e.currentTarget;
                  setDuration(el.duration || 0);
                  el.playbackRate = speed;
                  el.muted = muted;
                  if (pendingResumeRef.current > 0) {
                    el.currentTime = pendingResumeRef.current;
                    pendingResumeRef.current = 0;
                    el.play?.().catch(() => {});
                  } else if (source.startSeconds > 0) {
                    el.currentTime = source.startSeconds;
                  }
                }}
                onTimeUpdate={e => {
                  const t = e.currentTarget.currentTime || 0;
                  setCurrentTime(t);
                  if (loopRange && t >= loopRange.end) {
                    e.currentTarget.currentTime = loopRange.start;
                  }
                  persistMeta({ resumeSec: t }, false);
                }}
                onPlay={() => {
                  setPlaying(true);
                  setPausedByTyping(false);
                }}
                onPause={() => {
                  setPlaying(false);
                  persistMeta({}, true);
                }}
                onEnded={() => {
                  setPlaying(false);
                  if (!loopRange) playNext();
                }}
                onError={() => toast('Could not play this video stream. Try toggling Direct Stream or Open Externally.', { type: 'error' })}
              />
              {/* Double-tap left/right skip + center play/pause */}
              <div className="vp-tap-zone vp-tap-left" onClick={() => handleViewportTap('left')} />
              <div className="vp-tap-zone vp-tap-center" onClick={togglePlay} />
              <div className="vp-tap-zone vp-tap-right" onClick={() => handleViewportTap('right')} />
              {skipIndicator && <div className="vp-skip-toast">{skipIndicator}</div>}
              {pausedByTyping && <div className="vp-typing-badge">Paused while typing</div>}
            </div>
          ) : (
            <div className="vp-iframe-wrap">
              <iframe
                ref={iframeRef}
                src={iframeSrc}
                title="Study Video Player"
                className="vp-iframe-el"
                onLoad={() => {
                  if (source.provider === 'youtube') sendYoutubeHandshake();
                }}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
              />
            </div>
          )}

          {/* Custom Scrubber Timeline (Local & Direct streams) */}
          {isNativePlayer && (
            <div className="vp-timeline-wrap">
              <div className="vp-timeline">
                <div className="vp-timeline-fill" style={{ width: `${progressPct}%` }} />
                {loopRange && duration > 0 && (
                  <div
                    className="vp-loop-band"
                    style={{
                      left: `${(loopRange.start / duration) * 100}%`,
                      width: `${Math.max(1, ((loopRange.end - loopRange.start) / duration) * 100)}%`,
                    }}
                  />
                )}
                {duration > 0 &&
                  timestamps.map((ts, idx) => {
                    if (ts.seconds > duration) return null;
                    return (
                      <button
                        key={`${ts.seconds}-${idx}`}
                        type="button"
                        className="vp-pin-dot"
                        style={{ left: `${(ts.seconds / duration) * 100}%` }}
                        title={`[${ts.label}] ${ts.lineText}`}
                        onClick={() => seekTo(ts.seconds)}
                      />
                    );
                  })}
                <input
                  type="range"
                  className="vp-range"
                  min={0}
                  max={duration || 0}
                  step={0.1}
                  value={Math.min(currentTime, duration || currentTime)}
                  aria-label="Seek video"
                  onChange={e => seekTo(parseFloat(e.target.value))}
                />
              </div>
            </div>
          )}

          {/* Transport Controls */}
          <div className="vp-controls">
            <div className="flex items-center gap-4">
              {queue.length > 1 && (
                <button
                  type="button"
                  className="vp-ctrl-btn"
                  onClick={playPrev}
                  disabled={queueIndex <= 0}
                  aria-label="Previous video"
                  title="Previous video"
                >
                  <SkipBack size={14} />
                </button>
              )}
              {(isNativePlayer || source.provider === 'youtube') && (
                <button type="button" className="vp-ctrl-btn" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
                  {playing ? <Pause size={15} /> : <Play size={15} />}
                </button>
              )}
              {queue.length > 1 && (
                <button
                  type="button"
                  className="vp-ctrl-btn"
                  onClick={playNext}
                  disabled={queueIndex + 1 >= queue.length}
                  aria-label="Next video"
                  title="Next video"
                >
                  <SkipForward size={14} />
                </button>
              )}
              {(isNativePlayer || source.provider === 'youtube') && (
                <>
                  <button type="button" className="vp-ctrl-btn" onClick={() => skipBy(-10)} title="Back 10s">
                    <RotateCcw size={14} /> 10s
                  </button>
                  <button type="button" className="vp-ctrl-btn" onClick={() => skipBy(10)} title="Forward 10s">
                    10s <RotateCw size={14} />
                  </button>
                </>
              )}
              <span className="vp-time-mono">
                {formatTimestamp(currentTime)}
                {duration > 0 ? ` / ${formatTimestamp(duration)}` : ''}
              </span>
            </div>

            <div className="flex items-center gap-4">
              {(isNativePlayer || source.provider === 'youtube') && (
                <button type="button" className="vp-ctrl-btn" onClick={cycleSpeed} title="Playback speed">
                  {speed}x
                </button>
              )}
              {isNativePlayer && (
                <>
                  <button type="button" className="vp-ctrl-btn" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'}>
                    {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  </button>
                  <button type="button" className="vp-ctrl-btn" onClick={handleFullscreen} aria-label="Fullscreen">
                    <Maximize2 size={14} />
                  </button>
                </>
              )}
              {source.externalUrl && (
                <a
                  href={source.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="vp-ctrl-btn"
                  title="Open video externally"
                >
                  <ExternalLink size={14} />
                </a>
              )}
            </div>
          </div>

          {/* Study Actions Row */}
          <div className="vp-study-row">
            <button
              type="button"
              className="row-action-chip"
              onClick={() => onStampTimestamp?.(Math.floor(currentTime))}
              title="Insert [MM:SS] bookmark into note"
            >
              <Clock size={12} /> Stamp [{formatTimestamp(currentTime)}]
            </button>

            {isNativePlayer && (
              <>
                <button
                  type="button"
                  className={`row-action-chip${loopA != null ? ' is-active' : ''}`}
                  onClick={handleLoopTap}
                  title="A-B Loop section"
                >
                  <Repeat size={12} />{' '}
                  {loopRange
                    ? `Loop ${formatTimestamp(loopRange.start)}–${formatTimestamp(loopRange.end)}`
                    : loopA != null
                      ? `Set B (A=${formatTimestamp(loopA)})`
                      : 'A-B Loop'}
                </button>
                <button
                  type="button"
                  className="row-action-chip"
                  onClick={() => handleCaptureFrame(false)}
                  title="Snap current frame into note images"
                >
                  <Camera size={12} /> Snap Slide
                </button>
                {!zeroAi && (
                  <button
                    type="button"
                    className="row-action-chip"
                    disabled={ocrBusy}
                    onClick={() => handleCaptureFrame(true)}
                    title="Extract KaTeX / Markdown from current video frame"
                  >
                    <Sparkles size={12} /> {ocrBusy ? 'Reading…' : 'Frame → KaTeX'}
                  </button>
                )}
                <button
                  type="button"
                  className={`row-action-chip${autoPause ? ' is-active' : ''}`}
                  onClick={() => setAutoPause(a => !a)}
                  title="Automatically pause video when you start typing"
                >
                  <Keyboard size={12} /> Auto-Pause
                </button>
              </>
            )}

            {source.provider === 'web' && (
              <button
                type="button"
                className="row-action-chip"
                onClick={() => handleLoadUrl(null, { overrideDirect: true, appendToQueue: false })}
              >
                Try Direct Stream
              </button>
            )}
          </div>

          {/* Clickable [MM:SS] Jump Strip */}
          {timestamps.length > 0 && (
            <div className="vp-jump-strip" aria-label="Timestamp bookmarks">
              {timestamps.map((ts, idx) => (
                <button
                  key={`${ts.seconds}-${idx}`}
                  type="button"
                  className="vp-jump-chip"
                  onClick={() => seekTo(ts.seconds)}
                  title={ts.lineText}
                >
                  [{ts.label}] {ts.lineText.slice(0, 22)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
